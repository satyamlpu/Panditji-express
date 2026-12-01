"""Google Maps server-side client (env-gated geocoding + road routing).

Separate from the pure ``geo.py`` (haversine / PostGIS), which must stay
dependency-free and offline. Everything here is gated on
``settings.google_maps_server_key``: with no key the callers surface a clear
feature-disabled error. A straight-line (haversine) distance is NEVER returned
as a road distance — routing is only ever answered by the Directions/Distance
Matrix API, so the two are never conflated.
"""

from __future__ import annotations

import logging

import httpx

from app.core.config import settings

log = logging.getLogger("panditji.geo_maps")


def enabled() -> bool:
    return bool(settings.google_maps_server_key.strip())


async def _get(path: str, params: dict) -> dict:
    url = f"{settings.google_maps_base_url.rstrip('/')}/{path}"
    params = {**params, "key": settings.google_maps_server_key}
    try:
        async with httpx.AsyncClient(timeout=10.0) as http:
            resp = await http.get(url, params=params)
    except Exception as exc:
        log.error("Google Maps request error", exc_info=True)
        raise _Unavailable() from exc
    if resp.status_code >= 400:
        log.error("Google Maps request failed (HTTP %s)", resp.status_code)
        raise _Unavailable()
    data = resp.json()
    if not isinstance(data, dict):
        raise _Unavailable()
    return data


class _Unavailable(Exception):
    """Internal: the upstream Maps API could not be reached or errored."""


async def geocode(address: str) -> dict | None:
    """Forward-geocode a free-text address. Returns the top result or None."""
    data = await _get("geocode/json", {"address": address})
    status = data.get("status")
    results = data.get("results") or []
    if status != "OK" or not results:
        return None
    top = results[0]
    loc = (top.get("geometry") or {}).get("location") or {}
    if "lat" not in loc or "lng" not in loc:
        return None
    return {
        "lat": loc["lat"],
        "lng": loc["lng"],
        "formatted_address": top.get("formatted_address"),
        "place_id": top.get("place_id"),
    }


async def route(
    origin_lat: float, origin_lng: float, dest_lat: float, dest_lng: float
) -> dict | None:
    """Road distance + duration between two points via the Distance Matrix API.

    Returns ``{distance_m, duration_s, ...}`` from the ROAD network, or None if
    no route exists. Never a straight-line approximation.
    """
    data = await _get(
        "distancematrix/json",
        {
            "origins": f"{origin_lat},{origin_lng}",
            "destinations": f"{dest_lat},{dest_lng}",
            "mode": "driving",
        },
    )
    if data.get("status") != "OK":
        return None
    rows = data.get("rows") or []
    if not rows:
        return None
    elements = rows[0].get("elements") or []
    if not elements or elements[0].get("status") != "OK":
        return None
    el = elements[0]
    distance = el.get("distance") or {}
    duration = el.get("duration") or {}
    return {
        "distance_m": distance.get("value"),
        "distance_text": distance.get("text"),
        "duration_s": duration.get("value"),
        "duration_text": duration.get("text"),
        "source": "google_distance_matrix",
    }
