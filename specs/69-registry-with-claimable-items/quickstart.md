# Registry test plan

A manual end-to-end test of the registry (#77 to #83), written so that someone with no context can run it. All data is fake and lives in a throwaway database. It takes a terminal at the repo root and a Chrome window.

The site under test: guests browse gifts at `/registry` and claim them. The couple (the "admin") manages gifts at `/admin/registry` and sees how much of each is covered, but not by whom until the reveal date (`REGISTRY_REVEAL_AT`).

## Rules

- Run from the main checkout, at a commit that contains all of the above, with the working `.env` the person already has. **Never open, print or edit `.env`.** Never run `docker compose config`, `docker inspect`, `docker compose exec backend env` or `printenv`: each prints secrets.
- Every `docker compose` command uses `-p registry-test`, so the normal local database is untouched.
- Ports 3000, 8000, 5432 and 8765 must be free. If one isn't, ask before stopping anyone's stack.
- Run the sections in order. Each one starts from the state the last one left.
- Record each step as pass or fail, with what you saw. Don't fix anything.

## Setup

1. Make a scratch folder **outside the repo** and note its path (`$T` below; a shell variable may not last between commands, so write the path out).
2. In it, make two Compose override files. They differ only in the date.

   `before.yml`:
   ```yaml
   services:
     backend:
       environment:
         REGISTRY_REVEAL_AT: "2099-01-01T00:00:00+00:00"
   ```
   `after.yml`: the same with `"2000-01-01T00:00:00+00:00"`.
3. Start clean, with the reveal in the future. **Every `up` names one of the two files.**
   ```bash
   docker compose -p registry-test down -v
   docker compose -p registry-test -f docker-compose.yml -f $T/before.yml up --build -d
   ```
   Wait until both `http://localhost:8000/api/health` and `http://localhost:3000/api/health` answer `{"status":"ok"}` (the site takes a minute the first time).
4. Seed the fake data. If it refuses because of `APP_ENV`, stop and ask.
   ```bash
   docker compose -p registry-test exec -T backend python -m wedding.seed
   ```
5. Create a throwaway admin. The password is generated now and must never be written in the repo.
   ```bash
   PW=$(python3 -c 'import secrets; print(secrets.token_urlsafe(18))'); printf '%s\n%s\n' "$PW" "$PW" | docker compose -p registry-test exec -T backend python -m wedding.create_admin admin@example.com; echo "$PW"
   ```
   A warning that the password may be echoed is expected. If you aren't allowed to type passwords, ask the person to sign in. That happens only once.
6. Serve one test picture (200×100, so it isn't square), and leave it running:
   ```bash
   python3 -I - "$T" <<'EOF'
   import os, struct, sys, zlib
   def chunk(kind, data):
       return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
   rows = (b'\x00' + bytes((110, 91, 140)) * 200) * 100
   os.makedirs(sys.argv[1] + '/pictures', exist_ok=True)
   open(sys.argv[1] + '/pictures/gift.png', 'wb').write(
       b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 200, 100, 8, 2, 0, 0, 0))
       + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))
   EOF
   python3 -I -m http.server 8765 --bind 127.0.0.1 --directory $T/pictures   # run in the background
   ```
7. Save this as `$T/claim.sh`. It claims a gift as a seeded household, without a browser. `1` is "Jane Doe & John Doe", `2` is "Richard Roe". A success prints `201`.
   ```bash
   # usage: sh claim.sh <1|2> "<gift name>" <quantity>
   set -eu
   BASE=http://localhost:3000
   ID=$(curl -fsS "$BASE/api/registry/items?limit=50" | python3 -I -c 'import json, sys; print(next(i["id"] for i in json.load(sys.stdin)["items"] if i["name"] == sys.argv[1]))' "$2")
   curl -sS -w '\n%{http_code}\n' -H "Cookie: guest_link=seed-household-0000000$1" \
     -H 'Content-Type: application/json' -d "{\"item_id\": $ID, \"quantity\": $3}" \
     "$BASE/api/household/registry/claims"
   ```

## Reference

**Sign-in states.** *Signed out*, *household* (a guest's cookie), *admin*, and *admin and household* (both in one browser). One browser profile is enough: "Not you? Sign out" clears the household and "Log out" clears the admin.

**Admin sign-ins:** one in the whole plan, at the start of section 1.

**Household links** (seeded fake tokens): `http://localhost:3000/h/seed-household-00000001/registry` (Jane Doe & John Doe) and `http://localhost:3000/h/seed-household-00000002/registry` (Richard Roe). The link the dashboard copies ends in `/address`, not `/registry`.

**Seeded gifts,** in order (quantity wanted): Dutch oven (1), Dinner place settings (8), Stand mixer (1, broken picture), Bath towels (4), Chef's knife (1), Picnic blanket (1), Cheese board (1).

**Name lookup limit:** 10 lookups per 15 minutes per IP, kept in memory. Choosing a household counts. An empty field or a missing choice sends nothing and doesn't count. All browsers share one limit behind the dev proxy. `docker compose -p registry-test restart backend` resets it (and keeps the current reveal date).

**Focus.** After every step that names a focus target, check it: `document.activeElement.getAttribute('aria-label') || document.activeElement.labels?.[0]?.textContent || document.activeElement.textContent`.

**Fetching the list again** without leaving the page: run `window.dispatchEvent(new Event('visibilitychange'))` in the console.

**Automated checks** (optional, with the stack up): `uv run pytest && uv run ruff check . && uv run ruff format --check .` in `backend/`; `pnpm test && pnpm lint && pnpm typecheck && pnpm format:check` in `frontend/`.

---

## 1. Admin, before the reveal (`before.yml`)

Sign in at `http://localhost:3000/admin/login` as `admin@example.com`.

### 1.1 Import two extra households

1. Save as `$T/guests.csv`:
   ```
   Household,First name,Last name,Nickname,Plus-ones
   The Doe Test Household,Jane,Doe,,0
   The Smith-Jones Household,Robert,Smith-Jones,Bob,0
   ```
2. Households page → "Import guest list" → choose the file → "Preview". Expect 2 new households and 2 new guests.
3. Press "Add 2 households and 2 guests". Expect "Added 2 households and 2 guests."

If you can't choose a file, run this on the import page, then press "Preview":
```js
const f = new File(['Household,First name,Last name,Nickname,Plus-ones\nThe Doe Test Household,Jane,Doe,,0\nThe Smith-Jones Household,Robert,Smith-Jones,Bob,0\n'], 'guests.csv', { type: 'text/csv' })
const d = new DataTransfer(); d.items.add(f)
const i = document.querySelector('input[type=file]'); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true }))
```

### 1.2 Manage gifts (#77)

1. Press "Registry" in the nav. Expect the heading "Registry", a note with a lock icon "Who claimed what appears on December 31, 2098. Until then, you only see how many are covered.", and the 7 seeded gifts in order.
2. Every row shows "No picture" (Stand mixer's is broken). The first row's up arrow and the last row's down arrow are disabled and faded.
3. Under "Add an item": labels "Note (optional)", "Price in dollars (optional)", "Picture link (optional)", and under the picture link "Paste a picture's web address. Without one, guests see a placeholder." "How many" starts at 1.
4. Press "Add item" with the form empty. Expect "Enter a name." and "Enter a link starting with http:// or https://." under Store link. Nothing is added.
5. Enter price `abc`, picture link `ftp://x`, How many `0`, and submit. Expect "Enter a price in dollars, such as 350.00.", "Use a link starting with http:// or https://." (below the help text) and "Enter a whole number from 1 to 1000."
6. Add: name `Test gift 01`, note `A fake note`, price `12.50`, store link `https://store.example.com/test-01`, picture link `http://localhost:8765/gift.png`, How many `4`. Expect a new last row with the whole picture (not cropped) in a small square, "$12.50", "0 of 4 claimed", and an empty form with focus on Name.
7. Add 11 more from the console, then reload. Each prints `201`.
   ```js
   for (let n = 2; n <= 12; n++) {
     const r = await fetch('/api/admin/registry/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `Test gift ${String(n).padStart(2, '0')}`, store_url: `https://store.example.com/test-${n}`, desired: 3 }) })
     console.log(n, r.status)
   }
   ```
8. "Edit" Test gift 01. Expect a filled form in the row with focus on Name. Change the picture link to `http://localhost:8765/missing.png` and "Save": the row shows "No picture", focus on its "Edit". Edit it back to `gift.png`: the picture returns.
9. "Edit" Test gift 02, type in the note, press "Cancel": nothing changed, focus on its "Edit". "Edit" again and "Save" without changes: the form closes and no PATCH is sent (check the network).
10. "Remove" on Test gift 12. Expect "Remove Test gift 12?" in the row (no line about claims), "Confirm" and "Cancel", focus on "Cancel". Press "Cancel": focus on "Remove". "Remove" again, "Confirm": the row goes, focus on the "Items" heading. There are now 18 gifts.
11. Press the up arrow on Test gift 01, then its down arrow. It moves above Cheese board and back. Focus stays on the arrow pressed. Reload: the order held.
12. **The list changed elsewhere.** Add a gift behind the page's back:
    ```js
    await fetch('/api/admin/registry/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Elsewhere gift', store_url: 'https://store.example.com/elsewhere', desired: 1 }) }).then((r) => r.status)
    ```
    Then press the up arrow on Test gift 01. Expect "The order must list every item exactly once.", Test gift 01 where it was, "Elsewhere gift" now listed last, and focus on the arrow pressed. "Remove" Elsewhere gift and confirm: the message goes, and there are 18 gifts again. (If the page had already fetched the new gift, the move just works: move it back.)

### 1.3 Claims, and nothing gives away the names (#82)

1. Claim three gifts:
   ```bash
   sh $T/claim.sh 2 "Dinner place settings" 2
   sh $T/claim.sh 1 "Bath towels" 1
   sh $T/claim.sh 2 "Chef's knife" 1
   ```
2. Reload. Expect "2 of 8 claimed", "1 of 4 claimed", "1 of 1 claimed". Chef's knife has no "Mark covered". No household or guest name is anywhere, and there's no "From".
3. In the console:
   ```js
   const t = await (await fetch('/api/admin/registry/items')).text()
   ;['claimers', 'household_id', 'display_name', 'Richard Roe', 'Jane Doe', 'Doe Test'].filter((w) => t.includes(w))
   ```
   Expect `[]`. The responses to creating, editing and marking are checked in 1.4.
4. Get Richard Roe's claim ids and note the one for Dinner place settings (match `item_id` against `http://localhost:3000/api/registry/items?limit=50`):
   ```bash
   curl -s -H 'Cookie: guest_link=seed-household-00000002' http://localhost:3000/api/household/registry/claims
   ```
   In the admin tab: `await fetch('/api/admin/registry/marks/<id>', { method: 'DELETE' }).then(async (r) => [r.status, await r.text()])`. Expect `404` and `{"detail":"Mark not found"}`. The count stays 2.

### 1.4 Mark covered and remove a mark (#82)

First record what the server answers from here on. Run this on the registry page, and again after any reload before step 14:
```js
{
  window.__b ??= []
  const real = window.fetch.bind(window)
  window.fetch = async (...args) => {
    const r = await real(...args)
    if (String(args[0]).includes('/api/admin/registry')) window.__b.push(`${args[1]?.method ?? 'GET'} ${args[0]} ${await r.clone().text()}`)
    return r
  }
}
```
Then add a gift with the form: name `Temp gift`, store link `https://store.example.com/temp`.

1. "Mark covered" on Dinner place settings. Expect "How many?" with "6 still needed", "One fewer" disabled, focus on "Cancel". Press "Cancel": focus on "Mark covered".
2. Open it again, "One more" twice (3), "Mark covered". Expect "5 of 8 claimed", a line "3 marked by you" with "Remove mark", focus on "Mark covered".
3. Mark 1 more. Expect "6 of 8 claimed" and two lines, "3 marked by you (mark 1 of 2)" and "1 marked by you (mark 2 of 2)".
4. Open the step on Bath towels, then on Dutch oven. Only one question is open on the page at a time. Dutch oven asks "Mark Dutch oven as covered?" with no picker.
5. "Mark covered". Expect "1 of 1 claimed", no "Mark covered" button, focus on the new "Remove mark".
6. Press it. Expect "0 of 1 claimed", focus on "Mark covered: Dutch oven".
7. On Dinner place settings press the "Remove mark" of mark 1 (the 3). Expect "3 of 8 claimed", one line "1 marked by you", focus on its "Remove mark".
8. "Remove" on Dinner place settings. Expect "Remove Dinner place settings? Its claims are kept, but you won't see who they're from here." "Cancel".
9. Mark Cheese board covered, then press its "Remove": the question is only "Remove Cheese board?". "Cancel", then "Remove mark".
10. **Over-claimed.** Mark 2 of Bath towels ("3 of 4 claimed"). "Edit" it, set How many to `1`, "Save". Expect "3 of 1 claimed", "2 more claimed than you asked for", no "Mark covered". Set How many back to `4` and remove your mark: "1 of 4 claimed", no warning.
11. **The list changes under an open step.** Open "Mark covered" on Test gift 02, press "One more" once. Run `sh $T/claim.sh 1 "Test gift 02" 2`, then fetch the list again (see Reference). Expect the step still open, now "Mark Test gift 02 as covered?", focus on "Cancel".
12. Run `sh $T/claim.sh 1 "Test gift 02" 1` and fetch again. Expect "This gift is already covered." with only "Cancel", which has focus. Press it: focus on "Edit".
13. **Refused.** Open "Mark covered" on Test gift 03, press "One more" twice (3). Run `sh $T/claim.sh 1 "Test gift 03" 2`, then press "Mark covered" without fetching. Expect "Only 1 left", no picker, "Mark Test gift 03 as covered?", focus on "Mark covered". "Cancel". (If the list refetched by itself first, you see the question without "Only 1 left": repeat on Test gift 04 with 3 and 2, then undo that claim, so section 2 still holds. Its id is the last one listed:)
    ```bash
    curl -s -H 'Cookie: guest_link=seed-household-00000001' http://localhost:3000/api/household/registry/claims
    curl -s -w '%{http_code}\n' -X DELETE -H 'Cookie: guest_link=seed-household-00000001' http://localhost:3000/api/household/registry/claims/<id>
    ```
Before going on, check everything recorded:
```js
const words = ['claimers', 'household_id', 'display_name', 'Richard Roe', 'Jane Doe', 'Doe Test']
;[window.__b.filter((b) => words.some((w) => b.includes(w))).length,
  window.__b.some((b) => b.startsWith('POST /api/admin/registry/items ')),
  window.__b.some((b) => b.startsWith('PATCH ')),
  window.__b.some((b) => b.startsWith('POST ') && b.includes('/marks '))]
```
Expect `[0, true, true, true]`. Then "Remove" Temp gift and confirm: there are 18 gifts again.

14. **Server down.** Open "Mark covered" on Picnic blanket. Run `docker compose -p registry-test stop backend`, press "Mark covered", and wait up to 20 seconds. Expect "Couldn't mark it covered. Try again.", focus on "Mark covered". "Couldn't load the registry. Try again." appears above the list too, which is expected. Run `docker compose -p registry-test start backend`, wait for health, reload. "0 of 1 claimed".

### 1.5 Admin layout, household page and removal

1. "Log out" is at the top of each of: `/admin`, a household page, `/admin/import`, `/admin/import/postable`, `/admin/removed`, `/admin/registry`. It is not on `/admin/login` (check in section 3).
2. In the nav, the current section has a marigold underline and is bolder (`font-weight` 600): "Registry" on the registry, "Households" on all the others.
3. Run `docker compose -p registry-test stop backend` with `/admin/registry` already loaded and press "Log out". Expect "Couldn't log out. Try again." and you stay. `start backend` again and wait for health.
4. Open Richard Roe's household page. Under "Personal link": "Opening this link signs you in as this household." Under "History": "Gift claims are hidden until December 31, 2098.", no gift claim entries, and no "Gift claim" choice under "What".
5. Press "Remove household", then "Remove". Back on the list, Richard Roe is gone. On the registry the counts haven't changed.

## 2. Admin, after the reveal (`after.yml`)

```bash
docker compose -p registry-test -f docker-compose.yml -f $T/after.yml up -d
```
Wait for health, then reload `/admin/registry`. You're still signed in.

1. The lock note is gone.
2. These gifts have a "From" list, with each date being today's in `America/Denver`:
   | Gift | Lines |
   |---|---|
   | Dinner place settings | Richard Roe, Quantity 2 (your own mark is not listed) |
   | Bath towels | Jane Doe & John Doe, Quantity 1 |
   | Chef's knife | Richard Roe, Quantity 1 |
   | Test gift 02 | Jane Doe & John Doe, Quantity 2, then Quantity 1 |
   | Test gift 03 | Jane Doe & John Doe, Quantity 2 |

   Richard Roe is listed although that household is removed. Other gifts have no "From".
3. Jane Doe & John Doe's household page: "History" no longer says claims are hidden, lists gift claims, and offers "Gift claim" under "What".
4. **Claimers at 360px.** On that page "Edit household", rename it to `Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, save. On the registry, do the 360px check (section 6): the "From" lists fit and the long name wraps. Rename it back to `Jane Doe & John Doe`.
5. **Guests never see names, even now.** Open `/registry`: counts and "Purchased" tags, and no household name. These print `0`:
   ```bash
   curl -s 'http://localhost:3000/api/registry/items?limit=50' | grep -cE 'Richard Roe|Jane Doe|claimers|household'
   curl -s -H 'Cookie: guest_link=seed-household-00000001' http://localhost:3000/api/household/registry/claims | grep -cE 'Richard Roe|Jane Doe|display_name|claimers'
   ```
6. `/admin/removed` → "Restore Richard Roe". Expect "Restored Richard Roe.", with focus on that message.
7. Go back to the reveal in the future and reload. The note is back and no names show.
   ```bash
   docker compose -p registry-test -f docker-compose.yml -f $T/before.yml up -d
   ```
8. While still signed in, do the admin halves of sections 5 and 6.

## 3. Admin and household in one browser (#80, #81)

1. Still signed in as admin, open `http://localhost:3000/h/seed-household-00000002/registry`. Expect the header "Signed in as Richard Roe · Not you? Sign out", and the note "You're signed in to the admin dashboard, so claims are hidden here." No "Yours" tag and no "Undo" anywhere.
2. Press "I'll get this" on any gift. Expect "You're signed in to the admin dashboard. Use Mark covered there instead." and "Back to the registry".
3. In the console: `await fetch('/api/household/registry/claims', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item_id: 6, quantity: 1 }) }).then((r) => r.status)`. Expect `403`.
4. Open a second tab on `/admin/registry`. In it, run this, so that switching tabs doesn't refetch: `window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true)`. Then press "Mark covered" on Picnic blanket, which opens the step.
5. In the first tab, on `/admin`, press "Log out". Expect the login page, with no "Log out" on it.
6. In the second tab, press the step's "Mark covered". Expect the login page. Nothing is marked (4.1 shows Picnic blanket still unclaimed). Close that tab. If it was already on the login page, note it.

## 4. Signed out, then a household

Press "Not you? Sign out" in the guest header (`http://localhost:3000/registry`). Restart the backend to reset the lookup limit:
```bash
docker compose -p registry-test restart backend
```

### 4.1 Browsing, signed out (#78)

1. The header has no "Signed in as". The first 10 gifts are in the admin's order, ending at Test gift 03. Scrolling down loads the other 8, ending at Test gift 11.
2. "Show more" by itself: go to `/`, run `window.IntersectionObserver = undefined`, then open "Registry" from the nav (don't reload). Scrolling loads nothing; "Show more" loads the rest and then goes away.
3. Cards: Test gift 01 shows its picture whole, "$12.50", its note, "4 of 4 still needed". Stand mixer shows "No picture". Chef's knife and Test gift 02 have a "Purchased" tag and no claim button. Dinner place settings "5 of 8 still needed", Test gift 03 "1 of 3 still needed".
4. "View at store" opens a new tab.
5. No "Yours" and no "Undo" anywhere.
6. API: `curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/household/registry/claims` prints `401`.

### 4.2 One household's claims are private (#80)

1. `curl -s -H 'Cookie: guest_link=seed-household-00000001' http://localhost:3000/api/household/registry/claims` and note one claim `id`.
2. As the other household: `curl -s -w ' %{http_code}\n' -X DELETE -H 'Cookie: guest_link=seed-household-00000002' http://localhost:3000/api/household/registry/claims/<id>`. Expect `{"detail":"Claim not found"} 404`, the same as for id `999999`.

### 4.3 Name lookup (#79), signed out

Press "I'll get this" on Dutch oven. Expect "First, who are you?". Exactly 10 lookups follow. After a match the dialog says "Claiming as <household>"; press "Not you?" there to get the name fields back.

First press "Find me" with both fields empty: "Enter your first name." and "Enter your last name.", focus on First name. Then a last name only (`Roe`): "Enter your first name."

| # | First / Last | Expect |
|---|---|---|
| 1 | `Rik` / `Roe` | Claiming as Richard Roe |
| 2 | `Jonh` / `Doe` | Claiming as Jane Doe & John Doe |
| 3 | `Bob` / `Smith` | Claiming as The Smith-Jones Household |
| 4 | `Rob` / `Smith-Jones` | Claiming as The Smith-Jones Household |
| 5 | `Janye` / `Doe` | "Which household are you in?" with Jane Doe & John Doe and The Doe Test Household. "Continue" with none picked: "Choose your household". "That's not me": the names as typed |
| 6 | `Jane` / `Doe` | The same choice |
| 7 | pick The Doe Test Household, "Continue" | Claiming as The Doe Test Household. Then "Not you?" |
| 8 | `Nobody` / `Nowhere` | "We couldn't find you. Please contact the couple." |
| 9 | `Mary` / `Major` (removed household) | the same message |
| 10 | `Pat` / `Placeholder` (a plus-one the household added) | the same message |

No failed lookup shows any household name. Close the dialog.

### 4.4 Claim and undo (#81)

Run `docker compose -p registry-test restart backend` and wait for health.

1. Signed out, "I'll get this" on Test gift 01 → `Rik` / `Roe`. Expect "Claiming as Richard Roe", "4 still needed", "The couple will see it's covered, but not who it's from, until the wedding day."
2. "One more" (2), "Yes, I'll get this". Expect "Thank you!", "Go to store" (opens a new tab) and "Back to the registry". Press the latter: the card shows a "Yours (2)" tag, "2 of 4 still needed", "Get another" (focused) and "Undo".
3. "Get another", keep 1, "Yes, I'll get this". "Yours (3)", "1 of 4 still needed".
4. "Undo": "Undo Test gift 01?" with "This undoes your latest claim of 1. 2 stay yours." Press "Undo": "Yours (2)".
5. "Undo" again and confirm: no tag, "4 of 4 still needed", "I'll get this", no "Undo".
6. **Only N left.** "I'll get this", "One more" three times (4). Run `sh $T/claim.sh 1 "Test gift 01" 3`, then press "Yes, I'll get this". Expect "Only 1 left" and no picker. Press "Yes, I'll get this" again: "Thank you!". Back: "Yours (1)", no claim button.
7. **Gone.** "I'll get this" on Dutch oven. Run `sh $T/claim.sh 1 "Dutch oven" 1`, then "Yes, I'll get this". Expect "Someone else got there first. This gift is covered."
8. **Signed out elsewhere.** "I'll get this" on Cheese board. With the dialog open, run `await fetch('/api/household/signout', { method: 'POST' })` in the console. Press "Yes, I'll get this". Expect the name lookup. `Rik` / `Roe`: back to confirming Cheese board. "Cancel".
9. **The lookup works for the address page.** Open `http://localhost:3000/address`. Expect "Hi, Richard Roe. Where should we send your invitation?" Submit `123 Example St`, `Anytown`, `NY`, `12345`: "Thank you!"

### 4.5 Signed-in header (#83)

Run `docker compose -p registry-test restart backend` and wait for health.

1. On `/registry` the header says "Signed in as Richard Roe". Visit `/` and `/address`: it's there too.
2. "Not you? Sign out": the line goes, on `/registry` the "Yours" tags and "Undo" go.
3. Open `http://localhost:3000/h/seed-household-00000002/registry`: you land on `/registry`, signed in again with your tags.

Then do the guest half of sections 5 and 6, keeping lookups under 10.

## 5. Keyboard and focus

Do each flow with no mouse (Tab, Shift+Tab, Enter, Space, arrows, Escape). A focus ring is always visible, focus is never left on `body`, and every control is reachable. The admin half runs at the end of section 2, the guest half after 4.5.

**Guest** (signed out, then household): browse, "Show more", claim including the name lookup and household choice (arrow keys move between radios), undo, "Not you?". In a dialog, Tab stays inside, Escape closes, and focus returns to the button that opened it, or the card's other button, its heading, or the page title. Each new step focuses its title.

**Admin:** add, edit, save, cancel, reorder, remove, mark, remove mark, restore (remove Richard Roe and restore them), "Log out" reachable. Leave the gifts, marks and order as you found them, since section 4 expects them: remove any gift you add, and every mark you make. Check `document.activeElement` after each:

| After | Focus is on |
|---|---|
| Opening "Mark covered" | "Cancel" |
| "Cancel" | "Mark covered", or "Edit" if nothing is left |
| The step losing its picker or everything while focus was in it (1.4 steps 11 and 12) | "Cancel" |
| A mark saved | "Mark covered", or the new "Remove mark" if nothing is left |
| A mark that failed | the step's "Mark covered", or "Cancel" |
| "Remove mark" | another "Remove mark" on that gift, else "Mark covered" |
| Opening "Remove" | "Cancel" |
| "Cancel" on it / "Confirm" | "Remove" / the "Items" heading |
| Moving a gift | the same arrow, or the other one at an end |
| Edit saved or cancelled | that gift's "Edit" |
| Adding a gift | the empty Name field |

## 6. Phone width (360px)

A desktop window may not shrink that far. Open a page on the site and replace it with a 360px frame, changing `src` for each page:

```js
document.documentElement.innerHTML = '<body style="margin:0"><iframe src="/admin/registry" style="width:360px;height:780px;border:0"></iframe></body>'
```

After it loads, `const d = document.querySelector('iframe').contentDocument.documentElement; [d.scrollWidth, d.clientWidth]` must give two equal numbers (no sideways scroll).

- **Guest:** `/registry`, the claim dialog at each step, the lookup and the household choice, `/address`, the header with "Signed in as".
- **Admin:** `/admin/registry` (the list, an open mark step, an open remove question, the edit form), `/admin`, a household page, both imports, `/admin/removed`. Claimers were checked in 2.4.
- "Charlie & Catie" stays on one line in the admin header, with the links and "Log out" wrapping below it.
- Long names without spaces wrap. To check a gift, add one named `Bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`, look, and remove it.
- Buttons and links that stand alone are at least 44px tall and wide. Links inside a sentence needn't be.
- Known issue, not new: on a household page, a guest's "Edit" button is only about 24px wide. Record it as known.

## 7. Rate limit, then the audit log

1. Signed out, run `docker compose -p registry-test restart backend` and wait for health.
2. In the console, one invalid request, which must not count:
   `await fetch('/api/household/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ first_name: '', last_name: '' }) }).then((r) => r.status)` gives `422`.
3. In the claim dialog, look up `Nobody` / `Nowhere` 10 times: each says "We couldn't find you. Please contact the couple." The 11th says "Too many attempts. Please try again later."
4. `docker compose -p registry-test restart backend`.
5. The audit log, using the database container's own settings:
   ```bash
   echo "select table_name, action, actor, count(*) from audit_log where table_name in ('registry_item', 'registry_claim') group by 1, 2, 3 order by 1, 2, 3;" | docker compose -p registry-test exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
   ```
   Expect at least these (the keyboard pass can add more rows): `registry_item` inserts by `system` (7, the seed) and by `admin:1`, and updates by `admin:1` (edits, reorders, removals). Expect `registry_claim` inserts by `household:1`, `household:2` and `admin:1` (marks), and deletes by `household:2` (undo) and `admin:1` (removed marks). No actor is a name.

## Needs a person

An agent in Chrome can't check these. List them as not done:

- A screen reader (announcements of errors, step titles and status messages).
- A real phone and its on-screen keyboard.
- Safari, including that the cookies (marked Secure) work on `http://localhost`.
- A browser that blocks cookies (the "We couldn't sign you in on this browser" message).

## Clean up

```bash
docker compose -p registry-test down -v
```
Stop the picture server you started, delete the scratch folder, and tell the person the throwaway admin no longer exists.
