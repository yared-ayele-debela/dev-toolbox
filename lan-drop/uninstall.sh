#!/usr/bin/env bash
# LanDrop Uninstaller
set -euo pipefail

TARGET="$HOME/.local/bin/landrop"

if [ -L "$TARGET" ] || [ -f "$TARGET" ]; then
  rm -f "$TARGET"
  echo "Removed $TARGET"
else
  echo "No installed landrop symlink found at $TARGET"
fi
