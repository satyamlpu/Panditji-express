"""Shared read-only probe: is a download URL PUBLICLY reachable?

Used before a release listing goes live so the website / update policy never
advertise a dead or not-yet-public artifact (e.g. a GitHub Release still in
draft). The probe sends no credentials and never streams the artifact body,
honouring the no-credential-exposure and no-egress constraints.
"""

from __future__ import annotations


async def url_publicly_reachable(url: str | None, *, timeout: float) -> tuple[bool, str]:
    """Confirm ``url`` is anonymously downloadable. Returns ``(ok, detail)``.

    Uses a HEAD, falling back to a 1-byte ranged GET for object stores that
    reject HEAD, and follows redirects (GitHub release-download URLs 302 to a
    CDN/object store). A *draft* GitHub Release returns 404 for anonymous
    requests, so this catches the "activated in the CRM while the Release is
    still a draft" mistake. The body is never downloaded in full.
    """
    import httpx

    if not url:
        return False, "no download_url to verify"
    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=timeout) as client:
            resp = await client.head(url)
            if resp.status_code in (403, 405, 501):
                resp = await client.get(url, headers={"Range": "bytes=0-0"})
    except httpx.HTTPError as exc:
        return False, f"asset host unreachable ({exc.__class__.__name__})"
    if resp.status_code in (200, 206):
        return True, ""
    hint = " (is the GitHub Release still a draft?)" if resp.status_code == 404 else ""
    return False, f"download_url is not public: HTTP {resp.status_code}{hint}"
