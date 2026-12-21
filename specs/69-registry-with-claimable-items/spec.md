# Feature Specification: Registry with claimable items

**Feature Branch**: `feat/69-registry-with-claimable-items`

**Created**: 2026-12-21

**Status**: Draft

**Input**: GitHub issue #69, "Registry with claimable items". Public registry browsing, household-only claiming with quantities and undo, a Zola-style reveal date for admins, admin item management and "mark covered", and name lookup per `docs/data-model.md` and D8, which signs a guest in with the D22 `guest_link` cookie, exactly like their personal link.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The couple builds the registry (Priority: P1)

An admin signs in, opens the registry page in the dashboard, and adds gifts: a name, an optional note, an optional price, a store link, an optional picture link, and how many they want. They can edit, reorder and remove items.

**Why this priority**: Nothing else works without items, and it's the part the couple needs first to get the registry in front of guests.

**Independent Test**: Sign in as an admin, add three items, reorder them, edit one, remove one, and see the list reflect each change.

**Acceptance Scenarios**:

1. **Given** a signed-in admin, **When** they add an item with a name, store link and a desired quantity of 4, **Then** it appears in the admin list with "0 of 4 claimed".
2. **Given** an item with no picture link, **When** the item is shown anywhere, **Then** a plain placeholder tile stands in for the picture.
3. **Given** three items, **When** the admin moves the third to the top, **Then** both the admin list and the guest page show the new order.
4. **Given** an item, **When** the admin removes it, **Then** it disappears from the guest page and the admin's active list, and its existing claims are kept.
5. **Given** someone who isn't signed in as an admin, **When** they try to add, edit or remove an item, **Then** they are refused.

---

### User Story 2 - Anyone browses the registry (Priority: P1)

A visitor opens the registry page, with or without their personal link, and sees every active item in the couple's order: picture, name, note, price if set, how much is covered, and a link to the store. Items load a handful at a time as they scroll.

**Why this priority**: Guests will ask where the couple is registered before invitations go out. Browsing alone answers that.

**Independent Test**: With a few items added and no cookie, open the registry page, scroll, and see all items in order, with fully claimed ones marked "Purchased".

**Acceptance Scenarios**:

1. **Given** 25 active items, **When** a visitor opens the page, **Then** the first 10 appear, and more load as they scroll until all 25 are shown.
2. **Given** an item wanting 8 with 3 claimed, **When** it's shown, **Then** it reads "3 of 8 claimed".
3. **Given** an item that's fully claimed, **When** it's shown, **Then** it reads "Purchased" and can't be claimed.
4. **Given** an item whose picture link fails to load, **When** it's shown, **Then** a placeholder tile appears instead.
5. **Given** any visitor, **When** they view the page, **Then** they never see which household claimed anything.

---

### User Story 3 - A recognized guest claims a gift (Priority: P1)

A guest who arrived by their personal link taps "I'll get this" on an item, picks how many (when more than one is wanted), and confirms. The confirm step says the couple will see the item is covered but not who claimed it until the wedding day. The item updates and the store link opens.

**Why this priority**: Preventing duplicate gifts is the reason the registry is on the site at all.

**Independent Test**: Open a seeded household's personal link, claim 2 of an item wanting 4, and see "2 of 4 claimed" with the item marked as yours.

**Acceptance Scenarios**:

1. **Given** a recognized household and an item wanting 4 with none claimed, **When** they claim 2, **Then** it shows "2 of 4 claimed" and marks those 2 as theirs.
2. **Given** an item with 1 left, **When** a household tries to claim 2, **Then** the claim is refused and nothing changes.
3. **Given** an item with 1 left and two households claiming it at the same moment, **When** both confirm, **Then** exactly one succeeds and the other is told it's no longer available.
4. **Given** a visitor who isn't recognized, **When** they try to claim through the service directly, **Then** they are refused.
5. **Given** the confirm step, **When** it's shown, **Then** it includes the reveal notice.

---

### User Story 4 - A guest without their link is recognized by name (Priority: P1)

A guest who doesn't have their personal link taps "I'll get this". The page asks for their first and last name, right there. If one household matches, they're recognized and carry on with the claim. If several match, they pick theirs. If none match, they're asked to contact the couple.

**Why this priority**: The couple decided claiming must not depend on having the link. Guests lose links and switch phones.

**Independent Test**: Without a cookie, start a claim, type a seeded guest's nickname and last name with a small typo, be recognized, and finish the claim.

**Acceptance Scenarios**:

