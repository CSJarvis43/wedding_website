# API contract: Registry with claimable items

All paths are under the D20 `/api` proxy. Errors use FastAPI's `{"detail": ...}`. Money is integer cents. Timestamps are ISO 8601 with offset.

`Item` (public shape):

```json
{
  "id": 3,
  "name": "Dutch oven",
  "note": "For Sunday soups",
  "price_cents": 35000,
  "store_url": "https://store.example.com/dutch-oven",
  "image_url": "https://img.example.com/dutch-oven.jpg",
  "desired": 1,
  "claimed": 0
}
```

Publicly, `claimed` is clamped to `desired`. The real total is only in `AdminItem`.

## Public

### `GET /api/registry/items?offset=0&limit=10`

No cookie is read. Active items in `(position, id)` order. `limit` is 1–50 (default 10) and `offset` ≥ 0, otherwise 422.

`200 {"items": [Item, ...], "next_offset": 10 | null}`

## Guest (household)

### `POST /api/household/lookup`

Body: `{"first_name": str, "last_name": str, "household_id": int | null}`. Both names are required, 1–100 chars after trimming (422 otherwise, and the 422 body never echoes the names). A name that cleans to nothing gets the same 404 as no match. The names are never logged.

| Case | Response |
|---|---|
| Rate limit hit (10 attempts / 15 min / IP) | `429` |
| No match, or `household_id` not among the matches | `404 {"detail": "We couldn't find you. Please contact the couple."}` |
| Exactly one match (and `household_id` null or equal to it) | `204`, sets `guest_link` (D22) |
| Several matches, `household_id` null | `200 {"choices": [{"id": 4, "display_name": "The Doe Family"}, ...]}`, no cookie |
| Several matches, `household_id` among them | `204`, sets `guest_link` (D22) |

### `GET /api/household/registry/claims`

Requires a household. `200 {"claims": [{"id": 12, "item_id": 3, "quantity": 2, "created_at": "..."}], "hidden_for_admin": false}`, only this household's claims. If the browser also has a valid admin session: `200 {"claims": [], "hidden_for_admin": true}` (research R14).

### `POST /api/household/registry/claims`

Requires a household. Body: `{"item_id": int, "quantity": int ≥ 1}`.

| Case | Response |
|---|---|
| No household cookie | `401` |
| Valid admin session in the same browser | `403 {"detail": "You're signed in to the admin dashboard. Use Mark covered there instead."}` |
| Item missing or removed | `404` |
| `quantity` > remaining | `409 {"detail": "Only N left"}` |
| OK | `201 {"claim": {...}, "item": Item}` |

### `DELETE /api/household/registry/claims/{claim_id}`

Takes `?household_id=`, the household the page shows (#113). 409 "You're now signed in as another household" if it isn't the cookie's.

Requires a household. `403` as above when an admin session is present. `204` if the claim is this household's. `404` otherwise (another household's, an admin mark, or missing). Not 403, so it doesn't confirm someone else's claim exists.

### `POST /api/household/signout`

No cookie required. Deletes `guest_link` (same path and attributes as when it was set). Always `204`.

## Admin (requires `require_admin`)

Every admin response that includes an item builds it with one serializer, so the reveal gate applies to list, create, patch and mark responses alike.

`AdminItem` = `Item` (with the real, unclamped `claimed`) plus `position`, `over_claimed: bool`, `admin_marks: [{"id", "quantity", "created_at"}]`, and **only when revealed** `claimers: [{"claim_id", "household_id", "display_name", "quantity", "created_at"}]`. When not revealed, `claimers` is absent (not an empty list). The list response also carries `"revealed": bool` and `"reveal_at": "..."`.

### `GET /api/admin/registry/items`

`200 {"revealed": bool, "reveal_at": str, "items": [AdminItem, ...]}`, active items in order. Not paginated.

### `POST /api/admin/registry/items`

Body: `{"name", "note"?, "price_cents"?, "store_url", "image_url"?, "desired"}`. `201 AdminItem` (appended at the end). `422` on validation (http/https URLs, lengths, `desired ≥ 1`, `price_cents ≥ 0`).

### `PATCH /api/admin/registry/items/{id}`

Any subset of the create fields. `200 AdminItem`, or `404`. Lowering `desired` below `claimed` is allowed (`over_claimed: true`).

### `DELETE /api/admin/registry/items/{id}`

Soft delete. `204`, or `404`.

### `PUT /api/admin/registry/order`

Body: `{"ids": [int, ...]}`, which must be exactly the active item ids (`422` otherwise). `204`.

### `POST /api/admin/registry/items/{id}/marks`

Body: `{"quantity": int ≥ 1}`. The same rules as a guest claim (`409` past remaining). `201 AdminItem`.

### `DELETE /api/admin/registry/marks/{claim_id}`

`204` if it's an admin mark (`household_id IS NULL`). `404` for a household's claim or a missing id.

## Cookies

No new cookies. Lookup sets the existing D22 `guest_link` cookie (the link token, HttpOnly, Secure, SameSite=Strict, Path=/api, 400 days), exactly as opening a personal link does.
