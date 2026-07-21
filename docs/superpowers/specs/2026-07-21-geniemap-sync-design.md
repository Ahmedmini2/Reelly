# GenieMap Projects Sync — Design

**Date:** 2026-07-21
**Status:** Approved by Ahmed (conversation, 2026-07-21)
**Scope:** Mirror the full GenieMap project catalogue (projects, developers, assets) into our Supabase DB and S3 bucket, following the existing Reelly sync architecture, with admin sync controls and browsing pages.

## Background

The CMS already syncs projects from the Reelly API into `projects` / `developers` / `project_units` / `project_assets`, mirroring every asset file into our S3 bucket via a `pending → downloading → stored|failed` queue. GenieMap is a second upstream source with its own catalogue (~2,641 projects, 571 developers, ~37.6k image URLs as of 2026-07-21).

### Verified GenieMap API facts (live-tested with our key on 2026-07-21)

- Base URL `https://api.geniemap.net/v1`; auth header `Authorization: Bearer <GENI_MAP_API_KEY>` (JWT). Confirmed working (HTTP 200).
- `GET /projects?limit=1000&offset=N` — bare JSON array, offset paging, no total count; page until a short page. 2,641 projects today.
- `GET /projects/{id}` — same shape plus `description`, `amenities`, `documents` (these three ONLY appear in detail). A per-project detail fetch is required, like Reelly.
- `GET /developers?limit=1000` — 571 developers: `id`, `name`, `address`, `contactName`, `contactPhone`, `site`, `commission {from,to}`, `logoURL`, `description`.
- `GET /projects/{id}/units` — **HTTP 403 with our token** ("limited access" tier). Units are OUT OF SCOPE; the sync must not call units endpoints.
- Asset URLs (`images[]`, `documents[]`, `logoURL`) are plain public `cdn.geniemap.net` links — verified downloadable without auth.
- No documented rate limits; localized fields via `lang` param (default `en`, which we use).

## Goals

1. New `geniemap_*` tables mirroring the Reelly table structure (same column names where concepts map).
2. Full sync: all projects + developers, all assets (images, documents, logos) mirrored to S3 — "everything" scope confirmed by Ahmed.
3. Admin UI: GenieMap section on the Sync page + GenieMap projects list and detail pages.
4. Zero behavior change to the existing Reelly sync.

## Non-goals

