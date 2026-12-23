# Site photos

This is about the site's own photos: the pictures we choose to show beside the pages. They live in Cloudflare R2 (file storage), in a **bucket** (a named container for files) that anyone with a photo's address can view. Photos that guests upload are a separate thing and must never go in this bucket.

## One-time setup

Do these parts in order. Never paste a key, a token or the account ID into a chat, an issue, a pull request or any file in the repo (the one exception is your own `.env` file, part 6).

We set this up in December 2026 by following these steps. Part 8 comes from Cloudflare's documentation and hasn't been needed yet. Cloudflare changes its dashboard now and then, so if a label differs, fix this page.

You need a domain that uses Cloudflare's DNS, in the same Cloudflare account as the bucket. A domain bought from Cloudflare already does. For a domain bought elsewhere, add it to the account and change its nameservers to Cloudflare's ([guide](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)). Pointing just the photo address at Cloudflare instead ([partial setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)) needs a paid Business or Enterprise plan.

### 1. Cloudflare account

1. Sign up or log in at [dash.cloudflare.com](https://dash.cloudflare.com), and verify your email address.
2. Turn on two-factor login: **My Profile** > **Authentication**. Save the backup codes somewhere safe ([Cloudflare's guide](https://developers.cloudflare.com/fundamentals/user-profiles/2fa/)).

### 2. Add R2

1. Go to **Storage & databases** > **R2** > **Overview**.
2. Complete the checkout to add R2 to the account ([guide](https://developers.cloudflare.com/r2/get-started/)). It may ask for a payment method.

We expect to pay nothing. Each month the free tier covers 10 GB of storage, 1 million changes (Cloudflare calls these Class A operations), 10 million reads (Class B) and unlimited downloads. It applies to Standard storage only ([pricing](https://developers.cloudflare.com/r2/pricing/)).

### 3. Create the bucket

On the R2 **Overview** page, select **Create bucket** and use:

- **Name:** something generic, such as `site-images`. Use lowercase letters, numbers and hyphens.
- **Location:** leave it automatic (it may show as **None**). Do **not** choose "Specify jurisdiction". A jurisdiction changes the address programs use to reach the bucket, which our setup doesn't allow for, and it can't be changed later.
- **Storage class:** Standard.

A new bucket is private ([guide](https://developers.cloudflare.com/r2/buckets/create-buckets/)). Part 4 makes it public.

### 4. Connect the photo address

Photos are served from our own domain, at `photos.<domain>`. In the examples below, put the real domain in place of `<domain>`.

1. Open the bucket, then **Settings**.
2. Under **Custom Domains**, select **Add** and enter `photos.<domain>`.
3. Set the minimum TLS version to **1.2**. Older versions are no longer considered secure.
4. Check that the DNS record it will add is only for `photos`, then select **Connect Domain**. Wait for the status to change from **Initializing** to **Active**, usually a few minutes.

From now on, anyone who has a file's address can view that file. They can't list, change or add files ([guide](https://developers.cloudflare.com/r2/buckets/public-buckets/)).

**Leave the Public Development URL off.** It is a second public address, ending in `r2.dev`, that Cloudflare limits and says not to use for a real site. We don't need it.

Then ask search engines to leave the photos out of their results:

1. Open the domain in Cloudflare, go to **Rules**, and create a **Response Header Transform Rule** ([guide](https://developers.cloudflare.com/rules/transform/response-header-modification/)).
2. Give it a name, choose a custom filter, and make it apply when **Hostname** **equals** `photos.<domain>`.
3. Choose **Set static**, with the name `X-Robots-Tag` and the value `noindex`, then **Deploy**.

This keeps photos out of search engines that respect the header. It is not a lock: anyone with an address can still open the photo. Don't block the address in `robots.txt`, because Google has to fetch a photo to see the header ([Google's guide](https://developers.google.com/search/docs/crawling-indexing/prevent-images-on-your-page)).

### 5. Create a token

A token is the key that lets a program add and remove photos.

1. On the R2 **Overview** page, find **Account Details** and select **Manage** next to **API Tokens**.
2. Select **Create Account API token** (not "User API token").
3. Set:
   - **Permissions:** Object Read & Write.
   - **Buckets:** only the bucket from part 3.
   - **Expiry:** 1 year. If there is no expiry choice, delete the token as soon as you have finished adding photos.
4. Create it, and save the **Access Key ID** and **Secret Access Key** in a password manager. The secret is shown only once. You don't need the "token value" ([guide](https://developers.cloudflare.com/r2/api/tokens/)).

Why these choices:

- An **account** token belongs to the account, so it keeps working if the person who made it changes or leaves. A user token depends on one person's access. Only the account owner (Super Administrator), or someone the owner has allowed to create tokens, can make an account token ([guide](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)).
- **Object Read & Write on one bucket** can't change bucket settings or reach any other bucket.
- **1 year**, because the token sits in a file on a laptop and is rarely used, so a forgotten copy should stop working by itself. When you have finished adding photos, delete it early.

### 6. Save the values on your computer

Open the `.env` file in the main copy of the project (not inside `.worktrees/`; those share the main file) and add these four lines with your own values:

```
R2_ACCOUNT_ID=<account id>
R2_ACCESS_KEY_ID=<access key id>
R2_SECRET_ACCESS_KEY=<secret access key>
R2_PUBLIC_BUCKET=<bucket name>
```

To find the account ID, press Cmd+K (Ctrl+K on Windows) in the dashboard, type `Copy account ID` and select the result ([guide](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)).

Git ignores `.env`, and Claude Code is blocked from reading it, so type the values in yourself. The import command reads them from there (see [Add photos](#add-photos)).

### 7. Check that it works

1. In a terminal, go to a folder outside the project (for example `cd ~/Desktop`) and paste this whole block. It makes `r2-test.png`, a plain purple square 200 pixels wide. If `python3` isn't available, use any small picture that isn't personal and name it `r2-test.png`.

```bash
python3 - <<'PY'
import struct, zlib

def chunk(kind, data):
    body = kind + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

header = struct.pack(">IIBBBBB", 200, 200, 8, 2, 0, 0, 0)
pixels = zlib.compress((b"\0" + b"\x80\x60\xa0" * 200) * 200)
with open("r2-test.png", "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", pixels) + chunk(b"IEND", b""))
PY
```

2. **Upload it before you open its address.** If you open an address too early, Cloudflare can remember the "not found" answer for a few minutes. Open the bucket in the dashboard, select **Upload** and choose the file ([guide](https://developers.cloudflare.com/r2/objects/upload-objects/)).
3. In a browser, open `https://photos.<domain>/r2-test.png`. You should see the square. If you get "not found", add `?v=2` to the end of the address, which skips the remembered answer.
4. Open `https://photos.<domain>/`. You should **not** see a list of files (an error page is fine).
5. In a terminal, run `curl -sI https://photos.<domain>/`. The answer should include `x-robots-tag: noindex`.
6. In the dashboard, select the file, then **Delete**, and confirm ([guide](https://developers.cloudflare.com/r2/objects/delete-objects/)). The picture may keep loading for a few hours, because Cloudflare and your browser keep copies. To remove it at once, [purge its address](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/) from Cloudflare's cache.
7. Delete `r2-test.png` from your computer.

**Use the dashboard's Upload button only for this test picture.** Original photos often carry the place they were taken, and the dashboard would publish that. The import command removes it first.

This checks the bucket and its web address, not the token. The token gets its first real test when photos are first imported with it.

### 8. If the token leaks

A leak means the key was pasted somewhere others can see, committed to the repo, or was on a lost laptop. Act in this order:

1. **Delete the token** on the same **API Tokens** page as part 5. This is what stops it working. Removing the text from where it leaked is not enough.
2. Create a new token as in part 5.
3. Replace the two key lines (`R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`) in `.env`.
4. Look through the bucket. Delete any file you didn't put there, or that has changed. Put real photos back only with the [import command](#add-photos), never through the dashboard's **Upload** button.
5. [Clear Cloudflare's cache](https://developers.cloudflare.com/cache/how-to/purge-cache/), or removed files may keep showing.

When a token simply expires, do steps 2 and 3.

### 9. Where these values go

The four `R2_*` values belong only in `.env` on your own computer. Never add them to Render: the live site doesn't use them, and leaving them out means the key can't leak from the server.

The site finds photos through a separate setting, `VITE_PHOTO_BASE_URL`, which holds the photo address (`https://photos.<domain>`, with no `/` at the end) or `none` for no photos. It isn't secret. The production site's value is in `render.production.yaml`, and the dev site uses `none`. To see the photos on your own computer, set it in `.env`. The site shows the photos listed in `frontend/src/content/collagePhotos.json`, so a change to that list appears after the next deploy.

## Add photos

One command prepares a folder of photos, uploads them and adds them to the photo list, `frontend/src/content/collagePhotos.json`. You need the [one-time setup](#one-time-setup) done first.

Pick photos you're happy for anyone to see. The command removes the hidden information in a file, such as where it was taken, but not what's in the picture: a house number, a street sign, a name badge.

1. **Start a branch.** The list is a file in the project, so a change to it goes through a pull request like any other. File an issue, then create its worktree (in Claude Code, ask for both). To do it by hand, run these in the main copy of the project, with the issue number in place of `<issue>`:

   ```bash
   git pull
   git worktree add .worktrees/<issue>-add-photos -b chore/<issue>-add-photos main
   ln -s "$PWD/.env" .worktrees/<issue>-add-photos/.env
   mise trust .worktrees/<issue>-add-photos
   ```

2. **Check your settings.** The four `R2_*` values from [part 6](#6-save-the-values-on-your-computer) must be in `.env`. If the token has expired, make a new one ([part 5](#5-create-a-token)).
3. **Put the photos in one folder outside the project**, such as `~/Desktop/site-photos`. JPEG, PNG, WebP and HEIC (iPhone) files work. Folders inside it are skipped, and so are hidden files.
4. **Do a dry run.** It shows what would be added, and uploads and writes nothing:

   ```bash
   cd .worktrees/<issue>-add-photos/backend
   uv run python -m wedding.import_photos ~/Desktop/site-photos --dry-run
   ```

5. **Import them.** Run the same command without `--dry-run`:

   ```bash
   uv run python -m wedding.import_photos ~/Desktop/site-photos
   ```

   Run it on your computer as shown, not inside Docker. It prints each file's **key** (its name in the bucket, such as `collage/<16 characters>.webp`) and the path of the list it changed. Check that path is in your worktree.

6. **Check the photos.** To see them on the site, run `VITE_PHOTO_BASE_URL=https://photos.<domain> pnpm dev` in `frontend/` (after `pnpm install`) and open the address it prints in a wide window. To check just one, open `https://photos.<domain>/` followed by a key the command printed. Never open a photo's address before the command has uploaded it (a dry run doesn't upload), or Cloudflare may remember "not found" for a few minutes.
7. **Open a pull request** with the change to the list, and merge it once the checks pass. No photo files go in the project.
8. **Deploy the site.** In the Render dashboard, open the production static site and click **Deploy**. Production never deploys by itself. (Setting up production and adding the real photos is issue #120.)

Good to know:

- If a file can't be read, the command says which one, imports the others and ends with an error. Fix or remove that file and run it again.
- If an upload fails, the list isn't changed. Run the command again to finish.
- Running it again on the same folder uploads nothing new.
- To change the order photos appear in, move lines in the list.
- After the project's image libraries are upgraded, the same photo can get a new key and be listed twice. Check the changes to the list before you merge.

## Remove a photo

The command only adds. Removing is done by hand.

1. In a new branch (step 1 above), delete the photo's key from `frontend/src/content/collagePhotos.json`, along with any comma left over. To find the key, run a dry run on the folder that holds the photo: it prints the key beside each file name.
2. Take the photo out of your source folder, or the next import adds it back.
3. Open a pull request, merge it, and [deploy the production site](#add-photos). If the format check fails, run `pnpm install` and then `pnpm format` in `frontend/`, and commit the result.
4. In the Cloudflare dashboard, open the bucket, select the file under `collage/`, then **Delete** ([guide](https://developers.cloudflare.com/r2/objects/delete-objects/)).
5. Clear Cloudflare's copy: open the domain, go to **Caching** > **Configuration** > **Custom Purge** > **URL**, and enter the photo's full address ([guide](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/)). If the photo still loads in a private browser window, purge it again through Cloudflare's API and include an `Origin` header with the site's address, as that guide describes.

Browsers that already loaded the photo may keep their own copy for up to a year, and anyone may have saved it.
