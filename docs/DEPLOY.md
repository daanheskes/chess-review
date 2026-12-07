# Deploying

The build output (`apps/web/dist`) is a static site. Nothing runs on a server.

## Optional local sync server

Docker Compose runs an optional sync API and PostgreSQL on this computer. When a chess.com or Lichess
username is loaded on the Games page, the app automatically pulls matching records and pushes local ones
in the background, retrying every 30 seconds while open. Only `chess-review.xyz` uses
`https://sync.chess-review.xyz`; other hosts use `http://127.0.0.1:8765`. If the server is
unavailable, local data and analysis still work.

The API is **unauthenticated**: anyone who can reach it can read and write records under any username.
Only reviews from the selected platform and player, and puzzles linked to those reviews, are shared.
Puzzles without a matching review, opening progress, settings, Lichess tokens and pending analyses stay
local. Puzzle progress uses the latest answer timestamp; concurrent offline answers can overwrite one
another and require accurate device clocks.
Reviews made with incompatible analysis rules are not imported, and their count is logged in the browser.
The server validates the review structure, identity, game and positions before accepting a review, and
requires a matching review before accepting a puzzle. It cannot prove that a client really ran the
engine. Existing database records are not retroactively validated or deleted.

The API binds to `127.0.0.1:8765`; PostgreSQL binds to `127.0.0.1:5432` for local database tools.
pgAdmin binds to `127.0.0.1:5050` for local database administration.
The default CORS allowlist accepts local development origins and `https://chess-review.xyz`.
`https://chess-review-cjo.pages.dev` is always rejected, even if included in a
`CHESSREVIEW_WEB_ORIGINS` override.

The public tunnel makes the API reachable by anyone, not just the two web origins: CORS is not
authentication. Validation cannot prevent valid-looking fabricated records or prevent someone from
filling the disk or overloading the server. There are no request or storage quotas. Do not publish it
unless these risks are accepted; use authentication and abuse protection for a protected deployment.

Install and start Docker Desktop (or Docker Engine with Compose). In PowerShell 7, from the repository
root, create a local password file once, then start the database:

```powershell
if (Test-Path .env.database) { throw 'Keep the existing .env.database; do not overwrite its password.' }
$dbBytes = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($dbBytes)
$pgadminBytes = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($pgadminBytes)
@(
  "CHESSREVIEW_DB_PASSWORD=$([Convert]::ToHexString($dbBytes))"
  "CHESSREVIEW_PGADMIN_PASSWORD=$([Convert]::ToHexString($pgadminBytes))"
) | Set-Content -Encoding ascii .env.database
docker compose --env-file .env.database up -d --build
docker compose --env-file .env.database ps
```

`.env.database` is ignored by Git; do not share or commit it. The named Docker volume retains the
database across container restarts. Stopping the computer stops the database; Docker starts it again
when Docker runs. To stop or start it manually:

```powershell
docker compose --env-file .env.database stop
docker compose --env-file .env.database up -d
```

For an existing `.env.database`, add a separate `CHESSREVIEW_PGADMIN_PASSWORD` entry before starting
the pgAdmin service. Open `http://127.0.0.1:5050` and sign in with
`admin@chess-review.xyz` and that password. This is only the local pgAdmin login name; no email is
sent. The `Chessreview (Docker)` server is pre-registered;
connect with the PostgreSQL password from `CHESSREVIEW_DB_PASSWORD` when prompted. pgAdmin is
available only from this computer, and its server configuration is retained in a separate Docker
volume.

To inspect the database in DBeaver, create a PostgreSQL connection to `127.0.0.1`, port `5432`,
database `chessreview`, user `chessreview`, and the `CHESSREVIEW_DB_PASSWORD` value from
`.env.database`. Open `public` > `Tables` > `shared_records` to view the synced records.
For an existing installation, run `docker compose --env-file .env.database up -d` to start pgAdmin.
If port 5432 is already in use, stop the conflicting local service or choose another host port.

The database and password remain on this computer; installing Docker on a Steam Deck does not transfer
them automatically. Do not expose PostgreSQL through a tunnel. A tunnel must forward HTTP to the sync
service, not the database. After updating the server code, rebuild and recreate the sync service with
`docker compose --env-file .env.database up -d --build sync`; publishing web changes requires a new
Pages deployment too. The web client requires the current server's `/v1/review-index` endpoint to sync.
Reviews appear in the game list after download. The sync API accepts both legacy version 1 and compact version 2 review records,
so deploy the updated API before publishing the web build that sends version 2.

