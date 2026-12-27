#!/usr/bin/env bash
# ==============================================================================
# ClipMgr Installer for Ubuntu Linux
# ==============================================================================
# Checks dependencies, installs CLI executable, configures systemd user service,
# and sets up global desktop hotkeys (Ctrl+Alt+V).
# ==============================================================================

set -e

# Visual colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
CONFIG_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/clipmgr"
DATA_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/clipmgr"
SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"
DESKTOP_DIR="${HOME}/.local/share/applications"

print_banner() {
    echo -e "${CYAN}${BOLD}"
    echo "   ____ _ _       __  __            "
    echo "  / ___| (_)_ __ |  \/  | __ _ _ __ "
    echo " | |   | | | '_ \| |\/| |/ _\` | '__|"
    echo " | |___| | | |_) | |  | | (_| | |   "
    echo "  \____|_|_| .__/|_|  |_|\__, |_|   "
    echo "           |_|           |___/      "
    echo -e "${NC}"
    echo -e "${BLUE}Advanced, Privacy-First Clipboard Manager for Linux${NC}\n"
}

log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

check_prerequisites() {
    log_info "Verifying system prerequisites..."

    # Check Python 3
    if ! command -v python3 >/dev/null 2>&1; then
        log_error "python3 is not installed. Please install python3 first."
        exit 1
    fi

    # Check PyGObject (GTK 3)
    if ! python3 -c "import gi; gi.require_version('Gtk', '3.0')" >/dev/null 2>&1; then
        log_error "PyGObject (python3-gi) or GTK 3 is not installed."
        echo -e "Install system packages with:\n  ${BOLD}sudo apt update && sudo apt install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0${NC}"
        exit 1
    fi

    # Detect active session
    SESSION="${XDG_SESSION_TYPE:-x11}"
    log_info "Detected session type: ${BOLD}${SESSION}${NC}"

    # Check clipboard utilities
    HAS_XCLIP=false
    HAS_WL=false

    if command -v xclip >/dev/null 2>&1; then
        HAS_XCLIP=true
    fi

    if command -v wl-paste >/dev/null 2>&1 && command -v wl-copy >/dev/null 2>&1; then
        HAS_WL=true
    fi

    if [ "$SESSION" = "wayland" ]; then
        if [ "$HAS_WL" = true ]; then
            log_success "wl-clipboard (wl-paste/wl-copy) detected for Wayland."
        else
            log_warn "wl-clipboard is NOT installed on this Wayland session!"
            echo -e "  To ensure event-driven clipboard capture, please install it:\n  ${BOLD}sudo apt install -y wl-clipboard${NC}\n"
        fi
    else
        if [ "$HAS_XCLIP" = true ]; then
            log_success "xclip detected for X11."
        else
            log_warn "xclip is NOT installed on this X11 session."
            echo -e "  While PyGObject GTK clipboard works natively, xclip is recommended as fallback:\n  ${BOLD}sudo apt install -y xclip${NC}\n"
        fi
    fi

    # Check direct paste tools (xdotool / wtype)
    if [ "$SESSION" = "x11" ]; then
        if command -v xdotool >/dev/null 2>&1; then
            log_success "xdotool detected (enables Shift+Enter direct auto-pasting)."
        else
            log_warn "xdotool is not installed. Shift+Enter will copy to clipboard instead of auto-pasting."
            echo -e "  To enable instant Shift+Enter auto-pasting:\n  ${BOLD}sudo apt install -y xdotool${NC}\n"
        fi
    else
        if command -v wtype >/dev/null 2>&1 || command -v ydotool >/dev/null 2>&1; then
            log_success "wtype/ydotool detected for Wayland auto-pasting."
        else
            log_warn "Neither wtype nor ydotool found for Wayland auto-pasting."
            echo -e "  Shift+Enter will copy to clipboard. For direct pasting, install wtype:\n  ${BOLD}sudo apt install -y wtype${NC}\n"
        fi
    fi

    # Check Keybinder for X11 hotkey
    if python3 -c "import gi; gi.require_version('Keybinder', '3.0')" >/dev/null 2>&1; then
        log_success "Keybinder 3.0 available for X11 global hotkeys."
    else
        log_warn "gir1.2-keybinder-3.0 not found. You can install it with: sudo apt install -y gir1.2-keybinder-3.0"
    fi

    log_success "Prerequisites check complete."
}

install_python_deps() {
    log_info "Ensuring Python dependencies (rapidfuzz, pyyaml, cryptography)..."

    python3 -c "import rapidfuzz, yaml, cryptography" >/dev/null 2>&1 || {
        log_info "Installing missing Python packages via pip..."
        pip3 install --user --break-system-packages -r "${INSTALL_DIR}/requirements.txt" || \
        pip3 install --user -r "${INSTALL_DIR}/requirements.txt" || {
            log_warn "Failed to install via pip. Ensure rapidfuzz and pyyaml are available."
        }
    }

    log_success "Python dependencies verified."
}

