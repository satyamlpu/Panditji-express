import { api, ApiError } from "../lib/api";
import { ENDPOINTS } from "./endpoints";

/**
 * Geo lookups proxied through the backend (server holds the Google Maps key, so
 * the client never sees it). Both endpoints are env-gated server-side: with the
 * key unset they return a 503 `provider_disabled`, which we surface as `null`
 * rather than an error — callers then fall back to raw coordinates / a textual
 * estimate. A straight-line distance is NEVER presented as a road route.
 */

export interface GeocodeResult {
  lat: number;
  lng: number;
  formatted_address: string | null;
  place_id: string | null;
}

export interface RouteResult {
  distance_m: number | null;
  distance_text: string | null;
  duration_s: number | null;
  duration_text: string | null;
  source: string;
}

/** Return `null` on a disabled/unavailable provider so the UI degrades quietly. */
async function softCall<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    // 503 provider_disabled (no server key) or any transient failure → degrade.
    if (e instanceof ApiError) return null;
    return null;
  }
}

export const geoService = {
  /** Forward-geocode free text. `null` = no result or geo disabled. */
  async geocode(q: string): Promise<GeocodeResult | null> {
    if (q.trim().length < 3) return null;
    const res = await softCall(() =>
      api.get<{ found: boolean; result: GeocodeResult | null }>(ENDPOINTS.geo.geocode(q)),
    );
    return res?.found ? res.result : null;
  },

  /**
   * Reverse-geocode is not a dedicated backend route; we approximate a label for
   * a dropped pin by forward-geocoding the "lat,lng" string, which the Maps API
   * resolves to the nearest formatted address. `null` when unavailable.
   */
  async labelForCoord(lat: number, lng: number): Promise<string | null> {
    const r = await this.geocode(`${lat},${lng}`);
    return r?.formatted_address ?? null;
  },

  /** Road distance + duration (never straight-line). `null` = none / disabled. */
  async route(
    oLat: number,
    oLng: number,
    dLat: number,
    dLng: number,
  ): Promise<RouteResult | null> {
    const res = await softCall(() =>
      api.get<{ found: boolean; route: RouteResult | null }>(
        ENDPOINTS.geo.route(oLat, oLng, dLat, dLng),
      ),
    );
    return res?.found ? res.route : null;
  },
};
