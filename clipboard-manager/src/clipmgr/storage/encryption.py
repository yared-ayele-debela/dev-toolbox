"""Encryption at rest helper using authenticated cryptography (Fernet / AES-GCM)."""

import base64
import logging
import os
from pathlib import Path
from typing import Optional

from clipmgr.constants import KEY_FILE, secure_file

logger = logging.getLogger(__name__)

# Check if cryptography library is available
try:
    from cryptography.fernet import Fernet
    _CRYPTO_AVAILABLE = True
except ImportError:
    _CRYPTO_AVAILABLE = False


class ContentCipher:
    """Handles transparent encryption and decryption of clipboard content at rest."""

    def __init__(self, key_path: Optional[Path] = None, enabled: bool = False) -> None:
        self.enabled = enabled and _CRYPTO_AVAILABLE
        self.key_path = key_path or KEY_FILE
        self._fernet: Optional[Any] = None

        if self.enabled:
            self._init_cipher()

    def _init_cipher(self) -> None:
        """Initialize the Fernet cipher from key file or generate a new secure key."""
        try:
            if not self.key_path.exists():
                key = Fernet.generate_key()
                self.key_path.parent.mkdir(parents=True, exist_ok=True)
                with open(self.key_path, "wb") as f:
                    f.write(key)
                secure_file(self.key_path)
                logger.info("Generated new encryption key at %s", self.key_path)
            else:
                secure_file(self.key_path)
                with open(self.key_path, "rb") as f:
                    key = f.read().strip()

            self._fernet = Fernet(key)
        except Exception as e:
            logger.error("Failed to initialize content cipher: %s. Disabling encryption.", e)
            self.enabled = False

    def encrypt(self, text: str) -> str:
        """Encrypt plain text into an authenticated ciphertext string."""
        if not self.enabled or not self._fernet or not text:
            return text
        try:
            encrypted_bytes = self._fernet.encrypt(text.encode("utf-8"))
            return "ENC:" + base64.b64encode(encrypted_bytes).decode("ascii")
        except Exception as e:
            logger.error("Encryption error: %s", e)
            return text

    def decrypt(self, text: str) -> str:
        """Decrypt ciphertext back to plain text."""
        if not self.enabled or not self._fernet or not text:
            return text
        if not text.startswith("ENC:"):
            # Plain text entry (not encrypted or created prior to encryption)
            return text
        try:
            raw_b64 = text[4:]
            encrypted_bytes = base64.b64decode(raw_b64.encode("ascii"))
            decrypted = self._fernet.decrypt(encrypted_bytes).decode("utf-8")
            return decrypted
        except Exception as e:
            logger.error("Decryption error: %s", e)
            return "[Decryption Failed]"
