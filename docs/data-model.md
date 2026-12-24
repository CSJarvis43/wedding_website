# Core data model

The database schema behind address collection, the RSVP, and the photo gallery. The models and the first Alembic migration are written from this document. Decisions it builds on: D2 (SQLModel + Alembic), D3 (Postgres), D5 (R2), D8 (guest lookup), D10 (data model conventions), D23 (guest contact info), and D25 (Postable import).

## Overview

```mermaid
erDiagram
    household ||--o{ guest : "has"
    household ||--o{ photo : "uploaded"
    guest ||--o{ rsvp_response : "answers"
    event ||--o{ rsvp_response : "answered for"
    guest ||--o{ event_invitee : "invited as"
    event ||--o{ event_invitee : "invites"
    registry_item ||--o{ registry_claim : "claimed by"
    household |o--o{ registry_claim : "claims"
    admin_user ||--o{ admin_session : "logs in with"
    admin_user |o--o{ photo : "reviewed"
```

- **household** is the unit that's invited: one invitation, one RSVP, one mailing address, one personal link.
- **guest** is a person in a household. Name lookup matches against guests.
- **event** is a gathering on the weekend (welcome party, rehearsal, wedding, after party).
- **event_invitee** lists who's invited to an invited-only event, such as the rehearsal.
- **rsvp_response** holds one answer per guest per event.
- **photo** is a guest upload stored in R2.
- **admin_user** and **admin_session** are the two admin accounts and their logins (D2).
- **registry_item** is a gift the couple wants, and **registry_claim** is one household's (or an admin's) promise to give some units of it.
- **audit_log** records every change to the guest-data tables (D15). It's polymorphic, so it isn't in the diagram.

There are two settings. `RSVP_DEADLINE` sets when guests can no longer change their answers. `REGISTRY_REVEAL_AT` sets when admins start seeing who claimed each registry gift.

## Conventions

