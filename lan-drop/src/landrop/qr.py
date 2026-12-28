"""Offline QR code generation for browser SVG and terminal display."""

from __future__ import annotations

import io
import segno


def generate_qr_svg(data: str, *, scale: int = 6, border: int = 2) -> str:
    """Generate a self-contained inline SVG QR code string (zero external requests)."""
    qr = segno.make(data, error="m")
    buf = io.BytesIO()
    qr.save(
        buf,
        kind="svg",
        xmldecl=False,
        svgclass="landrop-qr-svg",
        scale=scale,
        border=border,
        omitsize=True,
        dark="#09090b",
        light="#ffffff",
    )
    return buf.getvalue().decode("utf-8")


def generate_qr_terminal(data: str) -> str:
    """Generate a compact Unicode QR code suitable for terminal output."""
    qr = segno.make(data, error="m")
    buf = io.StringIO()
    qr.terminal(out=buf, compact=True, border=1)
    return buf.getvalue()