## Cloudflare Pages (recommended)

Free, unlimited bandwidth, applies `_headers`, and no card is needed.

**From the command line**

    pnpm install --frozen-lockfile
    pnpm build
    pnpm dlx wrangler login          # once
    pnpm dlx wrangler pages deploy   # reads wrangler.jsonc

**From Git (Cloudflare dashboard)**: connect the repository, then set

- Build command: `pnpm install --frozen-lockfile && pnpm build`
- Build output directory: `apps/web/dist`
- Node version: 22 (`NODE_VERSION=22`); Pages detects pnpm from `pnpm-lock.yaml`. If the image's pnpm
  is older than the `packageManager` pin, set `PNPM_VERSION` to match it.

Pages serves `index.html` for unknown paths, which this single-page app relies on, and applies the
security and caching headers in `apps/web/public/_headers`.

Limits to know (check Cloudflare’s current documentation): 25 MiB per file (the largest asset is the 1.8 MB engine) and 20,000 files.

## Offering the accurate (full-strength) engine

The site ships Stockfish 19 _lite_. A deployment can also offer the full engine, which reproduces
native Stockfish exactly, as an opt-in download. Its `.wasm` is 99 MB, over the Pages limit of 25 MiB
per file, so host it elsewhere and point the build at it. Nothing is downloaded unless a user picks
"Accurate" in Settings and confirms.

1. **Get the file and its fingerprint.** After `pnpm install` it is in the `stockfish` package:

       F=node_modules/.pnpm/stockfish@19.0.0/node_modules/stockfish/bin/stockfish-19-single.wasm
       wc -c < "$F"            # bytes
       shasum -a 256 "$F"      # SHA-256

2. **Host it on Cloudflare R2** (or any HTTPS file host that sends CORS headers):

       pnpm dlx wrangler r2 bucket create chessreview-engine
       pnpm dlx wrangler r2 object put chessreview-engine/stockfish-19-single.wasm \
         --file "$F" --content-type application/wasm --remote

   Make the bucket readable: connect a custom domain (recommended, e.g. `engine.example.com`) or
   enable its `r2.dev` URL. Add a CORS policy that allows `GET` from the site's origin:

       [{ "AllowedOrigins": ["https://your-site.pages.dev"], "AllowedMethods": ["GET"] }]

   R2 does not charge for egress; storage of one 99 MB file is well inside the free tier.

3. **Configure the build** with the file's URL, size and SHA-256 (in the Pages project's environment
   variables, or a `.env` file in `apps/web` for a local build):

       VITE_FULL_ENGINE_URL=https://engine.example.com/stockfish-19-single.wasm
       VITE_FULL_ENGINE_BYTES=99102793
       VITE_FULL_ENGINE_SHA256=<the hash from step 1>

   The build adds exactly that origin, and `blob:` (the verified copy is handed to the engine workers
   as a blob URL), to `connect-src` in `dist/_headers`; nothing else in the policy changes. Without
   these variables the build offers no engine choice and the policy is untouched. The URL must be
   HTTPS.

4. **Check it:** open the site, choose Settings → Engine → Accurate, download, and review a game.
   The Report tab names the engine that made each review.

If the file is replaced, update the size and hash: a download that does not match is refused, and
browsers that already have the old copy keep using it until the hash changes.

## Any other static host

Upload `apps/web/dist`. The host must:

- serve `.wasm` as `application/wasm`;
- fall back to `index.html` for unknown paths (or the app can be served from a sub-path: build with
  `BASE_PATH=/repo-name/ pnpm build`);
- ideally apply the headers in `_headers`. Without them the app still works; you lose the CSP.
- serve `sw.js` (the offline service worker, written by the build) from the same directory as
  `index.html`, ideally with `Cache-Control: no-cache` as `_headers` sets it.

GitHub Pages cannot set custom headers, so it works but runs without the Content-Security-Policy.

## Before every release

    pnpm check          # case clashes, types, lint and formatting
    pnpm e2e            # builds, then drives active browser regression checks under the CSP

## Checking a deployment

Open the site, review a game (the paste box on the home page is enough), and confirm in the browser console
that there are no errors. Reviews are stored in the visitor's browser, so there is nothing to migrate.
