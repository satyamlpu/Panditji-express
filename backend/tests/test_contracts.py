"""API contract tests.

These lock the externally-visible response shapes that the live website and the
mobile apps consume. They are intentionally hard-coded (not derived from the
Pydantic models) so an accidental field rename/removal during an internal
refactor fails here instead of silently breaking a client.
"""

from __future__ import annotations

from httpx import AsyncClient

SERVICE_PUBLIC_LIST_ITEM = {
    "slug",
    "title",
    "title_hi",
    "summary",
    "price_rupees",
    "price_display",
    "duration_label",
    "category",
    "thumbnail",
    "is_featured",
}

SERVICE_DETAIL_PUBLIC = {
    "slug",
    "title",
    "title_hi",
    "summary",
    "description",
    "price_rupees",
    "price_display",
    "duration_label",
    "inclusions",
    "samagri",
    "is_featured",
    "category",
    "thumbnail",
    "faqs",
    "seo",
}

CATEGORY_PUBLIC = {"slug", "name", "description", "service_count", "thumbnail"}

SERVICE_OUT = {
    "id",
    "slug",
    "title",
    "title_hi",
    "summary",
    "description",
    "price_rupees",
    "price_display",
    "duration_label",
    "inclusions",
    "samagri",
    "category",
    "thumbnail",
    "thumbnail_media_id",
    "is_featured",
    "sort_order",
    "status",
    "published_at",
    "seo_title",
    "seo_description",
    "og_title",
    "og_description",
    "canonical_url",
    "created_at",
    "updated_at",
}

PAGE_KEYS = {"items", "total", "page", "page_size"}
ERROR_KEYS = {"code", "message", "details", "request_id"}


async def test_public_services_item_contract(client: AsyncClient) -> None:
    res = await client.get("/api/v1/public/services")
    assert res.status_code == 200
    items = res.json()
    assert isinstance(items, list) and items  # seeded published service
    assert set(items[0].keys()) == SERVICE_PUBLIC_LIST_ITEM


async def test_public_service_detail_contract(client: AsyncClient) -> None:
    res = await client.get("/api/v1/public/services/published-puja")
    assert res.status_code == 200
    body = res.json()
    assert set(body.keys()) == SERVICE_DETAIL_PUBLIC
    assert set(body["seo"].keys()) == {
        "title",
        "description",
        "og_title",
        "og_description",
        "canonical_path",
    }


async def test_public_categories_item_contract(
    client: AsyncClient, admin_token: str
) -> None:
    created = await client.post(
        "/api/v1/admin/categories",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"slug": "festivals", "name": "Festivals", "status": "published"},
    )
    assert created.status_code == 201, created.text
    res = await client.get("/api/v1/public/categories")
    assert res.status_code == 200
    items = res.json()
    assert items and set(items[0].keys()) == CATEGORY_PUBLIC


async def test_admin_services_page_and_item_contract(
    client: AsyncClient, admin_token: str
) -> None:
    headers = {"Authorization": f"Bearer {admin_token}"}
    res = await client.get("/api/v1/admin/services", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert set(body.keys()) == PAGE_KEYS
    assert body["items"]
    assert set(body["items"][0].keys()) == SERVICE_OUT


async def test_admin_service_detail_contract(
    client: AsyncClient, admin_token: str
) -> None:
    headers = {"Authorization": f"Bearer {admin_token}"}
    listing = (await client.get("/api/v1/admin/services", headers=headers)).json()
    service_id = listing["items"][0]["id"]
    res = await client.get(f"/api/v1/admin/services/{service_id}", headers=headers)
    assert res.status_code == 200
    assert set(res.json().keys()) == SERVICE_OUT


async def test_error_envelope_contract(client: AsyncClient) -> None:
    res = await client.get("/api/v1/public/services/missing")
    assert res.status_code == 404
    assert set(res.json()["error"].keys()) == ERROR_KEYS


async def test_health_contract(client: AsyncClient) -> None:
    res = await client.get("/health")
    assert res.status_code == 200
    assert set(res.json().keys()) == {"status", "env"}
