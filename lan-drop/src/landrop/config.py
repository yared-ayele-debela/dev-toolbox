"""Configuration and local-network helpers for LanDrop."""

from __future__ import annotations

import ipaddress
import re
import socket
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


DEFAULT_PORT = 8765
DEFAULT_TTL_SECONDS = 15 * 60  # 15 minutes
MIN_TTL_SECONDS = 60           # 1 minute
MAX_TTL_SECONDS = 4 * 60 * 60  # 4 hours
DEFAULT_MAX_FILE_SIZE = 10 * 1024 * 1024 * 1024  # 10 GiB
DEFAULT_MAX_FILES_PER_TRANSFER = 200
UPLOAD_CHUNK_SIZE = 256 * 1024  # 256 KiB

IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network
IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

# Standard local/private/link-local/loopback subnets
_LAN_NETWORKS: tuple[IPNetwork, ...] = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("100.64.0.0/10"),  # Shared/CGNAT (used by some Wi-Fi/hotspots)
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("::1/128"),
)

_VIRTUAL_IFACE_PREFIXES = (
    "lo",
    "docker",
    "br-",
    "veth",
    "virbr",
    "cni",
    "flannel",
    "kube",
    "podman",
    "tun",
    "tap",
    "wg",
    "tailscale",
)

_IP_ADDR_LINE_RE = re.compile(r"^\d+:\s+([^\s:]+)\s+inet6?\s+([0-9a-fA-F.:]+/\d+)")
_SUBNET_CACHE: tuple[float, tuple[IPNetwork, ...]] = (0.0, ())
_SUBNET_CACHE_TTL_SECONDS = 15.0


@dataclass(frozen=True)
class AppConfig:
    """Runtime configuration for a LanDrop server instance."""

    bind_host: str = "0.0.0.0"
    advertise_host: str | None = None
    port: int = DEFAULT_PORT
    save_dir: Path = Path.home() / "Downloads" / "LanDrop"
    session_ttl_seconds: int = DEFAULT_TTL_SECONDS
    max_file_size_bytes: int = DEFAULT_MAX_FILE_SIZE
    max_files_per_transfer: int = DEFAULT_MAX_FILES_PER_TRANSFER
    device_name: str = ""
    allow_non_local: bool = False
    open_browser: bool = True
    initial_send_files: tuple[Path, ...] = ()

    def resolved_device_name(self) -> str:
        if self.device_name.strip():
            return self.device_name.strip()[:64]
        try:
            name = socket.gethostname().strip()
            if name:
                return name[:64]
        except OSError:
            pass
        return "Local Computer"

    def resolved_advertise_host(self) -> str:
        if self.advertise_host and self.advertise_host.strip():
            return self.advertise_host.strip()
        return detect_lan_ip()


def _normalize_ip(ip_str: str) -> IPAddress | None:
    """Parse an IP address string, unwrapping IPv4-mapped IPv6 addresses."""
    if not ip_str:
        return None
    cleaned = ip_str.strip()
    # Strip IPv6 scope ID (e.g. fe80::1%wlan0)
    if "%" in cleaned:
        cleaned = cleaned.split("%", 1)[0]
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return None
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        return addr.ipv4_mapped
    return addr


def is_loopback_ip(ip_str: str) -> bool:
    """Return True if the IP represents the local machine (127.0.0.0/8 or ::1)."""
    addr = _normalize_ip(ip_str)
    return addr is not None and addr.is_loopback


def is_virtual_interface(iface_name: str) -> bool:
    """Return True for virtual/container/tunnel interfaces that should not be preferred over Wi-Fi."""
    lowered = iface_name.lower()
    return any(lowered == prefix or lowered.startswith(prefix) for prefix in _VIRTUAL_IFACE_PREFIXES)


def _parse_ip_addr_output(output: str) -> list[tuple[str, ipaddress.IPv4Interface | ipaddress.IPv6Interface]]:
    """Parse `ip -o addr show` output into (interface_name, ip_interface) pairs."""
    results: list[tuple[str, ipaddress.IPv4Interface | ipaddress.IPv6Interface]] = []
    for line in output.splitlines():
        match = _IP_ADDR_LINE_RE.match(line.strip())
        if not match:
            continue
        iface_name, cidr = match.group(1), match.group(2)
        try:
            iface = ipaddress.ip_interface(cidr)
        except ValueError:
            continue
        results.append((iface_name, iface))
    return results


