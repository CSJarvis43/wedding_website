# Site photos

This is about the site's own photos: the pictures we choose to show beside the pages. They live in Cloudflare R2 (file storage), in a **bucket** (a named container for files) that anyone with a photo's address can view. Photos that guests upload are a separate thing and must never go in this bucket.

## One-time setup

Do these parts in order. Never paste a key, a token, the account ID or the bucket's web address into a chat, an issue, a pull request or any file in the repo (the one exception is your own `.env` file, part 6).

These steps follow Cloudflare's documentation as of December 2026. They have not yet been checked against the dashboard itself, so a label may differ. The least certain are the payment method request at checkout, the expiry choices for the token, and the buttons for deleting a token. If something differs, fix this page.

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

### 4. Turn on the preview address

1. Open the bucket, then **Settings**.
2. Under **Public Development URL**, select **Enable**, type `allow` and confirm.

The bucket now has a web address ending in `r2.dev`. Anyone who has it can view the files. It is only for trying things out on your own computer: Cloudflare limits how fast it works and says not to use it for a real site ([guide](https://developers.cloudflare.com/r2/buckets/public-buckets/)). The real site will use our own domain, which is not set up yet.

The site can't show these photos yet. Once it can, a setting called `VITE_PHOTO_BASE_URL` in your `.env` file is planned to hold this address (without a `/` at the end) for local previews.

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
R2_PUBLIC_BUCKET=site-images
```

To find the account ID, press Cmd+K (Ctrl+K on Windows) in the dashboard, type `Copy account ID` and select the result ([guide](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)). Use your bucket's real name on the last line.

Git ignores `.env`, and Claude Code is blocked from reading it, so type the values in yourself. The command that will use them to import photos is not built yet.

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

2. Open the bucket in the dashboard, select **Upload** and choose the file ([guide](https://developers.cloudflare.com/r2/objects/upload-objects/)).
3. In a browser, open your `r2.dev` address followed by `/r2-test.png`. You should see the square.
4. Open the `r2.dev` address followed by just `/`. You should **not** see a list of files (an error page is fine).
5. In the dashboard, select the file, then **Delete**, and confirm ([guide](https://developers.cloudflare.com/r2/objects/delete-objects/)). Reload the picture's address: it should be gone. If it still shows, your browser may have kept a copy, so try a private window.
6. Delete `r2-test.png` from your computer.

**Use the dashboard's Upload button only for this test picture.** Original photos often carry the place they were taken, and the dashboard would publish that. The import command will remove it first.

This checks the bucket and its web address, not the token. The token gets its first real test when photos are first imported with it.

### 8. If the token leaks

A leak means the key was pasted somewhere others can see, committed to the repo, or was on a lost laptop. Act in this order:

1. **Delete the token** on the same **API Tokens** page as part 5. This is what stops it working. Removing the text from where it leaked is not enough.
2. Create a new token as in part 5.
3. Replace the two key lines (`R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`) in `.env`.
4. Look through the bucket. Delete any file you didn't put there, or that has changed. Put real photos back only with the import command (not built yet), never through the dashboard's **Upload** button.
5. If the photos are by then on our own domain, also [clear Cloudflare's cache](https://developers.cloudflare.com/cache/how-to/purge-cache/), or removed files may keep showing.

When a token simply expires, do steps 2 and 3.

### 9. Before choosing where the domain's DNS lives

DNS is the service that says where a domain name points. The real photo address will be on our own domain, and for that the domain has to be added to this same Cloudflare account. In practice, **DNS should live on Cloudflare**. Keeping DNS somewhere else and pointing only the photo address at Cloudflare ([partial setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)) needs a paid Business or Enterprise plan.

The domain can be bought (registered) anywhere. Connecting it to the bucket is a later step that is not done yet.
