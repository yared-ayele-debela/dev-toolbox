# Personal Vault

Personal Vault is a command-line utility that encrypts individual files or complete directory trees into `.vlt` archive containers.

## Cryptography

- AES-256-GCM for authenticated encryption
- 64 KiB encrypted chunks
- 12-byte random nonce for each chunk
- Argon2id key derivation
- 16-byte random salt
- 64 MiB memory cost
- 3 iterations
- Parallelism of 4
- 32-byte derived key

Each encrypted chunk is authenticated. Modified ciphertext, metadata, or an incorrect password causes verification or decryption to fail.

## Requirements

- Python 3.9+
- `argon2-cffi`
- `cryptography`

## Installation

```bash
chmod +x install.sh
./install.sh
```

This creates a `vault` symlink in `~/.local/bin`. Ensure that directory is in `PATH`.

Manual installation:

```bash
python3 -m pip install -r requirements.txt
ln -sf "$(pwd)/vault.py" ~/.local/bin/vault
chmod +x ~/.local/bin/vault
```

## Usage

```bash
# Show general help
vault
vault --help

# Show command-specific help
vault help encrypt
vault help decrypt
vault help list
vault help verify
```

### Encrypt

```bash
vault encrypt <file-or-directory>
```

The default output path is the target name plus `.vlt`.

```bash
vault encrypt secret.pdf --out backup.vlt
vault encrypt project-folder --out project.vlt
```

After encryption, the CLI asks whether to delete the original. Use flags for non-interactive behavior:

```bash
# Keep the original
vault encrypt secret.pdf --keep

# Wipe and delete the original after successful encryption
vault encrypt secret.pdf --wipe
```

`--wipe` overwrites source files before deleting them. It is not a substitute for full-disk encryption or secure erasure on copy-on-write, SSD, snapshot, or network filesystems.

### List

Inspect archive metadata and contents without extracting data:

```bash
vault list backup.vlt
```

### Verify

Check the password and authenticate every encrypted chunk:

```bash
vault verify backup.vlt
```

### Decrypt

Restore a file or directory:

```bash
vault decrypt backup.vlt
```

By default, decryption uses the original name and timestamps stored in the vault metadata.

Use an explicit destination when needed:

```bash
vault decrypt backup.vlt --out /path/to/restored-folder
```

## Archive Format

The V2 archive format contains:

```text
Magic
Salt
Argon2 parameters
Chunk count
Encrypted metadata length
Encrypted metadata
Chunks
```

Directories are packaged into a tar archive before encryption. Timestamps and permissions needed for restoration are included in the metadata/payload.

## Security Notes

- Use a strong, unique passphrase. Personal Vault enforces a minimum of eight characters, but a longer passphrase is strongly recommended.
- Lost passwords cannot be recovered.
- Keep a separate copy of vault files and passwords.
- A successful decrypt or verify result proves that the archive authenticated successfully.
- No encryption system can protect unencrypted originals that remain on disk.

## Project Files

```text
vault.py       # CLI and archive implementation
requirements.txt
install.sh
uninstall.sh
HOW_TO_USE.md
```
