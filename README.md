# CineRadar

**A Telegram movie bot and media search engine with web-series season/episode support, TMDB integration and an admin dashboard. It runs on Cloudflare Workers with Supabase.**

CineRadar (repository: `cineradar-media-engine`) is a TypeScript **Telegram Movie Bot**, sometimes called an **Auto Filter Bot**. It indexes movie and web-series files posted to a Telegram storage channel, matches them with TMDB metadata and lets users search the catalog and get files delivered in Telegram. Admins manage it from a web dashboard built with TanStack Start and React, with data in Supabase.

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [Movie Discovery](#movie-discovery)
- [Web-Series and Episode Management](#web-series-and-episode-management)
- [Multi-Bot and Broadcast](#multi-bot-and-broadcast)
- [Admin Dashboard](#admin-dashboard)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Supabase Database Setup](#supabase-database-setup)
- [Telegram Bot Configuration](#telegram-bot-configuration)
- [Scheduled Hooks](#scheduled-hooks)
- [Cloudflare Workers Deployment](#cloudflare-workers-deployment)
- [Testing and Build](#testing-and-build)
- [Screenshots](#screenshots)
- [Completed Features](#completed-features)
- [Planned Features](#planned-features)
- [Contributing](#contributing)
- [License](#license)
- [Author](#author)

---

## Overview

CineRadar is one Cloudflare Worker that serves three things:

1. **Telegram webhooks.** These run the bot logic, built on [grammY](https://grammy.dev).
2. **The admin dashboard** at `/admin`. Access requires Supabase email/password sign-in plus a check against an admin allowlist.
3. **Public pages and endpoints.** These include a movie library, a Telegram Mini App, a file download endpoint, secret-protected scheduled hooks and an MCP endpoint.

Files stay on Telegram. The Supabase database stores each file's Telegram `file_id`, its storage-channel message coordinates and its metadata (title, year, language, quality, TMDB data, season/episode tags). When a user picks a result, the bot sends the stored file.

---

## Key Features

| Area | What it does |
| --- | --- |
| **Telegram Media Search** | Users type a title (minimum 3 characters). The bot normalises the query, applies alias and fuzzy matching (Fuse.js) and shows results with Year / Language / Quality filter buttons. |
| **Automatic indexing** | When auto-index is on, every file posted to the storage channel is parsed (caption or filename), verified against TMDB and saved. An admin can also run `/scan` to sync older channel posts. |
| **TMDB Integration** | Covers title verification, posters, overview, genres, IMDb rating, TV season info, new and upcoming Indian releases, trailers and related titles. A bulk auto-match fills metadata for unverified files. |
| **Duplicate detection** | Auto-index skips files whose `file_id` or storage message is already indexed. Search results collapse duplicates by TMDB ID, then IMDb ID, then normalised title + year. The series audit flags duplicate episode files. |
| **Requests and auto-delivery** | When a title isn't found, users can request it. A newly uploaded file that matches a pending request is sent to the requester automatically. |
| **Force-join** | Users must join a Main or Backup group before using the bot. Extra promotion groups can be added from the dashboard, with joined / not-joined stats. |
| **Discussion group posts** | Admins post TMDB-based movie posts to a discussion group from the dashboard. Each post shows catalog availability, a trailer button, related movies and 🔥 / 👍 / 👎 reaction votes. |
| **Auto-delete** | Bot messages are queued in the database for automatic deletion, so the timer still works after a Worker restart. |
| **AI assistant (optional)** | `/ai` and natural-language title lookup use the Groq API when `GROQ_API_KEY` is set. |

---

## Movie Discovery

The **Movie Discovery Engine** covers these user-facing features, verified in `src/lib/telegram/bot.server.ts`, `search.server.ts`, `mood.ts` and `tmdb.server.ts`:

- **Text search** uses an indexed Supabase RPC (`search_movie_candidates`) plus a short in-memory cache. It never loads the whole table for one search. If the RPC is missing, it falls back to a full load.
- **Filters** let users narrow results by year, language and quality.
- **Mood search** works with words like `happy`, `sad`, `romantic`, `scary`, `funny`, `action`, `chill`, `mystery` or matching emoji.
- **`/random`** returns a random title from the catalog.
- **`/new` and `/upcoming`** list new and upcoming Indian releases from TMDB. Titles that aren't uploaded yet show a Request button.
- **`/myrequests`** lets users track their own requests.
- **Telegram Mini App (`/app`)** is a poster-first catalog inside Telegram. The file is delivered in the bot chat.
- **Public web library** is at `/movies`, with a page for each title at `/m/:id`. Files up to 20 MB can be downloaded directly from `/api/public/dl/:id`. Larger files go through the Telegram button.

### Telegram bot commands

**User commands:** `/start`, `/help`, `/new`, `/upcoming`, `/random`, `/myrequests`, `/app`, `/ai`

**Admin commands** (Telegram user IDs from `ADMIN_ID` / `ADMIN_IDS` or the dashboard):

| Group | Commands |
| --- | --- |
| Uploads | `/upload`, `/fastupload on\|off`, `/edit <id>`, `/link <movieId>` |
| Library | `/search`, `/seriesstatus <name>`, `/delete <id>`, `/scan [start end]`, `/autoindex on\|off` |
| Requests | `/pending`, `/reply <reqId> <msg>` |
| Users | `/stats`, `/ban <id>`, `/unban <id>`, `/dm <id> <msg>`, `/convo <id>`, `/endconvo`, `/export_users`, `/inviteall` |
| Broadcast | `/broadcast <msg>`, `/cancelbroadcast`, `/promote <msg>`, `/promotion` |
| Settings | `/settings`, `/autodelete on\|off [sec]`, `/setdiscussiongroup`, `/setmenu` |
| Storage | `/storage`, `/setstoragechannel <-100…>`, `/migrate_old_files`, `/migrate_status`, `/migrate_stop` |

Force-join groups and promotion groups are managed only from the dashboard (**Settings** and **Promotion** pages). They have no bot commands.

---

## Web-Series and Episode Management

**Web Series Search** shares one set of pure helpers (`smart-parse.server.ts`, `series-filters.ts`, `series-audit.ts`). Search, delivery and the admin pages therefore read season and episode tags the same way.

- **Tag parsing** understands `S01E01`, `S01 E01`, `S02EP01`, `S01E01-E08`, `Season 2 Episode 4`, `1x05`, `E05` and combined or complete season packs. Promotional caption text is stripped first.
- **Grouped views:** search results are grouped by series, then season, then episode, with a quality filter.
- **Delivery:** users can get a single episode, or a whole season in one tap.
- **Season requests:** a missing season can be requested. Pending series requests are answered when a matching file is indexed.
- **Missing episode detection:** `/seriesstatus` and the dashboard **Web Series** page compare indexed episodes with TMDB's released seasons. Each season is marked complete or partial and the missing episode numbers are listed.
- **Series audit** (dashboard) checks every stored `file_id` against Telegram. It marks files as verified, duplicate, invalid or unverified and normalises title/season/episode/quality tags, keeping a backup of each changed row with rollback. Batches resume where they stopped, so they stay inside Cloudflare subrequest limits.
- **Re-upload queue:** files the audit marks invalid become re-upload slots. A new upload that fits a slot is linked to it.

---

## Multi-Bot and Broadcast

These features are verified in `src/lib/telegram/broadcast*.ts`, `admin.bots.tsx`, `admin.broadcast.tsx` and the `20261211*` migrations.

- **Multiple bots:** bot tokens are added on the dashboard **Bots** page (`bot_tokens` table). Each bot gets its own webhook at `/api/public/telegram/webhook/<id>`. One bot is marked as the active main bot.
- **Per-bot subscribers:** the users of each bot are tracked in `bot_subscribers`.
- **Batched broadcasts:** a broadcast is stored as a job (`broadcast_jobs`, `broadcast_job_bots`). Every enabled bot sends the message to its own users in resumable batches. Batch size is set by `BROADCAST_BATCH_SIZE` (default 35). Telegram rate limits are respected, and progress for each bot is shown on the dashboard.
- **Invite campaigns:** `/inviteall` and a reminder hook nudge users who haven't joined the main group yet.
- **Daily digest:** a morning (IST) digest sends fresh TMDB titles. Each title goes out only once in total.

---

## Admin Dashboard

The dashboard lives at `/admin` and requires Supabase email/password authentication. Every server function checks the signed-in email against the `admin_allowlist` table.

> ⚠️ **First-admin bootstrap:** while `admin_allowlist` is empty, the **first account that signs in is added as admin automatically**. Sign in right after your first deployment.

| Page | Route | Purpose |
| --- | --- | --- |
| Dashboard | `/admin` | Overview, recent activity, catalog summary |
| Movies | `/admin/movies` | Search, edit and manage indexed files; TMDB auto-match |
| Web Series | `/admin/series` | Season/episode coverage, audit, re-upload queue |
| Users | `/admin/users` | Bot users, access status, group growth |
| Requests | `/admin/requests` | Review and fulfil user requests |
| Broadcast | `/admin/broadcast` | Multi-bot broadcast with live progress |
| Discussion | `/admin/discussion` | TMDB discussion-group posts with reactions |
| Promotion | `/admin/promotion` | Promotion force-join groups and join stats |
| Bots | `/admin/bots` | Add bots, set or remove webhooks, choose the main bot |
| Storage | `/admin/storage` | Storage channel access, auto-index, channel sync |
| Settings | `/admin/settings` | Admins, auto-delete, Main/Backup groups, website link |
| Admins | `/admin/admins` | Email allowlist for dashboard access |

---

## Architecture

```mermaid
flowchart LR
    U[Telegram users] -->|messages / buttons| TG[Telegram Bot API]
    SC[Storage channel] -->|channel_post| TG
    TG -->|webhook + secret token| W

    subgraph W[Cloudflare Worker - TanStack Start]
        WH["/api/public/telegram/webhook(/:botId)"] --> BOT[grammY bot logic]
        ADM["/admin dashboard (React)"] --> SF[Server functions + admin check]
        PUB["/movies, /m/:id, /app, /api/public/dl/:id"]
        HK["/api/public/hooks/* (HOOK_SECRET)"]
        MCP["/mcp"]
    end

    BOT --> DB[(Supabase Postgres)]
    SF --> DB
    PUB --> DB
    HK --> DB
    MCP --> DB
    ADM -->|email/password| AUTH[Supabase Auth]
    BOT --> TMDB[TMDB API]
    SF --> TMDB
    BOT -.optional.-> GROQ[Groq API]
    BOT -->|sendDocument / sendVideo| TG
    CRON[pg_cron or external scheduler] --> HK
```

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Language | TypeScript |
| Runtime and hosting | Cloudflare Workers (`nodejs_compat`), built with Nitro's `cloudflare-module` preset |
| Framework | TanStack Start, TanStack Router, React 19, Vite 7 |
| UI | Tailwind CSS 4, Radix UI / shadcn-style components, lucide-react, Recharts |
| Telegram | grammY |
| Database and auth | Supabase (Postgres, Auth, `pg_cron`, `pg_net`) via `@supabase/supabase-js` |
| Metadata | TMDB API |
| Search | Postgres indexes and RPC, Fuse.js fuzzy matching |
| AI (optional) | Groq (OpenAI-compatible API) |
| Validation | Zod |
| Testing and quality | Vitest, ESLint, Prettier |
| Tooling | Bun (lockfile in sync), `@lovable.dev/vite-tanstack-config` |

---

## Project Structure

```text
cineradar-media-engine/
├── src/
│   ├── components/
│   │   ├── admin/              # Series audit / re-upload panels
│   │   └── ui/                 # Shared UI primitives
│   ├── integrations/supabase/  # Browser + server Supabase clients, auth middleware, DB types
│   ├── lib/
│   │   ├── admin/              # Dashboard server functions and allowlist check
│   │   ├── mcp/                # MCP server and catalog tools
│   │   ├── telegram/           # Bot, search, TMDB, series, broadcast, force-join (+ *.test.ts)
│   │   ├── miniapp.functions.ts
│   │   └── public-movies.*.ts
│   ├── routes/
│   │   ├── _authenticated/     # /admin/* dashboard pages
│   │   ├── api/public/
│   │   │   ├── telegram/       # webhook, webhook/$botId, register
│   │   │   ├── hooks/          # scheduled jobs (HOOK_SECRET)
│   │   │   └── dl/             # direct download for small files
│   │   ├── app.tsx             # Telegram Mini App
│   │   ├── movies.tsx, m.$id.tsx
│   │   ├── auth.tsx, index.tsx, mcp.ts
│   ├── server.ts               # Worker entry
│   └── router.tsx, start.ts, routeTree.gen.ts
├── supabase/
│   ├── config.toml
│   └── migrations/             # SQL migrations
├── package.json
├── vite.config.ts
├── wrangler.jsonc
├── AGENTS.md
└── roadmap.md
```

---

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) (recommended, because `bun.lock` matches `package.json`) or Node.js with npm
- A Supabase project
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- A [TMDB API key](https://www.themoviedb.org/settings/api)
- A Cloudflare account (for deployment)

### Installation

```bash
git clone https://github.com/amrish369/cineradar-media-engine.git
cd cineradar-media-engine
bun install
```

> `package-lock.json` is currently out of sync with `package.json`, so `npm ci` fails. If you use npm, run `npm install` instead (it will update the lockfile).

### Run locally

```bash
bun run dev
```

The Telegram webhook needs a public HTTPS URL. For full bot testing, deploy the app, or expose your local server through a tunnel and register that URL (see [Telegram Bot Configuration](#telegram-bot-configuration)).

---

## Environment Variables

These names are taken from the source code. Never commit real values. `.env` and `.dev.vars` are already in `.gitignore`.

```env
# Telegram
BOT_TOKEN=<telegram-bot-token>
BOT_USERNAME=<bot_username_without_@>
ADMIN_IDS=<telegram_user_id>[,<telegram_user_id>]   # ADMIN_ID is also accepted
CHANNEL=@<main_group_username>
BACKUP_CHANNEL=@<backup_group_username>

# Metadata / AI
TMDB_API_KEY=<tmdb-api-key>
GROQ_API_KEY=<groq-api-key>            # optional

# Supabase (server)
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>
SUPABASE_SERVICE_ROLE_KEY=<supabase-service-role-key>

# Supabase (browser, public values only)
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>

# App
HOOK_SECRET=<long-random-string>
DB_STORAGE_LIMIT_MB=500        # optional: database plan limit shown on the dashboard (Supabase Free = 500)
PUBLIC_APP_URL=https://<your-worker-domain>   # HTTPS origin only, no path
BROADCAST_BATCH_SIZE=35                       # optional, 1–900
```

| Variable | Required | Used for |
| --- | --- | --- |
| `BOT_TOKEN` | Yes | Main bot token. Also used to derive the webhook secret. |
| `TMDB_API_KEY` | Yes | All TMDB lookups |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side database access (bypasses RLS). Keep it secret. |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Auth middleware and MCP tools |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Recommended | Browser client. `vite.config.ts` has a public fallback; set your own values. |
| `HOOK_SECRET` | Yes | Protects `/api/public/hooks/*` and `/api/public/telegram/register` |
| `ADMIN_IDS` / `ADMIN_ID` | Recommended | Telegram admin IDs (more can be added from the dashboard) |
| `CHANNEL`, `BACKUP_CHANNEL`, `BOT_USERNAME` | Recommended | Force-join groups and bot links. The code has defaults for the original deployment, so override them. |
| `PUBLIC_APP_URL` | For webhook setup | Base URL used when registering bot webhooks from the dashboard |
| `GROQ_API_KEY` | Optional | `/ai` and AI-assisted title resolution |
| `BROADCAST_BATCH_SIZE` | Optional | Messages per broadcast batch |

On Cloudflare, set secrets with `npx wrangler secret put <NAME>` (see [deployment](#cloudflare-workers-deployment)).

---

## Supabase Database Setup

All schema changes are in `supabase/migrations/`. Apply them in order with the [Supabase CLI](https://supabase.com/docs/guides/cli):

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Main tables:

| Table | Purpose |
| --- | --- |
| `movies` | Indexed files: title, year, language, quality, `file_id`, storage message, TMDB fields, aliases, `search_text`, series tags, `audit_status` |
| `requests` | User requests (movie and series) |
| `tg_users`, `banned`, `chat_logs`, `convos` | Bot users, bans, logs, admin conversations |
| `bot_settings` | Key/value settings managed from the dashboard |
| `bot_tokens`, `bot_subscribers` | Multiple bots and each bot's users |
| `broadcast_jobs`, `broadcast_job_bots`, `broadcast_logs` | Batched multi-bot broadcasts |
| `admin_allowlist`, `activity_logs` | Dashboard access and audit log |
| `group_membership`, `pending_join_actions` | Force-join and group growth tracking |
| `delete_queue` | Scheduled auto-deletion of bot messages |
| `payload_store` | Short-lived callback payloads, votes, promo-join state |
| `daily_sent_movies` | Daily digest history |
| `series_audit_runs`, `series_audit`, `series_reupload`, `movie_backups` | Web-series audit, re-upload queue and rollback backups |
| `pending_uploads` | Admin upload wizard state |

Row Level Security is enabled with service-role-only policies. The Worker reads and writes the database with the service-role key on the server only.

> **Notes before running migrations on a new project**
> - `search_movie_candidates` (the indexed search RPC called from `db.server.ts`) is in `20261218040000_search_movie_candidates.sql`. Run it, or search falls back to loading the whole table on every query.
> - `20261218050000_auto_cleanup.sql` adds a daily `cleanup-extra-data-daily` job (finished broadcasts, expired delete-queue rows, old audit runs, restored backups, abandoned upload/join states) and the dashboard **Clean up now** button.
> - The `run-delete-queue` `pg_cron` job in `20260606012512_*.sql` posts to a hard-coded app URL without the `HOOK_SECRET` header. Update that schedule for your own deployment.

---

## Telegram Bot Configuration

1. Create a bot with [@BotFather](https://t.me/BotFather) and set `BOT_TOKEN` and `BOT_USERNAME`.
2. Create a private **storage channel**. Add the bot as admin with permission to post and delete messages, then set its ID (`-100…`) with `/setstoragechannel` or on **Admin → Settings / Storage**.
3. Add the bot to your **Main** and **Backup** groups as admin, so it can check membership for force-join.
4. Register the webhook in one of these ways:
   - **Main bot (env token):**
     ```bash
     curl -H "X-Hook-Secret: <HOOK_SECRET>" \
       "https://<your-domain>/api/public/telegram/register"
     ```
     This sets the webhook to `/api/public/telegram/webhook` with a secret token derived from the bot token.
   - **Dashboard bots:** add the token on **Admin → Bots** and click **Set webhook**. The bot is registered at `/api/public/telegram/webhook/<id>` using `PUBLIC_APP_URL`.
5. Optional: run `/setmenu` to turn the bot's menu button into the Mini App (this needs a website link in **Settings**). Run `/autoindex on` to index new storage-channel posts automatically.

---

## Scheduled Hooks

Every hook accepts `GET` or `POST`. Each one needs `HOOK_SECRET`, sent as an `X-Hook-Secret` header, a Bearer token or a `?secret=` query param.

| Endpoint | Purpose |
| --- | --- |
| `/api/public/hooks/run-delete-queue` | Delete expired bot messages |
| `/api/public/hooks/run-broadcast` | Process the next broadcast batch |
| `/api/public/hooks/daily-digest` | Morning digest |
| `/api/public/hooks/group-invite-reminders` | Group invite reminders |
| `/api/public/hooks/tmdb-backfill` | Fill missing TMDB metadata |
| `/api/public/hooks/cleanup-payloads` | Remove expired `payload_store` rows |

Call them from `pg_cron` + `pg_net`, Cloudflare Cron Triggers or any external scheduler. Apart from the delete-queue job noted above, the migrations don't schedule these hooks.

Broadcasts also move forward on every bot update (a small batch after each webhook reply) and while the dashboard Broadcast page is open. To keep them sending when the bot is quiet, run migration `20261218030000_db_usage_broadcast_cron.sql`, then once:

```sql
SELECT public.schedule_broadcast_hook('https://<your-app-domain>', '<HOOK_SECRET>');
```

That calls `run-broadcast` every 20 seconds. The same migration adds `db_usage()`, which the dashboard uses for its Database storage card.

---

## Cloudflare Workers Deployment

The build uses Nitro's `cloudflare-module` preset and writes a Worker bundle plus a generated Wrangler config to `dist/`:

```bash
bun run build
# Output: dist/server/index.mjs, dist/server/wrangler.json, dist/client/ (static assets)
```

Deploy with Wrangler (it isn't a project dependency, so `npx` downloads it):

```bash
npx wrangler login
npx wrangler deploy --config dist/server/wrangler.json
```

Set secrets once for each Worker (the name comes from `wrangler.jsonc`: `cineradarbot`):

```bash
npx wrangler secret put BOT_TOKEN --config dist/server/wrangler.json
npx wrangler secret put TMDB_API_KEY --config dist/server/wrangler.json
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config dist/server/wrangler.json
npx wrangler secret put HOOK_SECRET --config dist/server/wrangler.json
# …repeat for the other variables listed above
```

`VITE_*` values are compiled into the browser bundle at build time, so set them in your shell or `.env` before running `bun run build`.

---

## Testing and Build

| Task | Command |
| --- | --- |
| Install | `bun install` |
| Dev server | `bun run dev` |
| Unit tests (Vitest) | `bunx vitest run` (no `test` script in `package.json`) |
| Production build | `bun run build` |
| Development-mode build | `bun run build:dev` |
| Preview build | `bun run preview` |
| Lint | `bun run lint` |
| Format | `bun run format` |
| Type-check | `bunx tsc --noEmit` |

Tests live next to the code in `src/lib/telegram/*.test.ts`. They cover search, series parsing and audit, broadcast batching, force-join, discussion posts and auto-delete.

---

## Screenshots

> 📷 **Screenshots coming soon.** The repository doesn't contain genuine CineRadar screenshots yet. These placeholders will be replaced with real captures.

| Screen | Status |
| --- | --- |
| Telegram bot: `/start` and search results with filters | _Placeholder: screenshot needed_ |
| Web-series season / episode picker in Telegram | _Placeholder: screenshot needed_ |
| Admin dashboard overview (`/admin`) | _Placeholder: screenshot needed_ |
| Web Series coverage page (`/admin/series`) | _Placeholder: screenshot needed_ |
| Multi-bot broadcast page (`/admin/broadcast`) | _Placeholder: screenshot needed_ |

---

## Completed Features

- [x] Telegram media search with normalisation, aliases, fuzzy matching and Year/Language/Quality filters
- [x] Automatic storage-channel indexing and `/scan` channel sync
- [x] TMDB verification, metadata, bulk auto-match and backfill hook
- [x] Duplicate guards on indexing and duplicate collapsing in search
- [x] Web-series parsing, grouped season/episode views, single-episode and full-season delivery
- [x] Missing-episode detection against TMDB released seasons (`/seriesstatus`, Web Series page)
- [x] Web-series audit, tag normalisation, backups/rollback and re-upload queue
- [x] Requests with automatic delivery on upload
- [x] Main/Backup force-join and dashboard-managed promotion groups with stats
- [x] Multi-bot support with per-bot webhooks and subscribers
- [x] Resumable, batched multi-bot broadcasts
- [x] Discussion-group posts with availability, trailer, related titles and reaction votes
- [x] Admin dashboard with Supabase Auth and email allowlist
- [x] Telegram Mini App, public movie library and small-file direct download
- [x] Persistent auto-delete queue, daily digest, invite campaigns
- [x] MCP endpoint with read-only catalog tools (`search_movies`, `recent_movies`, `catalog_stats`)

## Planned Features

Ideas for future work, not yet built:

- [x] Add the `search_movie_candidates` RPC to `supabase/migrations/`
- [ ] Add a `test` script to `package.json`
- [ ] Add schedules for all hooks to the repository
- [ ] Add genuine screenshots to the README
- [ ] Add a `LICENSE` file

---

## Contributing

Contributions, bug reports and feature requests are welcome.

1. Fork the repository and create a branch: `git checkout -b feature/your-feature`.
2. Keep web-series parsing, season grouping and coverage logic in the shared pure helpers (see `AGENTS.md`).
3. Never load the full `movies` table per search. Use the indexed candidates path.
4. Add or update Vitest tests next to the code you change, and run `bunx vitest run`.
5. Never commit secrets, `.env`, `.dev.vars` or user data files (`chatLogs.json`, `banned.json`).
6. Open a pull request against `main` with a clear description.

---

## License

This repository does **not** include a license file. All rights are reserved by the author until a license is added. Please contact the author before reusing the code.

---

## Author

**Amrish Yadav**: [github.com/amrish369](https://github.com/amrish369)

If CineRadar helps you, consider giving the repository a ⭐.