- **IDs** are auto-increment integers. Guests never reach a row by its ID, only through their link token or the household cookie, so a guessable ID exposes nothing.
- **Timestamps** are `timestamptz`, stored in UTC.
- **Enums** are `text` columns limited to the listed values by a named `CHECK` constraint, not Postgres enums (D13).
- **Soft delete:** `household`, `guest`, `event`, and `registry_item` have a nullable `deleted_at`. A row with `deleted_at` set is *removed*. See [Removing things](#removing-things).
- **Required** means `NOT NULL`. Fields not marked required are nullable.

## Tables

### household

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `display_name` | text | required | The greeting on the site and the envelope name line, e.g. "Jane Doe & John Smith". Set by the couple. |
| `link_token` | text | required, unique, `CHECK` 22+ URL-safe characters | The personal link and QR. See [Link token](#link-token). |
| `address_line1` | text | | **PII.** Empty until the household submits. The form requires it. A `CHECK` keeps the address all-or-nothing: either every address field except `address_line2` and `address_submitted_at` is set together, or none are. |
| `address_line2` | text | | **PII.** Optional, e.g. "Apt 4B". |
| `city` | text | | **PII.** |
| `state` | char(2) | `CHECK` in fixed list | **PII.** The 50 states, DC, US territories, and the military codes AA, AE, and AP. |
| `zip` | text | `CHECK` 5 digits or ZIP+4 | **PII.** |
| `address_submitted_at` | timestamptz | | Set on each submission, or when an admin enters (D27) or imports (D25) the address. |
| `plus_one_allowance` | int | required, default 0, `CHECK >= 0` | How many extra guests this household may add on the RSVP form. |
| `rsvp_first_submitted_at` | timestamptz | | When the RSVP form was first sent. |
| `rsvp_updated_at` | timestamptz | | The last change to any answer. |
| `created_at` | timestamptz | required, default `now()` | |
| `deleted_at` | timestamptz | | Soft delete. |

- Addresses are US only. They live on `household` rather than in a separate table because each household has exactly one, and nothing else has an address.
- A resubmission replaces the address and updates `address_submitted_at`. The guest address form never shows a stored address back.
- An admin can enter or replace an address from the household page (D27).
- The admin creates households and their guests in bulk with a guest list import (D18). It matches existing households and guests by cleaned name and only adds, never changes.
- The Postable import (D25) fills in an existing household's address and a guest's email and phone, and can replace the display name, only where the admin picks the new value.

### guest

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `household_id` | int | required, FK → `household.id`, indexed | |
| `first_name` | text | required | **PII.** Shown on the site. |
| `last_name` | text | required | **PII.** |
| `nickname` | text | | **PII.** One per guest, used only to search. Never shown to guests. Editable in the dashboard. |
| `email` | text | CHECK lowercase, 3 to 254 characters | **PII.** Optional. Not unique, since a couple often shares one. Admin only. Normalized by `wedding/contacts.py` (D23). |
| `phone` | text | CHECK E.164 (`^\+[1-9][0-9]{6,14}$`) | **PII.** Optional, like `+12025550100`. Admin only. Extensions aren't stored. |
| `added_by_household` | bool | required, default false | True for plus-ones added on the RSVP form. Not used for lookup. |
| `dietary_notes` | text | | **PII.** Optional, from the RSVP form. Admin only. |
| `maybe` | bool | required, default false | Private. Not invited yet, so hidden from guests (D31). |
| `created_at` | timestamptz | required, default `now()` | |
| `deleted_at` | timestamptz | | Soft delete. |

### event

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `name` | text | required | |
| `starts_at` | timestamptz | required | |
| `location` | text | | |
| `description` | text | | |
| `audience` | enum | required, default `'everyone'` | `'everyone'` or `'invited'`. Invited-only events use `event_invitee`. |
| `rsvp_enabled` | bool | required | Whether the event appears on the RSVP form. |
| `allows_maybe` | bool | required, default false | Whether "maybe" is an allowed answer. |
| `created_at` | timestamptz | required, default `now()` | |
| `deleted_at` | timestamptz | | Soft delete. |

The planned events, as an example of how the flags combine:

| Event | `audience` | `rsvp_enabled` | `allows_maybe` |
|---|---|---|---|
| Welcome party | everyone | yes | to decide |
| Rehearsal | invited | no | no |
| Wedding | everyone | yes | no |
| After party | everyone | yes | to decide |

A possible day-after event is just another row, added if it happens. `allows_maybe` can be changed at any time without touching the schema.

### event_invitee

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `event_id` | int | PK, FK → `event.id` | |
| `guest_id` | int | PK, FK → `guest.id` | |

- Rows exist only for events with `audience = 'invited'`.
- Invitations are per guest, not per household, so the wedding party can be invited without their whole households.

### rsvp_response

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `guest_id` | int | PK, FK → `guest.id` | |
| `event_id` | int | PK, FK → `event.id` | |
| `status` | enum | required | **PII.** `'yes'`, `'no'`, or `'maybe'`. |

Changing an answer overwrites it. The old and new answers are kept in [`audit_log`](#audit_log), and the household's `rsvp_first_submitted_at` and `rsvp_updated_at` show when it last changed.

### photo

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `household_id` | int | required, FK → `household.id`, indexed | The uploader. |
| `r2_key` | text | required, unique | **PII** (it points to the photo). Object key in the private R2 bucket. |
| `content_type` | text | required, `CHECK` starts with `image/` | |
| `size_bytes` | bigint | required, `CHECK > 0` | |
| `uploaded_at` | timestamptz | required, default `now()` | |
| `status` | enum | required, default `'pending'` | `'pending'`, `'approved'`, or `'rejected'`. |
| `reviewed_at` | timestamptz | | |
| `reviewed_by` | int | FK → `admin_user.id`, `ON DELETE SET NULL` | |

Size limits and storage rules for photos belong to the photo-uploads spec.

### registry_item

A gift the couple wants. Public content, not PII. Soft deleted with `deleted_at`.

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `name` | text | required, `CHECK length(trim(name)) between 1 and 200` | |
| `note` | text | `CHECK` at most 1000 characters | Shown under the name. |
| `price_cents` | int | `CHECK >= 0` | Display only, in US dollars. |
| `store_url` | text | required, `CHECK` starts with `http://` or `https://`, at most 2000 characters | |
| `image_url` | text | `CHECK` starts with `http://` or `https://`, at most 2000 characters | |
| `quantity_desired` | int | required, `CHECK >= 1` | |
| `position` | int | required, default `0` | Display order, ascending, then `id`. |
| `created_at` | timestamptz | required, default `now()` | |
| `deleted_at` | timestamptz | | Hidden from guests and the active admin list. |

Index: `(position, id) WHERE deleted_at IS NULL`, for the public list.

### registry_claim

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `item_id` | int | required, FK → `registry_item.id`, `ON DELETE CASCADE`, indexed | Items are soft deleted, so the cascade only runs on a permanent delete. |
| `household_id` | int | FK → `household.id`, `ON DELETE CASCADE`, indexed | **PII** (who is giving what). Null for an admin's "mark covered". |
| `quantity` | int | required, `CHECK >= 1` | |
| `created_at` | timestamptz | required, default `now()` | |

How many of an item are claimed is the sum of its claims, never stored. The app adds a claim only under a row lock on the item, so the sum never passes `quantity_desired` (D24).

### admin_user

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | int | PK | |
| `email` | text | required, unique, `CHECK email = lower(email)` | Stored lowercased; the database rejects anything else. |
| `password_hash` | text | required | |
| `created_at` | timestamptz | required, default `now()` | |

### admin_session

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | text | PK | SHA-256 of the cookie token, so a leaked database can't be replayed as a login. |
| `admin_user_id` | int | required, FK → `admin_user.id`, `ON DELETE CASCADE` | |
| `created_at` | timestamptz | required, default `now()` | |
| `expires_at` | timestamptz | required | |

### audit_log

One row per change to `household`, `guest`, `event`, `event_invitee`, `rsvp_response`, `photo`, `registry_item`, or `registry_claim` (D15). The admin tables aren't tracked. Admins read one household's rows through [the history view](#the-history-view), and the rest by querying the database.

| Field | Type | Constraints | Notes |
|---|---|---|---|
| `id` | bigint | PK | |
| `occurred_at` | timestamptz | required, default `now()` | The transaction's time. |
| `table_name` | text | required | The changed table. |
| `row_pk` | jsonb | required | The changed row's key: `{"id": 3}`, or `{"guest_id": 1, "event_id": 2}` for the two composite-key tables. |
| `action` | enum | required | `'insert'`, `'update'`, or `'delete'`. |
| `actor` | text | required | `'system'`, `'admin:<id>'`, or `'household:<id>'`. Never a name. |
| `household_id` | int | indexed, no FK | The household the change belongs to, so an erasure can purge it. Null for events. |
| `changes` | jsonb | required | **PII.** The full row for an insert or delete. `{field: [old, new]}` for the changed fields of an update. |

- SQLAlchemy session callbacks in `wedding.audit` write the rows, in the same transaction as the change. Any change made through ORM objects is recorded. An update that changes nothing writes no row. Soft delete and restore show up as updates to `deleted_at`.
- **Cascades are logged too.** Before a household, guest, event, or registry item is deleted, the callback reads the rows Postgres will remove with it (guests, answers, invites, photos, registry claims) and logs each as a delete, with its household.
- **Not recorded:** bulk `update()`/`delete()` statements, raw SQL, `psql` fixes, and data migrations. Code that changes guest data on purpose goes through ORM objects. Also not recorded: `photo.reviewed_by` being set to null when an admin user is deleted, since the admin tables aren't tracked.
- Old and new values are read from the database, so they're exactly what was stored. Timestamps in `changes` are UTC ISO strings.
- The backend names the actor on the session with `wedding.audit.set_audit_actor()`. Sessions are per request, so it never carries over. With none set, the row says `system` (the seed, scripts).
- There's no foreign key to the changed row or the household, so rows outlive what they describe until an erasure purges them. Nothing is purged automatically.

#### The history view

`GET /api/admin/households/{id}/history` (admins only, never cached) returns the rows with that `household_id`, newest first by `(occurred_at, id)`. It takes `table`, `action`, `actor`, `since` (included), `until` (excluded), `limit` (25, at most 100) and `before` (the id of the last row shown; an id that isn't a visible row is a 422). `wedding.audit_api` redacts on read, and the log itself is unchanged.

- **Gift claims** (`registry_claim` rows) are left out by the query until `REGISTRY_REVEAL_AT` (D24). `claims_hidden_until` says so, whether or not there are any.
- **Secrets:** `link_token` and `r2_key` are listed as changed, with no values.
- **Left out:** ids, `created_at`, and `photo.reviewed_by`, since the view never says which admin did something. `household_id` shows only when an update changes it.
- **Actors** are `admin`, `household` or `system`, without the id.
- Only tables and columns listed in `audit_api.FIELDS` are sent, so a new one has to be classified there (a test checks).
- Events and registry items have no `household_id`, so their own changes aren't here.

## How guests get in

There are two ways in, and both lead to the same place:

1. **The personal link or QR** carries the household's `link_token`. The couple copies it from the dashboard and sends it by hand, and can print the QR on invitations.
2. **Name lookup**, for guests who only have the paper invitation. It sets the same cookie as the link, so it grants the same access (see D24). It allows 10 attempts per 15 minutes per visitor IP, and every attempt counts.

Either way, the backend sets a cookie that holds the household's `link_token` (D22), and looks the household up by it on every request. No table is involved. The address form, the RSVP form, the gallery, and uploads all require that cookie. Resetting the token ends every old cookie at once.

### Link token

- 128 random bits from Python's `secrets.token_urlsafe(16)`, about 22 URL-safe characters. It's short enough for a text message and for a small QR code.
- Stored as is, not hashed. The dashboard needs to show **Copy link** and the QR at any time. Anyone who could read the token from the database could already read every address in it.
- It never expires, because guests use it again for photos after the wedding.
- The couple can reset it from the dashboard. The old token stops working at once. The dashboard warns that any printed QR for that household will stop working too.

### Name lookup

Matching happens in Python over the active guest list. A few hundred rows makes this instant. The schema needs no extra columns and Postgres needs no extensions.

1. **Clean up** both the typed names and the stored ones: casefold, strip accents (é → e), and drop punctuation and spaces. `O'Brien`, `obrien`, and `O Brien` all become `obrien`.
2. **Last name:** must equal the cleaned `last_name` of an active guest who isn't `added_by_household`, or one part of a hyphenated last name. "Smith" and "Smith-Jones" both find "Smith-Jones". The typed last name is never split on hyphens, so typing "Jones-Brown" does not find "Smith-Jones".
3. **First name:** for those guests, it must match the cleaned `first_name` or `nickname` in one of these ways:
   - exactly
   - as a prefix of at least 3 letters ("Rob" → Robert)
   - within a small edit distance: 1 for names up to 5 letters, 2 for longer ones ("Jonh" → John). The length is the stored name's, and the typed name needs at least 2 letters.

   A stored first name or nickname that is blank, missing or only punctuation is skipped.
4. **Result:**
   - One matching household: the household is recognized.
   - Several: the guest picks theirs from that list. The backend accepts only a household that was in the match.
   - None: the page asks the guest to contact the couple.

Both name fields are required, and lookups are rate-limited to 10 attempts per 15 minutes per visitor IP. Nothing is shown until both names match, so typing a surname alone never lists guests.

### Maybe guests

A maybe guest (D31) is hidden from guests: name lookup skips them, and nothing shows or counts them. A household with a maybe and no invited guest is hidden too, so its link and cookie are treated as unknown. `wedding/visibility.py` holds both rules, and every guest-facing query uses it.

## Rules the database enforces on answers

A trigger on `rsvp_response` checks every answer when it is written (inserted or changed), so no code path can bypass it:

- `rsvp_response.status = 'maybe'` is allowed only when the event has `allows_maybe` on.
- An answer can exist only for an event that has `rsvp_enabled` on and that the guest is invited to: `audience = 'everyone'`, or the guest is listed in `event_invitee`.

The trigger runs only when an answer is written. Turning `allows_maybe` or `rsvp_enabled` off later, or removing an invite, leaves answers already given alone. The API still needs to turn a violation into a friendly error.

## Rules the app enforces

The database can't express these, so the API enforces them. Each one needs a test in the API work.

- A household's active guests with `added_by_household = true` can't outnumber its `plus_one_allowance`. Each one needs a first and last name.
- Guests can change their answers until `RSVP_DEADLINE`. Admins can edit at any time.
- A new registry claim needs `claimed + quantity <= quantity_desired`, checked under a row lock on the item, and only on an active item (D24).
- A guest with an RSVP answer, or one the household added, can't be marked maybe (D31).
- A household sees an invited-only event if any of its members is invited, labeled with who ("Rehearsal: Jane").
- Imports never create or delete households or guests. The Postable import (D25) changes a household's address and display name and a guest's email and phone only when the admin picks the new value, and never changes a guest's name.
- The site shows guests only `first_name` and `last_name`, never `nickname`, `dietary_notes`, `email`, `phone`, or a stored address.

## Removing things

Among active rows, household names are unique, and so are guests' first and last names within a household, compared by cleaned name. A removed household keeps its registry claims. The guest import flags rows for removed households and guests instead of adding them again (D26).

`household`, `guest`, `event`, and `registry_item` are soft deleted by setting `deleted_at`, so nobody silently drops off the list.

- **A removed household** hides the household and all its guests. Its link and QR stop working, and it doesn't match in name lookup. Its photos stay in the gallery.
- **A removed guest** is hidden. A guest also counts as removed when their household is.
- **A removed registry item** is hidden from guests and the admin list. Its claims are kept.
- **A removed event** disappears from the site and the RSVP form. Its answers stay visible in the dashboard.
- Removed rows are left out of headcounts, exports, and the plus-one count. The dashboard has a **Removed** filter with **Restore**.
- RSVP answers have no `deleted_at` of their own. They follow their guest and event.

**Permanent delete** exists only for erasure requests, behind a confirmation. It cascades through foreign keys (`ON DELETE CASCADE`):

| Deleting… | Also deletes |
|---|---|
| a household | its guests, and with them their answers and invites. Its photos go too: the R2 objects are deleted first, then the rows. |
| a household's claims | deleted with the household. The item stays. |
| a guest | their `rsvp_response` and `event_invitee` rows |
| an event | its `rsvp_response` and `event_invitee` rows |
| a registry item | its claims |
| an admin user | their sessions. Photos they reviewed keep the review, with `reviewed_by` set to null. |

Erasing a household also deletes its `audit_log` rows: those with its `household_id`; every row naming one of its current guests, wherever it was logged, since they are the people being erased; and rows with no household naming any guest the log has recorded for it, including guests deleted earlier. A guest who moved out to another household earlier keeps their history there. This includes the rows the delete itself just logged. `wedding.audit.erase_household()` does both in one transaction. Deleting the photos from R2 comes first, in the caller.

## Personal data

Everything below is PII under `CLAUDE.md`. It never appears in logs, fixtures, seed data, or anything in the repo.

| Table | Fields |
|---|---|
| household | `display_name`, `address_line1`, `address_line2`, `city`, `state`, `zip` |
| guest | `first_name`, `last_name`, `nickname`, `email`, `phone`, `dietary_notes` |
| rsvp_response | `status` (it reveals who's coming) |
| registry_claim | the row itself: `household_id` with `item_id` and `quantity` |
| photo | `r2_key` and the photo it points to |
| admin_user | `email` |
| audit_log | `changes` (copies of any of the above) |

## Deferred

- **Photo size limits, file types, and storage rules:** the photo-uploads spec.
