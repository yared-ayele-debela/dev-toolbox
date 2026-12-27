#!/usr/bin/env bash
# PersonalVault Installer
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$HOME/.local/bin"
TARGET="$BIN_DIR/vault"

echo "🔒 Installing Personal Vault CLI..."

# 1. Install dependencies
echo "• Checking Python dependencies..."
python3 -m pip install --user --break-system-packages -r "$SCRIPT_DIR/requirements.txt" >/dev/null 2>&1 || \
python3 -m pip install --user -r "$SCRIPT_DIR/requirements.txt"

# 2. Make vault.py executable
chmod +x "$SCRIPT_DIR/vault.py"

# 3. Create ~/.local/bin if not present
mkdir -p "$BIN_DIR"

# 4. Create symlink
ln -sf "$SCRIPT_DIR/vault.py" "$TARGET"
chmod +x "$TARGET"

echo ""
echo "✔ Installation complete!"
echo "  Command installed: $TARGET"
echo ""
echo "Try running:"
echo "  vault"
echo "  vault help"
