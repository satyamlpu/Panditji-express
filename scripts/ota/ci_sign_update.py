#!/usr/bin/env python3
"""Self-hosted Expo OTA: build + sign an update manifest in CI.

The publish pipeline (GitHub Actions) holds the RSA private key as an encrypted
secret and runs this script to:

  1. BUILD an Expo Updates Protocol manifest from an ``expo export`` output,
     with asset URLs pointing at a durable host (a GitHub Release) and each
     ``hash`` set to the base64url (unpadded) SHA-256 of the asset bytes;
  2. SIGN the EXACT UTF-8 bytes of the serialized manifest with the private key
     (RSASSA-PKCS1-v1_5 over SHA-256 — ``rsa-v1_5-sha256``);
  3. VERIFY that signature against the app's COMMITTED public certificate and
     FAIL CLOSED if it does not match, so a manifest the installed app would
     reject is never uploaded or registered.

The request-serving backend never runs this and never holds a private key — it
stores and serves the exact pre-signed bytes this script emits. This mirrors
``backend/app/services/ota_signing.py`` byte-for-byte (same payload, same alg,
same header), and a backend test cross-checks the two agree.

Only dependency: ``cryptography`` (already used by the backend and available on
the GitHub-hosted runner). No backend/app imports, so the mobile CI job stays
self-contained.

Usage (prepare = build + sign + self-verify in one step):

    python scripts/ota/ci_sign_update.py prepare \
        --dist customer-app/dist \
        --platform android \
        --runtime 1.0.1 \
        --asset-base-url https://github.com/<owner>/<repo>/releases/download/<tag> \
        --private-key "$CODE_SIGNING_KEY" \
        --certificate customer-app/certs/certificate.pem \
        --out-dir out

Writes ``out/manifest.json`` (the exact bytes to serve), ``out/signature.txt``
(the base64 signature), ``out/expo-signature.txt`` (the structured-field header),
and ``out/upload-files.txt`` (bundle + assets to attach to the Release). Prints
nothing secret.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

DEFAULT_KEYID = "main"
DEFAULT_ALG = "rsa-v1_5-sha256"

# Minimal content-type map for the assets expo export emits.
_CONTENT_TYPES = {
    "js": "application/javascript",
    "hbc": "application/javascript",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "ttf": "font/ttf",
    "otf": "font/otf",
    "json": "application/json",
    "mp4": "video/mp4",
    "svg": "image/svg+xml",
}


def _b64url_sha256(data: bytes) -> str:
    digest = hashlib.sha256(data).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _content_type(ext: str) -> str:
    return _CONTENT_TYPES.get(ext.lower().lstrip("."), "application/octet-stream")


def _asset_url(base: str, key: str) -> str:
    return f"{base.rstrip('/')}/{key}"


def build_manifest(
    *,
    dist: Path,
    platform: str,
    runtime: str,
    asset_base_url: str,
    extra: dict | None = None,
) -> tuple[dict, list[Path]]:
    """Assemble an Expo Updates manifest from an ``expo export`` output.

    Returns ``(manifest_dict, files_to_upload)``. ``files_to_upload`` are the
    local bundle + asset paths whose basenames the asset URLs point at.
    """
    meta_path = dist / "metadata.json"
    if not meta_path.is_file():
        raise SystemExit(f"expo export metadata not found: {meta_path}")
    meta = json.loads(meta_path.read_text())
    file_meta = meta.get("fileMetadata", {}).get(platform)
    if not file_meta:
        raise SystemExit(f"no fileMetadata for platform '{platform}' in {meta_path}")

    uploads: list[Path] = []

    # Launch asset (the JS bundle).
    bundle_rel = file_meta["bundle"]
    bundle_path = dist / bundle_rel
    if not bundle_path.is_file():
        raise SystemExit(f"bundle missing: {bundle_path}")
    bundle_bytes = bundle_path.read_bytes()
    bundle_key = Path(bundle_rel).name
    uploads.append(bundle_path)
    launch_asset = {
        "key": "bundle",
        "contentType": "application/javascript",
        "fileExtension": ".bundle",
        "url": _asset_url(asset_base_url, bundle_key),
        "hash": _b64url_sha256(bundle_bytes),
    }

    assets = []
    for a in file_meta.get("assets", []):
        a_rel = a["path"]
        a_ext = a.get("ext", Path(a_rel).suffix.lstrip("."))
        a_path = dist / a_rel
        if not a_path.is_file():
            raise SystemExit(f"asset missing: {a_path}")
        a_bytes = a_path.read_bytes()
        a_key = Path(a_rel).name
        uploads.append(a_path)
        assets.append(
            {
                "key": a_key,
                "contentType": _content_type(a_ext),
                "fileExtension": f".{a_ext.lstrip('.')}",
                "url": _asset_url(asset_base_url, a_key),
                "hash": _b64url_sha256(a_bytes),
            }
        )

    manifest = {
        "id": str(uuid.uuid4()),
        "createdAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "runtimeVersion": runtime,
        "launchAsset": launch_asset,
        "assets": assets,
        "metadata": {},
        "extra": extra or {},
    }
    return manifest, uploads


def serialize_manifest(manifest: dict) -> str:
    """The EXACT string that is signed and served (compact, stable key order)."""
    return json.dumps(manifest, separators=(",", ":"), sort_keys=True)


def sign_string(body: str, private_key_pem: bytes) -> str:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    key = serialization.load_pem_private_key(private_key_pem, password=None)
    sig = key.sign(body.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())
    return base64.b64encode(sig).decode("ascii")


def verify_string(body: str, sig_b64: str, certificate_pem: bytes) -> bool:
    from cryptography import x509
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    try:
        pub = x509.load_pem_x509_certificate(certificate_pem).public_key()
        pub.verify(
            base64.b64decode(sig_b64),
            body.encode("utf-8"),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def build_signature_header(
    sig: str, keyid: str = DEFAULT_KEYID, alg: str = DEFAULT_ALG
) -> str:
    return f'sig="{sig}", keyid="{keyid}", alg="{alg}"'


def _load_private_key(args) -> bytes:
    if args.private_key:
        return args.private_key.encode("utf-8")
    if args.private_key_file:
        return Path(args.private_key_file).read_bytes()
    raise SystemExit("provide --private-key or --private-key-file")


def cmd_prepare(args) -> int:
    manifest, uploads = build_manifest(
        dist=Path(args.dist),
        platform=args.platform,
        runtime=args.runtime,
        asset_base_url=args.asset_base_url,
    )
    body = serialize_manifest(manifest)
    priv = _load_private_key(args)
    sig = sign_string(body, priv)

    cert_pem = Path(args.certificate).read_bytes()
    if not verify_string(body, sig, cert_pem):
        # FAIL CLOSED: the installed app embeds this same cert and would reject
        # the manifest. Never upload or register something the client won't run.
        print(
            "FATAL: signature does NOT verify against the committed certificate "
            f"({args.certificate}). The private key secret does not match the "
            "app-embedded public cert. Refusing to publish.",
            file=sys.stderr,
        )
        return 2

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / "manifest.json").write_text(body)
    (out / "signature.txt").write_text(sig)
    (out / "expo-signature.txt").write_text(build_signature_header(sig))
    (out / "upload-files.txt").write_text("\n".join(str(p) for p in uploads) + "\n")
    print(
        f"OK: manifest id={manifest['id']} runtime={args.runtime} "
        f"assets={len(manifest['assets'])} — signature verified against "
        f"{args.certificate}"
    )
    print(
        f"wrote {out}/manifest.json, signature.txt, expo-signature.txt, upload-files.txt"
    )
    return 0


def cmd_verify(args) -> int:
    body = Path(args.manifest).read_text()
    sig = Path(args.signature).read_text().strip()
    cert_pem = Path(args.certificate).read_bytes()
    ok = verify_string(body, sig, cert_pem)
    print("VERIFIED" if ok else "INVALID")
    return 0 if ok else 2


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    pp = sub.add_parser("prepare", help="build + sign + self-verify a manifest")
    pp.add_argument("--dist", required=True, help="expo export output dir")
    pp.add_argument("--platform", default="android")
    pp.add_argument("--runtime", required=True)
    pp.add_argument("--asset-base-url", required=True)
    pp.add_argument("--private-key", default=None, help="PEM string (from CI secret)")
    pp.add_argument("--private-key-file", default=None, help="PEM file path")
    pp.add_argument("--certificate", required=True, help="committed public cert PEM")
    pp.add_argument("--out-dir", default="out")
    pp.set_defaults(func=cmd_prepare)

    pv = sub.add_parser("verify", help="verify a manifest/signature against a cert")
    pv.add_argument("--manifest", required=True)
    pv.add_argument("--signature", required=True)
    pv.add_argument("--certificate", required=True)
    pv.set_defaults(func=cmd_verify)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
