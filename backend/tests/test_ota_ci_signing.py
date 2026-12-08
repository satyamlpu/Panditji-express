"""The CI signing script and the backend/app verification must agree.

CI (``scripts/ota/ci_sign_update.py``) holds the private key and signs the
manifest; the installed app and the backend's ``ota_signing.verify_string`` both
verify against the embedded public cert. This test proves the two code paths are
byte-compatible end to end, using a synthetic ``expo export`` layout — so a
manifest signed in CI is guaranteed to be accepted by the client.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

from app.services import ota_signing

# Load the standalone CI script (repo-root scripts/ota) by path — it has no
# package, mirrors ota_signing, and must not import the backend app.
_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "ota" / "ci_sign_update.py"
_spec = importlib.util.spec_from_file_location("ci_sign_update", _SCRIPT)
ci = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ci)


def _fake_export(dist: Path) -> None:
    """Write a minimal expo-export layout: metadata.json + bundle + one asset."""
    (dist / "_expo" / "static" / "js" / "android").mkdir(parents=True, exist_ok=True)
    (dist / "assets").mkdir(parents=True, exist_ok=True)
    bundle_rel = "_expo/static/js/android/index-abc123.hbc"
    asset_rel = "assets/logo-def456.png"
    (dist / bundle_rel).write_bytes(b"// fake hermes bundle bytes")
    (dist / asset_rel).write_bytes(b"\x89PNG fake image bytes")
    (dist / "metadata.json").write_text(
        json.dumps(
            {
                "version": 0,
                "bundler": "metro",
                "fileMetadata": {
                    "android": {
                        "bundle": bundle_rel,
                        "assets": [{"path": asset_rel, "ext": "png"}],
                    }
                },
            }
        )
    )


def test_ci_signed_manifest_verifies_with_backend(tmp_path):
    priv, cert = ota_signing.generate_keypair("customer")
    (tmp_path / "cert.pem").write_bytes(cert)
    dist = tmp_path / "dist"
    dist.mkdir()
    _fake_export(dist)

    manifest, uploads = ci.build_manifest(
        dist=dist,
        platform="android",
        runtime="1.0.1",
        asset_base_url="https://github.com/o/r/releases/download/customer-v1.0.1",
    )
    body = ci.serialize_manifest(manifest)

    # CI signs with the private key.
    sig = ci.sign_string(body, priv)

    # 1) The backend/app verifier (what the installed app runs) accepts it.
    assert ota_signing.verify_string(body, sig, cert) is True
    # 2) The CI self-verify (fail-closed gate) accepts it against the cert.
    assert ci.verify_string(body, sig, cert) is True
    # 3) A backend-produced signature is also accepted by the CI verifier.
    sig_backend = ota_signing.sign_string(body, priv)
    assert ci.verify_string(body, sig_backend, cert) is True

    # Manifest shape + hashes are what the protocol expects.
    assert manifest["runtimeVersion"] == "1.0.1"
    assert manifest["launchAsset"]["hash"] == ota_signing.asset_hash(
        (dist / "_expo/static/js/android/index-abc123.hbc").read_bytes()
    )
    assert len(manifest["assets"]) == 1
    assert manifest["assets"][0]["hash"] == ota_signing.asset_hash(
        (dist / "assets/logo-def456.png").read_bytes()
    )
    assert len(uploads) == 2  # bundle + 1 asset


def test_ci_rejects_signature_from_wrong_key(tmp_path):
    priv_a, _ = ota_signing.generate_keypair("customer")
    _, cert_b = ota_signing.generate_keypair("partner")  # different keypair
    dist = tmp_path / "dist"
    dist.mkdir()
    _fake_export(dist)
    manifest, _ = ci.build_manifest(
        dist=dist,
        platform="android",
        runtime="1.0.1",
        asset_base_url="https://example/dl",
    )
    body = ci.serialize_manifest(manifest)
    sig = ci.sign_string(body, priv_a)
    # Signed by A's key, verified against B's cert → must be rejected
    # (this is the fail-closed gate that stops publishing a mismatched manifest).
    assert ci.verify_string(body, sig, cert_b) is False
    assert ota_signing.verify_string(body, sig, cert_b) is False
