#!/usr/bin/env bash
# LanDrop Installer — sets up an isolated virtual environment and links `landrop` into ~/.local/bin
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/.venv"
BIN_DIR="$HOME/.local/bin"
TARGET="$BIN_DIR/landrop"

echo "Installing LanDrop..."

if [ ! -d "$VENV_DIR" ]; then
  echo "• Creating Python virtual environment..."
  python3 -m venv "$VENV_DIR"
fi

echo "• Installing package and dependencies in .venv..."
"$VENV_DIR/bin/pip" install --upgrade pip >/dev/null
"$VENV_DIR/bin/pip" install -e "$SCRIPT_DIR"

mkdir -p "$BIN_DIR"
ln -sf "$VENV_DIR/bin/landrop" "$TARGET"

echo ""
echo "✔ LanDrop installed!"
echo "  Command: $TARGET"
echo ""
echo "Run:"
echo "  landrop"
echo "  landrop --help"
