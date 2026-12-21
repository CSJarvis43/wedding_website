# Data model: Registry with claimable items

These are additions to `docs/data-model.md`, following its conventions (D10: integer ids, `timestamptz` in UTC, soft delete with `deleted_at`, named CHECKs per D13). Added in one Alembic migration, `0003_add_registry.py`.

## registry_item

A gift the couple wants. Public content, not PII.

| Column | Type | Rules | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `name` | text | required, `length(trim(name)) between 1 and 200` (`name_length`) | |
| `note` | text | optional, ≤ 1000 chars (`note_length`) | Shown under the name |
| `price_cents` | int | optional, `price_cents >= 0` (`price_nonneg`) | Display only, USD |
| `store_url` | text | required, `store_url ~ '^https?://'` (`store_url_http`), ≤ 2000 chars | "View at store" |
| `image_url` | text | optional, `image_url ~ '^https?://'` (`image_url_http`), ≤ 2000 chars | Placeholder tile when null or broken. #73 adds `image_key` later |
| `quantity_desired` | int | required, `quantity_desired >= 1` (`quantity_desired_positive`) | |
| `position` | int | required, default 0 | Display order, ascending, then `id` |
| `created_at` | timestamptz | `now()` | No `updated_at`: the audit log has every change, as for other tables |
| `deleted_at` | timestamptz | null | Soft delete: hidden from guests and the active admin list |

Index: `(position, id) WHERE deleted_at IS NULL` for the public list.

## registry_claim

One household's (or an admin's) promise to give some units of an item. **PII**: it reveals who is giving what.

| Column | Type | Rules | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `item_id` | int | FK → `registry_item.id`, `ON DELETE CASCADE`, required | Items are soft-deleted, so the cascade only runs if an item is ever hard-deleted |
| `household_id` | int | FK → `household.id`, `ON DELETE CASCADE`, **nullable** | NULL = an admin's "mark covered" |
| `quantity` | int | required, `quantity >= 1` (`quantity_positive`) | |
| `created_at` | timestamptz | `now()` | |

Index: `(item_id)`, and `(household_id)` for "my claims" and erasure.

**Derived, never stored:** `claimed(item) = SUM(quantity) over its claims` and `remaining = max(quantity_desired - claimed, 0)`. "Purchased" means `remaining = 0`. "Over-claimed" (admin only) means `claimed > quantity_desired`, which can only happen when an admin lowers `quantity_desired`.

**Rules the app enforces (not the database):**
- A new claim needs `claimed + quantity <= quantity_desired` under a row lock on the item (research R5).
- Claims are only made on active items (`deleted_at IS NULL`).
- A household deletes only its own claims. An admin deletes only claims with `household_id IS NULL`.
- Undo hard-deletes the row. The audit log keeps the history.

## Changes to existing models and settings

- **No change to `household`.** Lookup reuses the D22 cookie (research R1).
- **Settings:** `REGISTRY_REVEAL_AT: AwareDatetime` (required).
- **Audit (D15):** `TRACKED` gains `RegistryItem` and `RegistryClaim`. `CASCADES["household"]` gains `(registry_claim, household_id)`, and a new `CASCADES["registry_item"]` holds `(registry_claim, item_id)`.

## Personal data (adds to the table in docs/data-model.md)

| Table | Fields |
|---|---|
| registry_claim | the row itself: `household_id` with `item_id` and `quantity` |

Erasing a household deletes its claims by cascade (logged, then purged with its audit rows by `erase_household`).

## Guest sessions

Unchanged from D22: one cookie, `guest_link`, holding the household's `link_token`. It's set by opening a personal link (`POST /api/household/session`) or by a successful name lookup (`POST /api/household/lookup`). Both give the same access.