def detect_local_interfaces() -> list[tuple[str, ipaddress.IPv4Interface | ipaddress.IPv6Interface]]:
    """Return active OS network interfaces and their configured IP/prefix."""
    try:
        proc = subprocess.run(
            ["ip", "-o", "addr", "show", "up"],
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout:
            return _parse_ip_addr_output(proc.stdout)
    except (OSError, subprocess.SubprocessError):
        pass
    return []


def detect_local_subnets(*, use_cache: bool = True) -> tuple[IPNetwork, ...]:
    """Discover all subnets directly attached to active local network interfaces.

    This ensures campus/enterprise Wi-Fi networks that assign non-RFC1918 IPv4
    subnets (e.g. 157.138.164.0/22) are recognized as the user's local network.
    """
    global _SUBNET_CACHE
    now = time.monotonic()
    if use_cache and _SUBNET_CACHE[1] and (now - _SUBNET_CACHE[0]) < _SUBNET_CACHE_TTL_SECONDS:
        return _SUBNET_CACHE[1]

    subnets: list[IPNetwork] = []
    seen: set[str] = set()
    for _name, iface in detect_local_interfaces():
        addr = iface.ip
        if addr.is_loopback or addr.is_unspecified or addr.is_multicast:
            continue
        net = iface.network
        key = str(net)
        if key not in seen:
            seen.add(key)
            subnets.append(net)

    # Fallback when `ip` command is unavailable (e.g. non-Linux): include /24 of detected LAN IP.
    if not subnets:
        lan_ip = detect_lan_ip()
        addr = _normalize_ip(lan_ip)
        if isinstance(addr, ipaddress.IPv4Address) and not addr.is_loopback:
            subnets.append(ipaddress.ip_network(f"{addr}/24", strict=False))

    result = tuple(subnets)
    _SUBNET_CACHE = (now, result)
    return result


def is_local_network_ip(
    ip_str: str,
    *,
    extra_subnets: Iterable[IPNetwork] = (),
) -> bool:
    """Return True if the IP belongs to a private LAN, link-local, loopback, or local interface subnet."""
    addr = _normalize_ip(ip_str)
    if addr is None:
        return False
    if addr.is_unspecified or addr.is_multicast:
        return False
    if any(addr in net for net in _LAN_NETWORKS):
        return True
    return any(addr in net for net in extra_subnets)


def _is_usable_lan_ipv4(ip_str: str) -> bool:
    addr = _normalize_ip(ip_str)
    if not isinstance(addr, ipaddress.IPv4Address):
        return False
    return not (addr.is_loopback or addr.is_unspecified or addr.is_multicast)


def detect_lan_ip() -> str:
    """Detect the primary Wi-Fi/LAN IPv4 address without sending any packets to the internet."""
    # 1. Ask the OS routing table which source IP reaches the default gateway.
    # UDP connect() performs a local route lookup only and transmits zero packets.
    # Probing TEST-NET-1 (192.0.2.1) first matches the default Wi-Fi/Ethernet route
    # even on campus/corporate Wi-Fi with non-RFC1918 subnets or active Docker/VPN bridges.
    for probe_target in ("192.0.2.1", "192.168.1.1", "10.255.255.255", "172.16.0.1"):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect((probe_target, 80))
            candidate = sock.getsockname()[0]
            if _is_usable_lan_ipv4(candidate):
                return candidate
        except OSError:
            continue
        finally:
            sock.close()

    # 2. Fallback: inspect active OS interfaces, preferring physical Wi-Fi/Ethernet over Docker/VPN.
    interfaces = detect_local_interfaces()
    for iface_name, iface in interfaces:
        if isinstance(iface, ipaddress.IPv4Interface) and not is_virtual_interface(iface_name):
            candidate = str(iface.ip)
            if _is_usable_lan_ipv4(candidate):
                return candidate
    for _iface_name, iface in interfaces:
        if isinstance(iface, ipaddress.IPv4Interface):
            candidate = str(iface.ip)
            if _is_usable_lan_ipv4(candidate):
                return candidate

    # 3. Last-resort fallback: hostname resolution.
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            candidate = str(info[4][0])
            if _is_usable_lan_ipv4(candidate):
                return candidate
    except OSError:
        pass

    return "127.0.0.1"
