"""Geo utility routes (env-gated behind GOOGLE_MAPS_SERVER_KEY).

* ``GET /api/v1/mp/geo/geocode`` — forward-geocode a free-text address.
* ``GET /api/v1/mp/geo/route``   — road distance + duration between two points.

Both require an authenticated marketplace principal (customer or pandit) so the
server key is never exposed as an open proxy. With the key unset the endpoints
return a clear feature-disabled error. Routing is only ever answered from the
road-network API — a straight-line distance is never presented as a road route.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.core.errors import APIError, UnauthorizedError
from app.core.security import ACCESS, decode_token
from app.marketplace import geo_maps
from app.marketplace.constants import Principal
from app.marketplace.principals import _scheme

router = APIRouter(prefix="/api/v1/mp/geo", tags=["mp:geo"])


def require_principal(token: str | None = Depends(_scheme)) -> str:
    """Accept any valid customer/pandit access token (identity isn't used, only
    that the caller is an authenticated principal)."""
    if not token:
        raise UnauthorizedError()
    claims = decode_token(token, expected_type=ACCESS)
    if not claims or claims.get("kind") not in (Principal.CUSTOMER, Principal.PANDIT):
        raise UnauthorizedError("Invalid or expired token")
    return str(claims.get("kind"))


def _ensure_enabled() -> None:
    if not geo_maps.enabled():
        raise APIError(
            "Geo lookup is not configured.",
            code="provider_disabled",
            status_code=503,
        )


@router.get("/geocode")
async def geocode(
    q: str = Query(min_length=3, max_length=500),
    _principal: str = Depends(require_principal),
) -> dict:
    _ensure_enabled()
    result = await geo_maps.geocode(q)
    if result is None:
        return {"found": False, "result": None}
    return {"found": True, "result": result}


@router.get("/route")
async def route(
    origin_lat: float = Query(ge=-90, le=90),
    origin_lng: float = Query(ge=-180, le=180),
    dest_lat: float = Query(ge=-90, le=90),
    dest_lng: float = Query(ge=-180, le=180),
    _principal: str = Depends(require_principal),
) -> dict:
    _ensure_enabled()
    result = await geo_maps.route(origin_lat, origin_lng, dest_lat, dest_lng)
    if result is None:
        # No road route found. We deliberately do NOT fall back to a
        # straight-line distance — that would misrepresent travel distance.
        return {"found": False, "route": None}
    return {"found": True, "route": result}
