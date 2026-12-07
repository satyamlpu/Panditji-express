"""Expo Updates code-signing helpers (RSA PKCS#1 v1.5 / SHA-256).

Used by the PUBLISH PIPELINE (CI, which holds the private key as a secret) to
sign manifests/directives, and by TESTS to prove signatures verify against the
certificate embedded in the app build. The request-serving backend does NOT
import this module and never holds a private key — it only serves the
pre-signed bytes produced here.

Signature format matches what ``expo-updates`` expects:
  - the signed payload is the EXACT UTF-8 bytes of the manifest/directive string
    that is sent on the wire (sign the bytes you serve, serve the bytes you sign);
  - ``expo-signature`` is a Structured-Field dictionary:
        sig="<base64>", keyid="main", alg="rsa-v1_5-sha256"
  - the algorithm is RSASSA-PKCS1-v1_5 over SHA-256 (``rsa-v1_5-sha256``), which
    is the alg the apps embed in ``updates.codeSigningMetadata``.
"""

from __future__ import annotations

import base64
import re

DEFAULT_KEYID = "main"
DEFAULT_ALG = "rsa-v1_5-sha256"


def generate_keypair(common_name: str = "Panditji OTA") -> tuple[bytes, bytes]:
    """Generate an RSA keypair + self-signed certificate (PEM, PEM).

    Mirrors ``expo-updates codesigning:generate`` closely enough for tests: a
    self-signed cert whose public key verifies manifests signed by the key.
    Returns ``(private_key_pem, certificate_pem)``.
    """
    import datetime

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    now = datetime.datetime.now(datetime.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=1))
        .not_valid_after(now + datetime.timedelta(days=3650))
        .sign(key, hashes.SHA256())
    )
    private_pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    cert_pem = cert.public_bytes(serialization.Encoding.PEM)
    return private_pem, cert_pem


def sign_string(body: str, private_key_pem: bytes) -> str:
    """Return the base64 RSA-v1_5-SHA256 signature of ``body``'s UTF-8 bytes."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    key = serialization.load_pem_private_key(private_key_pem, password=None)
    sig = key.sign(body.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())
    return base64.b64encode(sig).decode("ascii")


def build_signature_header(sig: str, keyid: str = DEFAULT_KEYID, alg: str = DEFAULT_ALG) -> str:
    """Structured-Field dictionary string for the ``expo-signature`` header."""
    return f'sig="{sig}", keyid="{keyid}", alg="{alg}"'


def parse_signature_header(header: str) -> dict[str, str]:
    """Parse ``sig="..", keyid="..", alg=".."`` into a dict (quotes stripped)."""
    out: dict[str, str] = {}
    for m in re.finditer(r'(\w+)="([^"]*)"', header or ""):
        out[m.group(1)] = m.group(2)
    return out


def _public_key_from_cert(certificate_pem: bytes):
    from cryptography import x509

    return x509.load_pem_x509_certificate(certificate_pem).public_key()


def verify_string(body: str, sig_b64: str, certificate_pem: bytes) -> bool:
    """True iff ``sig_b64`` is a valid RSA-v1_5-SHA256 signature of ``body``
    under the public key in ``certificate_pem`` (what the client does)."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    try:
        pub = _public_key_from_cert(certificate_pem)
        pub.verify(
            base64.b64decode(sig_b64),
            body.encode("utf-8"),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def asset_hash(data: bytes) -> str:
    """Base64URL (no padding) SHA-256 of asset bytes — the manifest ``hash``
    value the client re-computes and checks."""
    import hashlib

    digest = hashlib.sha256(data).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