install_binary() {
    log_info "Installing executable wrapper to ${BIN_DIR}/clipmgr..."
    mkdir -p "${BIN_DIR}"

    cat <<EOF > "${BIN_DIR}/clipmgr"
#!/usr/bin/env bash
export PYTHONPATH="${INSTALL_DIR}/src:\${PYTHONPATH}"
exec python3 -m clipmgr.main "\$@"
EOF

    chmod 755 "${BIN_DIR}/clipmgr"
    log_success "Executable wrapper installed at ${BIN_DIR}/clipmgr."
}

install_config() {
    log_info "Setting up configuration directory (mode 0700)..."
    mkdir -p "${CONFIG_DIR}"
    chmod 700 "${CONFIG_DIR}"

    mkdir -p "${DATA_DIR}"
    chmod 700 "${DATA_DIR}"

    if [ ! -f "${CONFIG_DIR}/config.yaml" ]; then
        cp "${INSTALL_DIR}/config/config.example.yaml" "${CONFIG_DIR}/config.yaml"
        chmod 600 "${CONFIG_DIR}/config.yaml"
        log_success "Initialized configuration at ${CONFIG_DIR}/config.yaml."
    else
        log_info "Configuration file already exists at ${CONFIG_DIR}/config.yaml (preserving)."
    fi
}

install_desktop_entry() {
    log_info "Installing desktop entry..."
    mkdir -p "${DESKTOP_DIR}"

    cat <<EOF > "${DESKTOP_DIR}/clipmgr.desktop"
[Desktop Entry]
Name=ClipMgr
GenericName=Clipboard Manager
Comment=Advanced, Privacy-First Clipboard Manager for Linux
Exec=${BIN_DIR}/clipmgr toggle
Icon=edit-paste
Terminal=false
Type=Application
Categories=Utility;System;
Keywords=clipboard;history;paste;copy;clip;
StartupNotify=false
EOF

    chmod 644 "${DESKTOP_DIR}/clipmgr.desktop"
    log_success "Desktop entry installed at ${DESKTOP_DIR}/clipmgr.desktop."
}

install_systemd_service() {
    log_info "Installing systemd user service..."
    mkdir -p "${SYSTEMD_USER_DIR}"

    cat <<EOF > "${SYSTEMD_USER_DIR}/clipmgr.service"
[Unit]
Description=ClipMgr - Advanced Clipboard Manager Daemon
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
ExecStart=${BIN_DIR}/clipmgr daemon
Restart=on-failure
RestartSec=3
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=graphical-session.target
EOF

    if command -v systemctl >/dev/null 2>&1; then
        log_info "Reloading systemd user daemon and enabling clipmgr service..."
        systemctl --user daemon-reload || true
        systemctl --user enable clipmgr.service || true
        systemctl --user restart clipmgr.service || true
        log_success "Systemd user service enabled and started."
    else
        log_warn "systemctl not available. Start clipmgr manually with 'clipmgr daemon'."
    fi
}

setup_hotkey() {
    log_info "Configuring desktop global hotkey (Ctrl+Alt+V)..."
    "${BIN_DIR}/clipmgr" setup-hotkey || true
}

main() {
    print_banner
    check_prerequisites
    install_python_deps
    install_binary
    install_config
    install_desktop_entry
    install_systemd_service
    setup_hotkey

    echo
    echo -e "${GREEN}${BOLD}═══════════════════════════════════════════════════════════════════════════${NC}"
    echo -e "${GREEN}${BOLD}   ClipMgr has been successfully installed and activated!${NC}"
    echo -e "${GREEN}${BOLD}═══════════════════════════════════════════════════════════════════════════${NC}"
    echo -e "  - Open History Popup:  ${CYAN}${BOLD}Ctrl+Alt+V${NC} or run: ${BOLD}clipmgr toggle${NC}"
    echo -e "  - Direct Auto-Paste:   Select entry and press ${CYAN}${BOLD}Shift+Enter${NC}"
    echo -e "  - Toggle Pin:          Select entry and press ${CYAN}${BOLD}Ctrl+P${NC}"
    echo -e "  - CLI Commands:        ${BOLD}clipmgr list${NC}, ${BOLD}clipmgr stats${NC}, ${BOLD}clipmgr export${NC}"
    echo -e "  - Service Status:      ${BOLD}systemctl --user status clipmgr${NC}"
    echo -e "  - Configuration:       ${BOLD}${CONFIG_DIR}/config.yaml${NC}"
    echo
}

main "$@"
