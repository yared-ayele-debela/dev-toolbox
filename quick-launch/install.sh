#!/usr/bin/env bash
# ==============================================================================
# QuickLaunch Installer for Ubuntu Linux
# ==============================================================================
# Sets up dependencies, installs CLI binary, configures systemd user service,
# and integrates global hotkeys for X11 and Wayland.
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
CONFIG_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/quicklaunch"
SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"
DESKTOP_DIR="${HOME}/.local/share/applications"

print_banner() {
    echo -e "${CYAN}${BOLD}"
    echo "  ___         _       _    _                             _     "
    echo " / _ \  _   _(_)  ___| | _| |    __ _  _   _  _ __   ___ | |__  "
    echo "| | | || | | | | / __| |/ / |   / _\` || | | || '_ \ / __|| '_ \ "
    echo "| |_| || |_| | || (__|   <| |__| (_| || |_| || | | | (__ | | | |"
    echo " \__\_\ \__,_|_| \___|_|\_\_____\__,_| \__,_||_| |_|\___||_| |_|"
    echo -e "${NC}"
    echo -e "${BLUE}Advanced Quick Launcher for Ubuntu (Raycast/Alfred spirit)${NC}\n"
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
    log_info "Checking system requirements..."

    # Check Python 3
    if ! command -v python3 >/dev/null 2>&1; then
        log_error "python3 is not installed. Please install python3 first."
        exit 1
    fi

    # Check PyGObject (GTK 3)
    if ! python3 -c "import gi; gi.require_version('Gtk', '3.0')" >/dev/null 2>&1; then
        log_warn "PyGObject (python3-gi) or GTK 3 is not installed."
        echo -e "Install system packages with:\n  ${BOLD}sudo apt update && sudo apt install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 gir1.2-keybinder-3.0${NC}"
        exit 1
    fi

    # Check Keybinder for X11
    if ! python3 -c "import gi; gi.require_version('Keybinder', '3.0')" >/dev/null 2>&1; then
        log_warn "Keybinder 3.0 is recommended for X11 global hotkeys."
        echo -e "You can install it with:\n  ${BOLD}sudo apt install -y gir1.2-keybinder-3.0${NC}"
    fi

    log_success "System prerequisites verified."
}

install_python_deps() {
    log_info "Installing Python dependencies (rapidfuzz, pyyaml, watchdog)..."

    # Install pip packages if not present
    python3 -c "import rapidfuzz, yaml" >/dev/null 2>&1 || {
        log_info "Installing core packages using pip..."
        pip3 install --user --break-system-packages -r "${INSTALL_DIR}/requirements.txt" || \
        pip3 install --user -r "${INSTALL_DIR}/requirements.txt" || {
            log_warn "Failed to install via pip. Ensure rapidfuzz and pyyaml are installed."
        }
    }

    log_success "Python dependencies ready."
}

install_binary() {
    log_info "Installing executable to ${BIN_DIR}/quicklaunch..."
    mkdir -p "${BIN_DIR}"

    # Wrapper script that points to current installation directory
    cat <<EOF > "${BIN_DIR}/quicklaunch"
#!/usr/bin/env bash
export PYTHONPATH="${INSTALL_DIR}/src:\${PYTHONPATH}"
exec "${INSTALL_DIR}/bin/quicklaunch" "\$@"
EOF
    chmod +x "${BIN_DIR}/quicklaunch"

    # Check PATH
    if [[ ":$PATH:" != *":${BIN_DIR}:"* ]]; then
        log_warn "${BIN_DIR} is not currently in your PATH."
        echo -e "Add it by adding this line to ~/.bashrc or ~/.zshrc:\n  ${BOLD}export PATH=\"\$HOME/.local/bin:\$PATH\"${NC}"
    fi

    log_success "quicklaunch binary installed to ${BIN_DIR}/quicklaunch"
}

install_config() {
    log_info "Setting up configuration in ${CONFIG_DIR}..."
    mkdir -p "${CONFIG_DIR}"

    if [ -f "${CONFIG_DIR}/config.yaml" ]; then
        log_info "Existing config.yaml found; leaving it unchanged."
    else
        cp "${INSTALL_DIR}/config/config.yaml" "${CONFIG_DIR}/config.yaml"
        log_success "Created default config file at ${CONFIG_DIR}/config.yaml"
    fi
}

install_desktop_entry() {
    log_info "Creating desktop entry for application launcher..."
    mkdir -p "${DESKTOP_DIR}"

    cat <<EOF > "${DESKTOP_DIR}/quicklaunch.desktop"
[Desktop Entry]
Name=QuickLaunch
Comment=Advanced Quick Launcher
Exec=${BIN_DIR}/quicklaunch toggle
Icon=system-search
Terminal=false
Type=Application
Categories=Utility;System;
StartupNotify=false
EOF
    chmod +x "${DESKTOP_DIR}/quicklaunch.desktop"
    log_success "Desktop entry created at ${DESKTOP_DIR}/quicklaunch.desktop"
}

