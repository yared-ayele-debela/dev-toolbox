#!/usr/bin/env bash
# PersonalVault Uninstaller
set -e

TARGET="$HOME/.local/bin/vault"

if [ -L "$TARGET" ] || [ -f "$TARGET" ]; then
    rm -f "$TARGET"
    echo "✔ Successfully uninstalled 'vault' from $TARGET"
else
    echo "ℹ 'vault' is not installed in $TARGET"
fi
