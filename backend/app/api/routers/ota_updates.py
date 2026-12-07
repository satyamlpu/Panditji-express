"""Self-hosted Expo Updates Protocol endpoint.

Serves pre-signed manifests/directives that the embedded code-signing
certificate in each app verifies. The backend holds NO private key — it only
reads the exact signed bytes stored by CI and reassembles the protocol's
``multipart/mixed`` response.

Endpoint::

    GET /api/v1/updates/{app_type}/manifest

Request headers (set by expo-updates on the client):
  - ``expo-protocol-version``   must be absent or ``1``          → else 400
  - ``expo-platform``           ``android`` | ``ios``            → else 400
  - ``expo-runtime-version``    required                        → else 400
  - ``expo-channel-name``       ``preview`` | ``production``     (default ``production``)
  - ``expo-expect-signature``   present → we include ``expo-signature`` part headers
  - ``accept``                  must allow ``multipart/mixed``   → else 406
  - ``pje-install-id``          optional stable id → used only for rollout bucketing

Responses:
  - 200 ``multipart/mixed`` with a ``manifest`` or ``directive`` part
  - 204 when there is no applicable update (client keeps its current/embedded bundle)
  - 400 / 404 / 406 on protocol violations
"""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, Header, Path, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.services.ota_updates import (
    VALID_APP_TYPES,
    VALID_CHANNELS,
    VALID_PLATFORMS,
    SelectedUpdate,
    select_update,
)

router = APIRouter(prefix="/api/v1/updates", tags=["ota"])


def _accepts_multipart(accept: str | None) -> bool:
    if not accept:
        return True  # expo-updates may omit Accept; multipart is the default
    a = accept.lower()
    return (
        "multipart/mixed" in a
        or "multipart/*" in a
        or "*/*" in a
    )


def _build_multipart(selected: SelectedUpdate, *, want_signature: bool) -> tuple[bytes, str]:
    """Assemble the protocol multipart/mixed body. Returns (body, content_type)."""
    boundary = secrets.token_hex(16)
    sig_line = ""
    if want_signature and selected.signature:
        sig_line = (
            f'expo-signature: sig="{selected.signature}", '
            f'keyid="{selected.keyid}", alg="{selected.alg}"\r\n'
        )
    part = (
        f"--{boundary}\r\n"
        "Content-Type: application/json; charset=utf-8\r\n"
        f'Content-Disposition: form-data; name="{selected.part_name}"\r\n'
        f"{sig_line}"
        "\r\n"
        f"{selected.body}\r\n"
        f"--{boundary}--\r\n"
    )
    return part.encode("utf-8"), f"multipart/mixed; boundary={boundary}"


@router.get("/{app_type}/manifest")
async def get_manifest(
    app_type: str = Path(...),
    response: Response = None,  # type: ignore[assignment]
    expo_protocol_version: str | None = Header(default=None),
    expo_platform: str | None = Header(default=None),
    expo_runtime_version: str | None = Header(default=None),
    expo_channel_name: str | None = Header(default=None),
    expo_expect_signature: str | None = Header(default=None),
    accept: str | None = Header(default=None),
    pje_install_id: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> Response:
    if app_type not in VALID_APP_TYPES:
        return Response(status_code=404)

    # Protocol version: absent means "1"; anything other than "1" is unsupported.
    if expo_protocol_version is not None and expo_protocol_version != "1":
        return Response(status_code=400, content=b"unsupported expo-protocol-version")

    if expo_platform not in VALID_PLATFORMS:
        return Response(status_code=400, content=b"missing or invalid expo-platform")

    if not expo_runtime_version:
        return Response(status_code=400, content=b"missing expo-runtime-version")

    channel = expo_channel_name or "production"
    if channel not in VALID_CHANNELS:
        return Response(status_code=400, content=b"invalid expo-channel-name")

    if not _accepts_multipart(accept):
        return Response(status_code=406, content=b"must accept multipart/mixed")

    selected = await select_update(
        session,
        app_type=app_type,
        platform=expo_platform,
        runtime_version=expo_runtime_version,
        channel=channel,
        install_id=pje_install_id,
    )

    # Common protocol response headers.
    base_headers = {
        "expo-protocol-version": "1",
        "expo-sfv-version": "0",
        "cache-control": "private, max-age=0",
    }

    if selected is None:
        return Response(status_code=204, headers=base_headers)

    body, content_type = _build_multipart(
        selected, want_signature=expo_expect_signature is not None
    )
    headers = {**base_headers}
    return Response(content=body, media_type=content_type, headers=headers)
