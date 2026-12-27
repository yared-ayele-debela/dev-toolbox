"""Tests for local-network IP enforcement and network configuration."""

import ipaddress

import pytest

from landrop.config import (
    _parse_ip_addr_output,
    is_local_network_ip,
    is_loopback_ip,
    is_virtual_interface,
)


@pytest.mark.parametrize(
    "ip",
    [
        "127.0.0.1",
        "127.0.1.1",
        "::1",
        "::ffff:127.0.0.1",
        "192.168.0.1",
        "192.168.1.42",
        "10.0.0.5",
        "172.16.0.10",
        "172.31.255.254",
        "169.254.12.34",
        "::ffff:192.168.1.15",
        "fd00::1",
        "fe80::1%wlan0",
    ],
)
def test_local_network_ips_allowed(ip: str) -> None:
    assert is_local_network_ip(ip) is True


@pytest.mark.parametrize(
    "ip",
    [
        "8.8.8.8",
        "1.1.1.1",
        "203.0.113.42",
        "172.32.0.1",
        "192.169.1.1",
        "0.0.0.0",
        "224.0.0.1",
        "2606:4700:4700::1111",
        "",
        "not-an-ip",
    ],
)
def test_non_local_ips_blocked(ip: str) -> None:
    assert is_local_network_ip(ip) is False


def test_loopback_detection() -> None:
    assert is_loopback_ip("127.0.0.1") is True
    assert is_loopback_ip("::1") is True
    assert is_loopback_ip("::ffff:127.0.0.1") is True
    assert is_loopback_ip("192.168.1.10") is False
    assert is_loopback_ip("10.0.0.2") is False


def test_campus_non_rfc1918_local_subnet_allowed_when_attached() -> None:
    wifi_subnet = ipaddress.ip_network("157.138.164.0/22")
    # Same Wi-Fi subnet is allowed
    assert is_local_network_ip("157.138.165.42", extra_subnets=(wifi_subnet,)) is True
    assert is_local_network_ip("157.138.166.10", extra_subnets=(wifi_subnet,)) is True
    # Unrelated public IP is still blocked
    assert is_local_network_ip("8.8.8.8", extra_subnets=(wifi_subnet,)) is False
    assert is_local_network_ip("157.138.170.5", extra_subnets=(wifi_subnet,)) is False


def test_parse_ip_addr_output_and_virtual_interface_filtering() -> None:
    sample = """
1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever
2: wlp0s20f3    inet 157.138.166.10/22 brd 157.138.167.255 scope global wlp0s20f3\\       valid_lft 191sec
4: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0\\       valid_lft forever
5: br-b7d6dda958ae    inet 172.20.0.1/16 brd 172.20.255.255 scope global br-b7d6dda958ae\\       valid_lft forever
"""
    parsed = _parse_ip_addr_output(sample)
    assert len(parsed) == 4
    names_to_nets = {name: str(iface.network) for name, iface in parsed}
    assert names_to_nets["wlp0s20f3"] == "157.138.164.0/22"
    assert is_virtual_interface("wlp0s20f3") is False
    assert is_virtual_interface("docker0") is True
    assert is_virtual_interface("br-b7d6dda958ae") is True
    assert is_virtual_interface("lo") is True