1. **Given** a guest "Robert Smith-Jones" who goes by "Bob", **When** someone types "Bob" + "Smith", **Then** that household is recognized.
2. **Given** "Jonh" + the right last name for a "John", **When** submitted, **Then** the household is recognized (small typo allowed).
3. **Given** two households each with a guest matching the typed names, **When** submitted, **Then** the guest picks from those two, and the service accepts only one of them.
4. **Given** a last name alone, or names that match nobody, **When** submitted, **Then** no guest or household names are revealed, and the guest is asked to contact the couple.
5. **Given** many failed lookups from one visitor, **When** they keep trying, **Then** they are slowed down (refused for a while).
6. **Given** a household recognized by name, **When** they use other guest features (the address form), **Then** they have the same access as a link holder.

---

### User Story 5 - A guest changes their mind (Priority: P2)

A recognized guest sees which items they claimed and can undo their own claim. They can't undo anyone else's.

**Why this priority**: Plans change. Without undo, mistaken claims hide items the couple still needs.

**Independent Test**: Claim an item, undo it, and see the quantity return. As a different household, try to undo the first household's claim and be refused.

**Acceptance Scenarios**:

1. **Given** a household that claimed 2 of 4, **When** it undoes the claim, **Then** the item shows "0 of 4 claimed".
2. **Given** a claim made by another household or by an admin, **When** a household tries to undo it, **Then** it's refused, and the guest isn't told whose it was.

---

### User Story 6 - The couple tracks coverage without spoiling the surprise (Priority: P2)

An admin sees each item's desired and claimed counts. Before the reveal date they see no households. On and after it, each item lists which households claimed how many, for thank-you notes. An admin can also mark an item (or some of it) as covered, for gifts arranged outside the site, and remove those admin marks.

**Why this priority**: The couple needs to know what's still needed, and decided gifts stay a surprise until the wedding.

**Independent Test**: With claims in place, view the admin registry before and after the reveal date (by moving the clock in tests) and compare what's shown. Mark an item covered and remove the mark.

**Acceptance Scenarios**:

1. **Given** claims exist and the reveal date is in the future, **When** an admin views the registry through any admin screen or service, **Then** they see counts only, never households.
2. **Given** the reveal date has passed, **When** an admin views an item, **Then** they see each claiming household's name and quantity.
3. **Given** an item wanting 4, **When** an admin marks 1 covered, **Then** guests see "1 of 4 claimed", and the admin can later remove that mark.
4. **Given** a household's claim, **When** an admin tries to remove it, **Then** it's refused (only admin marks can be removed by admins).

---

### User Story 7 - A guest can see who they're signed in as (Priority: P2)

On every guest page, a signed-in browser shows "Signed in as <household>" in the header, with a "Not you? Sign out" link. Signing out forgets the household on that browser. If the browser is also signed into the admin dashboard, the registry hides household claims and won't let it claim, so the couple can't spoil the surprise by testing a link.

**Why this priority**: It catches a borrowed phone or a tested link before it causes a wrong claim, and it keeps gifts a surprise for the couple.

**Independent Test**: Open a seeded household's link, see its name in the header, sign out, and see the header return to normal. Then sign into the admin dashboard, open a household link in the same browser, and see no "Yours" markers on the registry.

**Acceptance Scenarios**:

1. **Given** a browser signed in as a household, **When** any guest page loads, **Then** the header shows "Signed in as <display name>" and a sign-out link.
2. **Given** that browser, **When** the guest signs out, **Then** the household is forgotten, the header no longer shows it, and claiming asks who they are again.
3. **Given** a browser signed into the admin dashboard and also as a household, **When** it opens the registry, **Then** no household claims are shown, and trying to claim is refused with a pointer to Mark covered.

---

### Edge Cases

- An admin lowers an item's desired quantity below what's already claimed: the change is allowed, the item shows as fully claimed, and the admin view flags it as over-claimed. No claims are deleted.
- An item is removed after being claimed: claims are kept for history and the reveal, but the item no longer appears to guests.
- A removed (soft-deleted) household: its guests no longer match in name lookup and its link stops working, but its claims stay counted, since the gift may still arrive. They're deleted only when the household is permanently erased.
- A household claims the same item twice: the claims add up. Undo removes one claim at a time.
- Claiming continues after the reveal date: allowed. The admin view simply shows the claimer.
- The store link or picture link is malformed: the admin form refuses anything that isn't an `http(s)` URL.
- A guest recognized by lookup on a shared device: they stay recognized like a link holder (D22). The header shows who they're signed in as, with a sign-out link (User Story 7).

## Requirements *(mandatory)*

### Functional Requirements

**Items (admin)**

- **FR-001**: Admins MUST be able to create, edit, reorder and remove registry items. Each item has a name (required), a note, a display price, a store link (required, http/https), a picture link (http/https), and a desired quantity (a whole number, 1 or more).
- **FR-002**: Removing an item MUST hide it from guests while keeping it and its claims on record.
- **FR-003**: Only signed-in admins MAY change items or admin marks.