setup_hotkeys() {
    log_info "Detecting session type and configuring hotkeys..."
    local session_type
    session_type=$(python3 -c "from quicklaunch.constants import detect_session_type; print(detect_session_type())" 2>/dev/null || echo "unknown")

    log_info "Session type detected: ${BOLD}${session_type}${NC}"

    if command -v gsettings >/dev/null 2>&1; then
        log_info "Configuring GNOME custom shortcut (Ctrl+Alt+Space -> quicklaunch toggle)..."
        "${BIN_DIR}/quicklaunch" setup-hotkey || log_warn "Could not configure GNOME shortcut automatically."
    fi

    if [ "$session_type" = "x11" ]; then
        log_info "Under X11, QuickLaunch daemon natively grabs Ctrl+Alt+Space via Keybinder."
    elif [ "$session_type" = "wayland" ]; then
        log_info "Under Wayland, GNOME custom shortcut handles the global toggle."
    fi
}

install_systemd_service() {
    log_info "Setting up systemd user service..."
    mkdir -p "${SYSTEMD_USER_DIR}"

    cat <<EOF > "${SYSTEMD_USER_DIR}/quicklaunch.service"
[Unit]
Description=QuickLaunch - Advanced Quick Launcher Daemon
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
ExecStart=${BIN_DIR}/quicklaunch daemon
Restart=on-failure
RestartSec=3
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=graphical-session.target
EOF

    if command -v systemctl >/dev/null 2>&1; then
        systemctl --user daemon-reload || true
        systemctl --user enable --now quicklaunch.service || {
            log_warn "Could not start systemd service automatically. You can start it manually with:"
            echo "  systemctl --user enable --now quicklaunch.service"
        }
        log_success "Systemd user service enabled and started."
    fi
}

do_uninstall() {
    echo -e "${YELLOW}${BOLD}Uninstalling QuickLaunch...${NC}\n"

    # Stop and disable service
    if command -v systemctl >/dev/null 2>&1; then
        log_info "Stopping systemd user service..."
        systemctl --user stop quicklaunch.service 2>/dev/null || true
        systemctl --user disable quicklaunch.service 2>/dev/null || true
        rm -f "${SYSTEMD_USER_DIR}/quicklaunch.service"
        systemctl --user daemon-reload 2>/dev/null || true
    fi

    # Kill daemon if running
    "${BIN_DIR}/quicklaunch" quit 2>/dev/null || true

    # Remove GNOME shortcut
    python3 -c "from quicklaunch.hotkey.wayland import remove_gnome_shortcut; remove_gnome_shortcut()" 2>/dev/null || true

    # Remove binary and desktop file
    rm -f "${BIN_DIR}/quicklaunch"
    rm -f "${DESKTOP_DIR}/quicklaunch.desktop"

    log_success "QuickLaunch removed from system."
    echo -e "Note: Your config (${CONFIG_DIR}) and usage history were preserved."
    echo -e "To delete them manually: rm -rf ${CONFIG_DIR} ~/.local/share/quicklaunch"
    exit 0
}

do_status() {
    echo -e "${BOLD}QuickLaunch Status Check:${NC}\n"
    if command -v systemctl >/dev/null 2>&1; then
        echo -e "${CYAN}Systemd Service:${NC}"
        systemctl --user status quicklaunch.service --no-pager || true
        echo ""
    fi

    echo -e "${CYAN}IPC Status:${NC}"
    "${BIN_DIR}/quicklaunch" status || echo "Daemon is not responding over socket."
    exit 0
}

# Parse options
case "$1" in
    --uninstall|-u)
        do_uninstall
        ;;
    --status|-s)
        do_status
        ;;
    --help|-h)
        echo "Usage: ./install.sh [OPTIONS]"
        echo "Options:"
        echo "  --status, -s     Check daemon and systemd service status"
        echo "  --uninstall, -u  Uninstall QuickLaunch and stop background services"
        echo "  --help, -h       Show this help message"
        exit 0
        ;;
esac

# Main installation flow
print_banner
check_prerequisites
install_python_deps
install_binary
install_config
install_desktop_entry
setup_hotkeys
install_systemd_service

echo ""
log_success "QuickLaunch installation completed successfully!"
echo -e "\n${BOLD}Quick Start Guide:${NC}"
echo -e "  1. Toggle Launcher:  ${GREEN}Ctrl+Alt+Space${NC} (or run '${BOLD}quicklaunch toggle${NC}')"
echo -e "  2. Edit Config:      ${GREEN}quicklaunch config${NC} (at ${CONFIG_DIR}/config.yaml)"
echo -e "  3. Service Status:   ${GREEN}systemctl --user status quicklaunch${NC}"
echo -e "  4. Check Index:      ${GREEN}quicklaunch status${NC}"