- Units sync (403 on our tier — revisit if GenieMap upgrades access).
- Merging GenieMap and Reelly rows into one table (IDs would collide; user chose parallel tables).
- Ask Alpha integration. Note: the standing raw-payload rule extends to `geniemap_projects.raw` — Ask Alpha must not read it.
- Incremental/delta sync (Reelly's is full-refresh too; GenieMap projects expose no `updatedAt`).

## Schema — migration `supabase/migrations/0011_geniemap.sql`

Reuses existing enums `asset_kind`, `asset_status` and helper `is_member()`/`is_admin()`.

### `geniemap_developers`
`id bigint PK` (GenieMap id), `name text not null`, `address text`, `contact_name text`, `contact_phone text`, `site text`, `commission_from numeric`, `commission_to numeric`, `description text`, `logo_url text`, `logo_s3_bucket/logo_s3_key/logo_s3_url/logo_mime_type text`, `raw jsonb not null`, `synced_at timestamptz not null default now()`.

### `geniemap_projects`
Same-named columns as `projects` where the concept maps:
- `id bigint PK` (GenieMap id), `name text not null`, `slug` generated stored (same expression), `developer_id bigint references geniemap_developers(id)`.
- Location: `country text` (constant `'United Arab Emirates'`), `city text` (= emirate name), `district text`, `lat/lng double precision` (parsed from `point.lat/lon` strings).
- Pricing/size: `min_price/max_price numeric` (unitPriceRange), `currency text` (`'AED'`), `area_unit text` (`'sqft'`), `min_size/max_size numeric` (unitAreaRange).
- Status: `sale_status text` (`available|sold_out|launch`); `status text` stays null (no construction status upstream).
- Completion: `completion_date date`, `completion_datetime timestamptz`, `completion_quarter text` (derived "Qn YYYY" from `handover`).
- Content: `description text`, `amenities jsonb`, `property_types jsonb` (from `unitTypes[].name`), `cover_image_url text` (first image), `service_charge text`.
- CMS: `overrides jsonb not null default '{}'`, `is_published boolean not null default true`.
- Source-specific: `ownership_type text`, `noc_fee numeric`, `eoi_amount numeric`, `start_of_sales timestamptz`, `district_id bigint`, `emirate_id bigint`, `district_cost_level int`, `seller_id bigint`, `seller_name text`, `finishes jsonb`, `sale_types jsonb`.
- Bookkeeping: `raw jsonb not null` (full detail payload), `synced_at`, `updated_at` + the `touch_updated_at` trigger.
- Indexes mirroring `projects`: developer, `(status, sale_status)`, country, gin trgm on name.

### `geniemap_project_assets`
Identical shape to `project_assets`: `id bigserial PK`, `project_id bigint not null references geniemap_projects(id) on delete cascade`, `kind asset_kind`, `source_url`, `source_hash`, `s3_bucket/s3_key/s3_url/filename/mime_type`, `size_bytes`, `status asset_status default 'pending'`, `error`, `position`, `downloaded_at`, `created_at`; `unique(project_id, source_hash)`; indexes `(project_id, kind, position)` and `(status)`.

### RLS
Same pattern as the Reelly tables: `{t}_member_read` (select, `is_member()`), `{t}_admin_write/update/delete` (`is_admin()`). Sync uses the service-role client.

Migration is applied the same way as previous ones (run in the Supabase SQL editor / MCP `apply_migration` against the live project — repo convention is manual top-to-bottom SQL files).

## Sync pipeline

### `src/lib/geniemap/client.ts` + `types.ts`
- `geniemapFetch()` mirrors `reellyFetch`: 3 attempts, exponential backoff (500ms base), non-retriable 401/403/404 → `GeniemapApiError` with status+body.
- Env (added to `src/lib/env.ts`): `GENI_MAP_API_KEY` required-on-use; `GENIEMAP_API_BASE` optional, default `https://api.geniemap.net/v1`. Server-side only — no Dockerfile/`NEXT_PUBLIC_` handling; must be set in Railway service variables.
- Zod schemas with `.passthrough()` (same tolerance policy as Reelly types): project list item, project detail, developer.
- Functions: `listProjects({limit, offset})`, `getProject(id)`, `getAllDevelopers()` (paged).

### `src/lib/sync/geniemap/` runners
- `runGeniemapSync.ts` (`sync_runs.kind = 'geniemap_full' | 'geniemap_single'`):
  1. Insert `sync_runs` row (existing table/logger).
  2. Sync developers (full runs): page `/developers`, upsert `onConflict: id` with `raw`, then mirror logos to S3 (skip if unchanged URL and already stored — see logo idempotency below).
  3. Page `/projects?limit=1000` for ids (safety cap on iterations).
  4. Per project at `pLimit(3)`: `getProject(id)` → map → merge existing `overrides` on top → upsert `onConflict: id` → register assets.
  5. Drain asset queue (`retryFailed: true`, concurrency 3).
  6. Finalize: `partial` if errors or failed assets, else `succeeded`; stats in `sync_runs.stats`.
- `runGeniemapAssetsSync.ts` (`kind = 'geniemap_assets_retry'`): queue drain only.
- Per-project errors log-and-continue; a top-level 401 fails the run with error text pointing at `GENI_MAP_API_KEY`.

### Asset registration and download
- Kinds: `images[]` → `image` (position = array index; index 0 also becomes `cover_image_url`); `documents[]` → `brochure`. (No floor plans/videos exist without units access.)
- Rows `{project_id, kind, source_url, source_hash: sha256(url), filename, position}`, upsert `onConflict: "project_id,source_hash", ignoreDuplicates: true` — identical idempotency semantics to Reelly (stored assets are never re-downloaded; changed URLs create new rows).
- `downloadAssets.ts` is parameterized with a source config `{assetsTable, loadProjectMeta, s3Prefix}` — Reelly call sites keep current behavior via defaults; GenieMap passes `geniemap_project_assets`, a meta loader over `geniemap_projects`/`geniemap_developers`, and prefix `geniemap/`.
- S3 keys: `geniemap/{developer-slug}/{project-slug}/{kind-folder}/{stem}-{hash8}{ext}`; developer logos at `geniemap/{developer-slug}/_brand/logo{ext}`. The `geniemap/` prefix guarantees no collisions with Reelly objects.
- Logo idempotency improvement over Reelly (which re-uploads every run): skip mirror when `logo_url` is unchanged and `logo_s3_key` exists.

## API routes

- `POST /api/sync/run`: body gains `source?: 'reelly' | 'geniemap'` (default `'reelly'`). For `geniemap`: `kind 'full'` → `runGeniemapSync`, `'assets'` → `runGeniemapAssetsSync`, `'assets_remaining'` → same pending/failed scan against `geniemap_project_assets`. (`kind 'developers'` for geniemap is folded into full — developers step is cheap at 571 rows.) Same admin gate and `maxDuration = 300`.
- `/api/sync/status`, `/api/sync/reset`: unchanged (operate on `sync_runs` rows regardless of source). The sync panel's `startsWith("project"|"developer"|"asset")` kind-bucketing gets explicit handling for `geniemap_*` kinds so history rows label correctly.
- Asset serving: `GET /api/geniemap-assets/[id]/presign`, `/open`, and `POST .../reupload` — thin routes sharing extracted handler logic with the existing `/api/assets/[id]/*` routes (presign TTL, content-type fixes, 409-on-not-stored all identical), reading `geniemap_project_assets`.

## Admin UI

- **Sync page**: a "GenieMap" card alongside the Reelly controls — Sync All, Retry Assets, Sync Remaining Assets — sharing the existing run-status polling and live log panel. Run-history table labels `geniemap_*` kinds.
- **`(admin)/geniemap/page.tsx`**: list page cloned from the Reelly projects list (search by name, sale-status filter, pagination, table + card views; card shows cover image, developer name/logo from `geniemap_developers`, price range, district/city).
- **`(admin)/geniemap/[id]/page.tsx`**: detail page — structured fields, image gallery + documents from `geniemap_project_assets` (presign flow), developer card, map point, amenities, finishes, per-project Resync button (`{source:'geniemap', projectIds:[id]}`).
- Nav sidebar gains a "GenieMap" entry.
- GenieMap pages read structured columns; `raw` is available to these admin pages (same policy as Reelly pages) but Ask Alpha never touches it.

## Error handling summary

| Failure | Behavior |
|---|---|
| 401 from API (expired/invalid JWT) | Run fails with explicit `GENI_MAP_API_KEY` message |
| Single project fetch/upsert error | Logged, `stats.errors++`, run continues → `partial` |
| Asset download error | Row → `failed` with error; retried on next run (`retryFailed`) |
| Interrupted run | `downloading` rows revived to `pending` next run; `sync_runs` row repaired via existing reset route/panel auto-reset |
| Units endpoints | Never called (403 tier) |

## Verification plan

1. `npm run build` clean.
2. Apply migration; confirm tables + RLS via Supabase MCP (`list_tables`, `get_advisors`).
3. Targeted run: sync one project id (`geniemap_single`) — verify row mapping, asset rows, S3 objects under `geniemap/`, presign/open works in the detail page.
4. Full run from the Sync page — verify ~2,641 projects, 571 developers; drain asset backlog with repeated Retry-Assets runs; spot-check S3 and the list page.
5. Existing Reelly sync still works (run a single-project Reelly resync).

## Open items / risks

- **JWT lifetime unknown** — if the key expires, runs fail with the explicit 401 message; obtaining a fresh key is out of band (GenieMap dashboard/support).
- **First full asset sync is large** (~38k files); expect multiple runs to drain within route time limits — the queue is self-healing by design.
- **No delta sync** — every run refetches all 2,641 details (~same cost as Reelly's full refresh; acceptable, manual-trigger only).
- Reelly's `downloadAssets.ts` parameterization must keep its current defaults byte-for-byte to avoid regressions (covered in verification step 5).