**Browsing (public)**

- **FR-004**: Anyone MUST be able to list active items without being recognized, in the couple's order, 10 at a time.
- **FR-005**: Each listed item MUST show its claimed and desired counts, and "Purchased" once fully claimed. Listings MUST NOT reveal any household.
- **FR-006**: Pictures MUST load only as they come into view, and a picture that fails MUST show a placeholder.

**Claiming (recognized households)**

- **FR-007**: A recognized household MUST be able to claim 1 up to the remaining quantity of an active item. A claim that would exceed the desired quantity MUST be refused, including when two claims race for the last units.
- **FR-008**: Unrecognized visitors MUST NOT be able to claim.
- **FR-009**: A recognized household MUST see which items it has claimed, and MUST be able to undo only its own claims.
- **FR-010**: The claim confirmation MUST tell the guest the couple will see the item is covered but not who claimed it until the reveal date.

**Name lookup**

- **FR-011**: The site MUST recognize a household from a typed first and last name using the matching rules in `docs/data-model.md` ("Name lookup"): cleaned names, last name equal to the guest's or to one part of a hyphenated last name, and first name or nickname matching exactly, by a prefix of 3+ letters, or within a small edit distance. Guests added by a household never match, and removed households never match.
- **FR-012**: With several matching households, the guest MUST choose one, and only a household from that match MUST be accepted.
- **FR-013**: Lookup MUST reveal nothing until both names match, MUST never log typed names, and MUST be rate-limited per visitor.
- **FR-014**: A successful lookup MUST sign the household in the same way a personal link does (D22), with the same access (registry claims, the address form, and later the RSVP).

**Reveal and admin view**

- **FR-015**: Before the configured reveal date, no admin screen or service MUST show which household made a claim. On and after it, admins MUST see claimers per item.
- **FR-016**: Admins MUST be able to mark some or all of an item covered, and remove only those admin marks.
- **FR-017**: The reveal date MUST be a required, timezone-aware setting that stops the app from starting when missing or invalid, with a placeholder in `.env.example`.

**Records**

- **FR-018**: Every change to items and claims MUST be recorded in the audit log with who made it and which household it belongs to (D15). Claims MUST be deleted with their household on permanent erasure, along with its audit rows.
- **FR-020**: Every guest page MUST show which household the browser is signed in as, with a way to sign out. Signing out MUST forget the household on that browser.
- **FR-021**: When a browser holds a valid admin session, household claim endpoints MUST hide that household's claims and refuse claiming and undoing.
- **FR-019**: `docs/decisions.md` MUST gain a registry decision (on-site registry, claims as records, reveal date, picture links for now, lookup signs in with link-level access, no RSVP shared word, the honor-system spoiler gap), and `docs/data-model.md` MUST describe the new records and list claims as personal data.

### Key Entities

- **Registry item**: a gift the couple wants. Name, note, display price, store link, picture link, desired quantity, display order, removed or not.
- **Registry claim**: one household's (or an admin's) promise to give some of an item. Which item, which household (none for an admin mark), how many, when. An item's claimed count is always the sum of its claims.
- **Household session**: the existing recognition of a household (D22). Name lookup creates the same session a personal link does.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: No item can ever end up with more units claimed than wanted through guest claims, including under simultaneous claims.
- **SC-002**: A guest with their link can go from opening the registry to a confirmed claim in under 1 minute. A guest without it, in under 2 minutes.
- **SC-003**: A guest typing their own name with a nickname, a hyphenated surname or a one-letter typo is recognized on the first try.
- **SC-004**: Before the reveal date, no admin screen shows who claimed what, and a browser signed into the admin dashboard shows no household's claims, even after opening a guest's link.
- **SC-005**: The first screen of the registry appears without waiting for every item's picture, however many items there are.
- **SC-006**: Every claim, undo and item change can be traced afterwards to who did it.

## Assumptions

- The couple has a few dozen items at most, so totals can be worked out each time a list is shown.
- Guests buy from the linked store themselves. The site records only the claim, not the purchase.
- The reveal date defaults to the wedding day. It's one site-wide date, not per guest.
- Prices are for display only, in US dollars.
- The guest access from #63 (`require_household`, the `guest_link` cookie, D22) is merged and reused.
- Rate-limit numbers for lookup are decided in planning, in the same in-memory style as D17 and D22.
- Picture uploads (#73) and funds (#72) are follow-ups and out of scope. So are emailing guests and outside registry syncing.
- Seed and test data use generic items ("Dutch oven") and fake guests (Jane Doe).
