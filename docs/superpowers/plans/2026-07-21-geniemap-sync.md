# GenieMap Projects Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mirror the full GenieMap project catalogue (~2,641 projects, 571 developers, ~37.6k image URLs + brochures) into new `geniemap_*` Supabase tables and the S3 bucket, with admin sync controls and browsing pages — following the existing Reelly sync architecture and changing nothing about the Reelly pipeline.

**Architecture:** A parallel, source-isolated clone of the Reelly sync. New `geniemap_developers` / `geniemap_projects` / `geniemap_project_assets` tables (GenieMap ids as PKs — no collision with Reelly rows). A dedicated GenieMap API client, a project mapper, and an orchestrator that pages `/projects`, fetches each detail, upserts, registers asset URLs, and drains them into S3 under a `geniemap/` key prefix. The shared S3 download engine (`downloadPendingAssets`) is parameterized with a source config so both pipelines reuse it; Reelly call sites keep their exact current behavior via defaults. UI adds a GenieMap nav entry, list + detail pages, and sync buttons on the existing Sync page.

**Tech Stack:** Next.js 16 (App Router, server components), TypeScript (strict), Supabase (`@supabase/supabase-js` service-role client), Zod v3, `p-limit`, AWS SDK v3 (`lib-storage` streaming upload + presigner). No test framework in this repo.

## Global Constraints

- **No unit-test runner exists.** The per-task "test cycle" is: `npm run typecheck` (must pass), plus `npm run build` on tasks that touch route/page files, plus targeted `node` probe scripts or a real sync for integration tasks. Never invent a `pytest`/`vitest`/`jest` command.
- **Never change Reelly behavior.** Reelly tables, `src/lib/reelly/*`, `src/lib/sync/*` (except the explicitly parameterized `downloadAssets.ts` and `s3/keys.ts`, which must keep byte-for-byte identical behavior when called with no new args), and all `/api/assets/[id]/*` routes stay functionally unchanged. Verify by rebuilding.
- **GenieMap API:** base `https://api.geniemap.net/v1`; auth header `Authorization: Bearer <GENI_MAP_API_KEY>`; env var is named exactly `GENI_MAP_API_KEY` (already in `.env.local`). Server-side only — it is NOT `NEXT_PUBLIC_`, needs no Dockerfile ARG, and must be set as a Railway service variable in production.
- **Pagination:** `GET /projects?limit=1000&offset=N` returns a **bare array** (no envelope, no count). Page by incrementing offset until a page shorter than `limit` is returned. `GET /developers?limit=1000` is the same shape.
- **Units are OUT of scope** — `GET /projects/{id}/units` returns HTTP 403 on our token tier. Never call any units endpoint.
- **Assets:** GenieMap asset URLs (`images[]`, `documents[]`, developer `logoURL`) are plain public `cdn.geniemap.net` links, downloadable without auth. `images[]` → asset kind `image`; `documents[]` → asset kind `brochure`. No floor plans, payment-plan files, or videos exist without units access.
- **S3 key prefix:** every GenieMap object key is prefixed `geniemap/` so it can never collide with a Reelly object.
- **Reuse existing DB enums** `asset_kind` and `asset_status`, and RLS helpers `is_member()` / `is_admin()`. Do not redefine them.
- **Ask Alpha must never read `geniemap_projects.raw`** (the raw-payload rule extends to this table). No task wires GenieMap into Ask Alpha.
- **Migrations are applied manually** (Supabase SQL editor or MCP `apply_migration`) — the repo has no `supabase/config.toml` / CLI migration tracking. A migration file is committed to `supabase/migrations/` AND applied to the live project.
- **Fixed constants for GenieMap projects:** `country = 'United Arab Emirates'`, `currency = 'AED'`, `area_unit = 'sqft'` (all UAE, AED-priced, sq ft areas per the API).

---

## File Structure

**Create:**
- `supabase/migrations/0011_geniemap.sql` — three tables, indexes, RLS.
- `src/lib/geniemap/types.ts` — Zod schemas + inferred types for GenieMap payloads.
- `src/lib/geniemap/client.ts` — API client (`geniemapFetch`, `listProjects`, `getProject`, `getAllDevelopers`).
- `src/lib/sync/geniemap/syncGeniemapDevelopers.ts` — developer upsert + logo mirror.
- `src/lib/sync/geniemap/geniemapMeta.ts` — `loadGeniemapProjectMetaMap` + exported `geniemapAssetSource` config.
- `src/lib/sync/geniemap/upsertGeniemapProject.ts` — detail → row mapper + upsert.
- `src/lib/sync/geniemap/upsertGeniemapAssets.ts` — register image/document URLs.
- `src/lib/sync/geniemap/runGeniemapSync.ts` — orchestrator.
- `src/lib/sync/geniemap/runGeniemapAssetsSync.ts` — assets-retry runner.
- `src/app/api/geniemap-assets/[id]/presign/route.ts`, `.../open/route.ts`, `.../reupload/route.ts` — asset serving.
- `src/app/(admin)/geniemap/page.tsx` — list page.
- `src/app/(admin)/geniemap/[id]/page.tsx` — detail page.
- `src/components/geniemap/geniemap-project-card.tsx` — card for list card-view.
- `src/components/geniemap/geniemap-resync-button.tsx` — per-project resync.
- `src/components/geniemap/geniemap-sync-buttons.tsx` — Sync-page controls.

**Modify:**
- `src/lib/env.ts` — add `GENI_MAP_API_KEY`, `GENIEMAP_API_BASE`.
- `.env.example` — document the two vars.
- `src/lib/s3/keys.ts` — optional `keyPrefix` on `BuildKeyInput`.
- `src/lib/sync/downloadAssets.ts` — optional `source` config; export the Reelly default + `ProjectMeta` type + `loadProjectMetaMap`.
- `src/app/api/sync/run/route.ts` — `source` dispatch + table-parameterized remaining-assets lookup.
- `src/components/projects/asset-thumbs.tsx`, `src/components/projects/asset-rail.tsx` — optional `presignBase` prop (default `/api/assets`).
- `src/components/admin/admin-nav.tsx` — add a `map` icon.
- `src/app/(admin)/layout.tsx` — add GenieMap nav item.
- `src/app/(admin)/sync/page.tsx` — render GenieMap sync buttons.

---

## Task 1: Database migration — `geniemap_*` tables

**Files:**
- Create: `supabase/migrations/0011_geniemap.sql`

**Interfaces:**
- Produces: tables `geniemap_developers`, `geniemap_projects`, `geniemap_project_assets` with the columns every later task reads/writes. Reuses existing enums `asset_kind`, `asset_status` and helpers `is_member()`/`is_admin()`.

- [ ] **Step 1: Write the migration SQL**

Create `supabase/migrations/0011_geniemap.sql`:

```sql
-- GenieMap sync — parallel catalogue tables (source-isolated from Reelly).
-- Reuses existing enums asset_kind / asset_status and RLS helpers
-- is_member() / is_admin() from earlier migrations. Run TOP-TO-BOTTOM in the
-- Supabase SQL editor (or via MCP apply_migration).

-- ============================================================
-- GenieMap developers
-- ============================================================
create table if not exists geniemap_developers (
  id              bigint primary key,          -- GenieMap developer id
  name            text not null,
  address         text,
  contact_name    text,
  contact_phone   text,
  site            text,
  commission_from numeric,
  commission_to   numeric,
  description     text,
  logo_url        text,
  logo_s3_bucket  text,
  logo_s3_key     text,
  logo_s3_url     text,
  logo_mime_type  text,
  raw             jsonb not null,
  synced_at       timestamptz not null default now()
);

-- ============================================================
-- GenieMap projects
-- ============================================================
create table if not exists geniemap_projects (
  id                  bigint primary key,       -- GenieMap project id
  name                text not null,
  slug                text generated always as (lower(regexp_replace(coalesce(name,''), '\s+', '-', 'g'))) stored,
  developer_id        bigint references geniemap_developers(id),
  country             text,
  city                text,
  district            text,
  district_id         bigint,
  emirate_id          bigint,
  district_cost_level int,
  seller_id           bigint,
  seller_name         text,
  lat                 double precision,
  lng                 double precision,
  min_price           numeric,
  max_price           numeric,
  currency            text,
  area_unit           text,
  min_size            numeric,
  max_size            numeric,
  sale_status         text,
  status              text,
  completion_quarter  text,
  completion_date     date,
  completion_datetime timestamptz,
  description         text,
  amenities           jsonb,
  finishes            jsonb,
  sale_types          jsonb,
  property_types      jsonb,
  ownership_type      text,
  service_charge      text,
  noc_fee             numeric,
  eoi_amount          numeric,
  start_of_sales      timestamptz,
  cover_image_url     text,
  overrides           jsonb not null default '{}'::jsonb,
  is_published        boolean not null default true,
  raw                 jsonb not null,
  synced_at           timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists geniemap_projects_developer_idx on geniemap_projects(developer_id);
create index if not exists geniemap_projects_status_idx    on geniemap_projects(status, sale_status);
create index if not exists geniemap_projects_country_idx   on geniemap_projects(country);
create index if not exists geniemap_projects_name_trgm     on geniemap_projects using gin (name gin_trgm_ops);

-- touch_updated_at() already exists (created in 0001). Reuse it.
drop trigger if exists geniemap_projects_touch_updated_at on geniemap_projects;
create trigger geniemap_projects_touch_updated_at before update on geniemap_projects
  for each row execute function touch_updated_at();

-- ============================================================
-- GenieMap project assets (images, brochures)
-- ============================================================
create table if not exists geniemap_project_assets (
  id             bigserial primary key,
  project_id     bigint not null references geniemap_projects(id) on delete cascade,
  kind           asset_kind not null,
  source_url     text not null,
  source_hash    text not null,
  s3_bucket      text,
  s3_key         text,
  s3_url         text,
  filename       text,
  mime_type      text,
  size_bytes     bigint,
  status         asset_status not null default 'pending',
  error          text,
  position       int not null default 0,
  downloaded_at  timestamptz,
  created_at     timestamptz not null default now(),
  unique (project_id, source_hash)
);

create index if not exists geniemap_assets_project_kind_idx on geniemap_project_assets(project_id, kind, position);
create index if not exists geniemap_assets_status_idx       on geniemap_project_assets(status);

-- ============================================================
-- RLS — members read, admins write (mirrors the Reelly catalogue tables).
-- ============================================================
alter table geniemap_developers     enable row level security;
alter table geniemap_projects       enable row level security;
alter table geniemap_project_assets enable row level security;

do $$
declare t text;
begin
  for t in select unnest(array['geniemap_developers','geniemap_projects','geniemap_project_assets']) loop
    execute format('drop policy if exists %I_member_read   on %I', t, t);
    execute format('drop policy if exists %I_admin_write   on %I', t, t);
    execute format('drop policy if exists %I_admin_update  on %I', t, t);
    execute format('drop policy if exists %I_admin_delete  on %I', t, t);

    execute format('create policy %I_member_read  on %I for select using (is_member())', t, t);
    execute format('create policy %I_admin_write  on %I for insert with check (is_admin())', t, t);
    execute format('create policy %I_admin_update on %I for update using (is_admin()) with check (is_admin())', t, t);
    execute format('create policy %I_admin_delete on %I for delete using (is_admin())', t, t);
  end loop;
end $$;
```

- [ ] **Step 2: Apply the migration to the live Supabase project**

Use the Supabase MCP `apply_migration` tool (name: `geniemap_tables`, the SQL above), OR paste the file top-to-bottom into the Supabase SQL editor. Both `asset_kind`/`asset_status` enums and `is_member()`/`is_admin()`/`touch_updated_at()` already exist, so this file only adds new objects.

- [ ] **Step 3: Verify the tables exist with correct columns**

Use Supabase MCP `list_tables` (schema `public`) and confirm `geniemap_developers`, `geniemap_projects`, `geniemap_project_assets` are present with the columns above and RLS enabled. Then run MCP `get_advisors` (type `security`) and confirm no new "RLS disabled" or "policy missing" warnings for the three tables.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/0011_geniemap.sql
git commit -m "feat(geniemap): add geniemap_* tables + RLS"
```

---

## Task 2: Environment variables

**Files:**
- Modify: `src/lib/env.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: `env.GENI_MAP_API_KEY()` (required-on-use `string`) and `env.GENIEMAP_API_BASE()` (`string`, defaults to the production base).

- [ ] **Step 1: Add the env accessors**

In `src/lib/env.ts`, add these two lines to the `env` object, immediately after the `REELLY_API_BASE` entry (lines 10-11):

```ts
  GENI_MAP_API_KEY: () => required("GENI_MAP_API_KEY", process.env.GENI_MAP_API_KEY),
  GENIEMAP_API_BASE: () =>
    process.env.GENIEMAP_API_BASE ?? "https://api.geniemap.net/v1",
```

- [ ] **Step 2: Document in `.env.example`**

Append to `.env.example`:

```
# GenieMap API (server-side only — set as a Railway service variable in prod)
GENI_MAP_API_KEY=
# Optional override; defaults to https://api.geniemap.net/v1
GENIEMAP_API_BASE=
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: passes (no errors).

- [ ] **Step 4: Commit**

```bash
git add src/lib/env.ts .env.example
git commit -m "feat(geniemap): add GENI_MAP_API_KEY env accessors"
```

---

## Task 3: GenieMap Zod types

**Files:**
- Create: `src/lib/geniemap/types.ts`

**Interfaces:**
- Produces:
  - `geniemapProjectListResponseSchema` (array of `geniemapProjectSchema`)
  - `geniemapProjectSchema` / type `GeniemapProject` — a single project (list item or detail; detail-only fields are `.optional()`)
  - `geniemapDevelopersListResponseSchema` (array of `geniemapDeveloperSchema`)
  - `geniemapDeveloperSchema` / type `GeniemapDeveloper`

- [ ] **Step 1: Write the schemas**

Create `src/lib/geniemap/types.ts`. Field names are taken verbatim from live API responses (see spec). All objects use `.passthrough()` so unknown fields survive into `raw`.

```ts
import { z } from "zod";

/**
 * GenieMap payload schemas. Like the Reelly schemas, everything is
 * .passthrough() — we persist the whole object in `raw` and only pull out
 * the fields we map to columns. GET /projects returns a bare array of these;
 * GET /projects/{id} returns one object with the detail-only fields
 * (description, amenities, documents, unitFeatures) populated.
 */

const emirateSchema = z
  .object({ id: z.number(), name: z.string() })
  .passthrough();

const districtSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    costLevel: z.number().nullable().optional(),
    emirate: emirateSchema.nullable().optional(),
  })
  .passthrough();

const orgRefSchema = z
  .object({ id: z.number(), name: z.string() })
  .passthrough();

const pointSchema = z
  .object({ lat: z.string().nullable().optional(), lon: z.string().nullable().optional() })
  .passthrough();

const rangeSchema = z
  .object({ from: z.number().nullable().optional(), to: z.number().nullable().optional() })
  .passthrough();

const idNameSchema = z.object({ id: z.number(), name: z.string() }).passthrough();

export const geniemapProjectSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    district: districtSchema.nullable().optional(),
    developer: orgRefSchema.nullable().optional(),
    seller: orgRefSchema.nullable().optional(),
    status: z.string().nullable().optional(),          // available | sold_out | launch
    point: pointSchema.nullable().optional(),
    serviceCharge: z.number().nullable().optional(),
    handover: z.string().nullable().optional(),         // ISO date-time
    noc: z.number().nullable().optional(),
    images: z.array(z.string()).nullable().optional(),
    finishes: z.array(idNameSchema).nullable().optional(),
    unitTypes: z.array(idNameSchema).nullable().optional(),
    unitLayouts: z.array(idNameSchema).nullable().optional(),
    unitPriceRange: rangeSchema.nullable().optional(),
    unitAreaRange: rangeSchema.nullable().optional(),
    eoi: z.number().nullable().optional(),
    startOfSales: z.string().nullable().optional(),
    ownershipType: z.string().nullable().optional(),    // leasehold | freehold
    saleTypes: z
      .object({ developer: z.boolean().optional(), resale: z.boolean().optional() })
      .passthrough()
      .nullable()
      .optional(),
    // Detail-only fields:
    description: z.string().nullable().optional(),
    amenities: z.array(z.unknown()).nullable().optional(),
    documents: z.array(z.string()).nullable().optional(),
    unitFeatures: z.array(z.unknown()).nullable().optional(),
  })
  .passthrough();

export const geniemapProjectListResponseSchema = z.array(geniemapProjectSchema);

export const geniemapDeveloperSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    address: z.string().nullable().optional(),
    contactName: z.string().nullable().optional(),
    contactPhone: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    site: z.string().nullable().optional(),
    commission: z
      .object({ from: z.number().nullable().optional(), to: z.number().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    logoURL: z.string().nullable().optional(),
  })
  .passthrough();

export const geniemapDevelopersListResponseSchema = z.array(geniemapDeveloperSchema);

export type GeniemapProject = z.infer<typeof geniemapProjectSchema>;
export type GeniemapDeveloper = z.infer<typeof geniemapDeveloperSchema>;
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/lib/geniemap/types.ts
git commit -m "feat(geniemap): add payload zod schemas"
```

---

## Task 4: GenieMap API client

**Files:**
- Create: `src/lib/geniemap/client.ts`

**Interfaces:**
- Consumes: `env.GENI_MAP_API_KEY()`, `env.GENIEMAP_API_BASE()`; schemas + types from Task 3.
- Produces:
  - `class GeniemapApiError extends Error` with `status: number`, `body: string`
  - `listProjects(params?: { limit?: number; offset?: number }): Promise<GeniemapProject[]>`
  - `getProject(id: number): Promise<GeniemapProject>`
  - `getAllDevelopers(): Promise<GeniemapDeveloper[]>`

- [ ] **Step 1: Write the client**

Create `src/lib/geniemap/client.ts` (mirrors `src/lib/reelly/client.ts`'s retry policy: 3 attempts, exp backoff, non-retriable 401/403/404):

```ts
import { env } from "@/lib/env";
import {
  geniemapDevelopersListResponseSchema,
  geniemapProjectListResponseSchema,
  geniemapProjectSchema,
  type GeniemapDeveloper,
  type GeniemapProject,
} from "./types";

export class GeniemapApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: string) {
    super(message);
  }
}

async function geniemapFetch(
  path: string,
  search?: Record<string, string | number | undefined>,
) {
  const url = new URL(env.GENIEMAP_API_BASE() + path);
  if (search) {
    for (const [k, v] of Object.entries(search)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }

  const maxAttempts = 3;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${env.GENI_MAP_API_KEY()}`,
        accept: "application/json",
      },
      cache: "no-store",
    });
    if (res.ok) return res.json();

    const body = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new GeniemapApiError(`GenieMap ${res.status} on ${path}`, res.status, body);
    }
    lastError = new GeniemapApiError(`GenieMap ${res.status} on ${path}`, res.status, body);
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError ?? new Error("GenieMap request failed");
}

export async function listProjects(
  params: { limit?: number; offset?: number } = {},
): Promise<GeniemapProject[]> {
  const data = await geniemapFetch("/projects", params);
  return geniemapProjectListResponseSchema.parse(data);
}

export async function getProject(id: number): Promise<GeniemapProject> {
  const data = await geniemapFetch(`/projects/${id}`);
  return geniemapProjectSchema.parse(data);
}

export async function getAllDevelopers(): Promise<GeniemapDeveloper[]> {
  const out: GeniemapDeveloper[] = [];
  const pageSize = 1000;
  let offset = 0;
  for (let i = 0; i < 100; i++) {
    const data = await geniemapFetch("/developers", { limit: pageSize, offset });
    const page = geniemapDevelopersListResponseSchema.parse(data);
    if (page.length === 0) break;
    out.push(...page);
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return out;
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Smoke-test the client against the live API**

Create a throwaway probe at the scratchpad path and run it (it reads `GENI_MAP_API_KEY` from `.env.local` and never prints the key):

```js
// scratch-geniemap-client.mjs
import { readFileSync } from "node:fs";
const key = readFileSync(".env.local","utf8").match(/^GENI_MAP_API_KEY=(.*)$/m)[1].trim().replace(/^"|"$/g,"");
const H = { Authorization:`Bearer ${key}`, accept:"application/json" };
const B = "https://api.geniemap.net/v1";
const projects = await (await fetch(`${B}/projects?limit=2`,{headers:H})).json();
const devs = await (await fetch(`${B}/developers?limit=2`,{headers:H})).json();
console.log("projects ok:", Array.isArray(projects), "first id:", projects[0]?.id);
console.log("developers ok:", Array.isArray(devs), "first id:", devs[0]?.id);
```

Run: `node scratch-geniemap-client.mjs`
Expected: `projects ok: true first id: <number>` and `developers ok: true first id: <number>`. Delete the probe after.

- [ ] **Step 4: Commit**

```bash
git add src/lib/geniemap/client.ts
git commit -m "feat(geniemap): add API client with retry"
```

---

## Task 5: Parameterize the shared S3 download engine (Reelly unchanged)

**Files:**
- Modify: `src/lib/s3/keys.ts`
- Modify: `src/lib/sync/downloadAssets.ts`

**Interfaces:**
- Consumes: existing `buildAssetKey`, `downloadPendingAssets`.
- Produces:
  - `BuildKeyInput.keyPrefix?: string` (optional; omitted → identical key to today).
  - From `downloadAssets.ts`: exported `interface ProjectMeta`, exported `loadProjectMetaMap` (the Reelly loader), exported `interface AssetSourceConfig { assetsTable: string; keyPrefix?: string; loadProjectMeta(supabase, projectIds): Promise<Map<number, ProjectMeta>> }`, and exported `reellyAssetSource: AssetSourceConfig`.
  - `downloadPendingAssets(supabase, logger, options)` gains `options.source?: AssetSourceConfig` (defaults to `reellyAssetSource`).

- [ ] **Step 1: Add `keyPrefix` to the S3 key builder**

In `src/lib/s3/keys.ts`, add the field to `BuildKeyInput` (after `extension`):

```ts
export interface BuildKeyInput {
  developerName: string | null | undefined;
  projectName: string;
  kind: AssetKind;
  sourceUrl: string;
  sourceHash: string; // sha256 hex of URL — provides collision safety
  extension: string; // ".jpg", ".pdf", ""
  keyPrefix?: string; // e.g. "geniemap" — namespaces the object; omit for Reelly
}
```

Then change the `return` of `buildAssetKey` (currently the last line) to prepend the prefix:

```ts
export function buildAssetKey(input: BuildKeyInput): string {
  const developer = slugify(input.developerName, "unknown-developer");
  const project = slugify(input.projectName, `project-${input.sourceHash.slice(0, 8)}`);
  const folder = KIND_FOLDER[input.kind];
  const stem = stemFromUrl(input.sourceUrl) || input.sourceHash.slice(0, 12);
  const short = input.sourceHash.slice(0, 8);
  const filename = `${stem}-${short}${input.extension}`;
  const prefix = input.keyPrefix ? `${input.keyPrefix.replace(/\/$/, "")}/` : "";
  return `${prefix}${developer}/${project}/${folder}/${filename}`;
}
```

(Reelly passes no `keyPrefix` → `prefix` is `""` → identical output.)

- [ ] **Step 2: Export the meta type + Reelly loader, add the source config**

In `src/lib/sync/downloadAssets.ts`:

(a) Change `interface ProjectMeta` (line 16) to `export interface ProjectMeta`.

(b) Change `async function loadProjectMetaMap(` (line 111) to `export async function loadProjectMetaMap(`.

(c) Immediately below the `ProjectMeta` interface (after line 19), add:

```ts
/**
 * Per-source configuration so the same download engine serves both Reelly and
 * GenieMap. Reelly callers pass nothing and get `reellyAssetSource` — identical
 * behavior to before this was parameterized.
 */
export interface AssetSourceConfig {
  /** Table holding the asset queue rows. */
  assetsTable: string;
  /** S3 key namespace (e.g. "geniemap"). Omit for Reelly. */
  keyPrefix?: string;
  /** Build the project_id → {name, developerName} lookup for this source. */
  loadProjectMeta: (
    supabase: SupabaseClient,
    projectIds: number[] | null,
  ) => Promise<Map<number, ProjectMeta>>;
}
```

(d) At the very bottom of the file (after `downloadPendingAssets`), export the Reelly default:

```ts
export const reellyAssetSource: AssetSourceConfig = {
  assetsTable: "project_assets",
  loadProjectMeta: loadProjectMetaMap,
};
```

- [ ] **Step 3: Thread the source config through `downloadOne` and `downloadPendingAssets`**

In `downloadOne` (line 177), add the source args and use them. Change the signature and the two hardcoded `"project_assets"` references plus the `buildAssetKey` call:

```ts
async function downloadOne(
  supabase: SupabaseClient,
  logger: SyncLogger,
  row: AssetRow,
  projectMeta: ProjectMeta | undefined,
  assetsTable: string,
  keyPrefix: string | undefined,
) {
  await supabase.from(assetsTable).update({ status: "downloading" }).eq("id", row.id);
  // ...unchanged until buildAssetKey...
    const key = buildAssetKey({
      developerName: projectMeta?.developerName ?? null,
      projectName: projectMeta?.name ?? `project-${row.project_id}`,
      kind: row.kind,
      sourceUrl: row.source_url,
      sourceHash: row.source_hash,
      extension,
      keyPrefix,
    });
  // ...the two later `.from("project_assets")` calls (the success update and the
  //    catch-block failure update) become `.from(assetsTable)`...
}
```

Concretely, the three `supabase.from("project_assets")` occurrences inside `downloadOne` (the `downloading` update near line 183, the `stored` update near line 240, and the `failed` update near line 257) all become `supabase.from(assetsTable)`.

In `downloadPendingAssets` (line 276), add `source` to the options and replace every hardcoded `"project_assets"` and the meta-loader call:

```ts
export async function downloadPendingAssets(
  supabase: SupabaseClient,
  logger: SyncLogger,
  options: {
    projectIds?: number[] | null;
    concurrency?: number;
    retryFailed?: boolean;
    source?: AssetSourceConfig;
  } = {},
) {
  const source = options.source ?? reellyAssetSource;
  const table = source.assetsTable;
  // ...replace the 4 `.from("project_assets")` in this function body with `.from(table)`
  //    (revive-stuck update, retry-failed update, count query, page query)...
  // replace `await loadProjectMetaMap(supabase, projectIds)` with
  //    `await source.loadProjectMeta(supabase, projectIds)`
  // in the Promise.all map, pass the new args to downloadOne:
  //    downloadOne(supabase, logger, row as ..., projectMeta.get(...), table, source.keyPrefix)
}
```

Note: `reellyAssetSource` is declared at the bottom of the file but referenced inside `downloadPendingAssets` — this is fine because it's read at call time, not module-eval time. (If the engineer prefers, hoist the `reellyAssetSource` const above `downloadPendingAssets`.)

- [ ] **Step 4: Typecheck + build (proves Reelly still compiles)**

Run: `npm run typecheck`
Expected: passes.
Run: `npm run build`
Expected: builds successfully (all existing routes intact).

- [ ] **Step 5: Commit**

```bash
git add src/lib/s3/keys.ts src/lib/sync/downloadAssets.ts
git commit -m "refactor(sync): parameterize download engine by source (reelly default unchanged)"
```

---

## Task 6: GenieMap project meta loader + asset-source config

**Files:**
- Create: `src/lib/sync/geniemap/geniemapMeta.ts`

**Interfaces:**
- Consumes: `AssetSourceConfig`, `ProjectMeta` from `downloadAssets.ts`.
- Produces:
  - `loadGeniemapProjectMetaMap(supabase, projectIds): Promise<Map<number, ProjectMeta>>`
  - `geniemapAssetSource: AssetSourceConfig` (`assetsTable: "geniemap_project_assets"`, `keyPrefix: "geniemap"`).

- [ ] **Step 1: Write the meta loader + source config**

Create `src/lib/sync/geniemap/geniemapMeta.ts`. Unlike Reelly, GenieMap has no `raw->>developer` legacy path — the developer FK is always present, so the loader is a straightforward two-table join-by-map.

```ts
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AssetSourceConfig, ProjectMeta } from "@/lib/sync/downloadAssets";

/**
 * Build project_id → {name, developerName} for GenieMap projects, paging to
 * dodge Supabase's 1000-row select cap. Kept off `raw` (matches the Reelly
 * loader's rationale: joining the big JSONB per row times out at scale).
 */
export async function loadGeniemapProjectMetaMap(
  supabase: SupabaseClient,
  projectIds: number[] | null,
): Promise<Map<number, ProjectMeta>> {
  const PAGE = 1000;
  const map = new Map<number, ProjectMeta>();

  const devMap = new Map<number, string>();
  {
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("geniemap_developers")
        .select("id, name")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(`geniemap developer meta query failed: ${error.message}`);
      if (!data || data.length === 0) break;
      for (const d of data) if (typeof d.name === "string") devMap.set(d.id as number, d.name);
      if (data.length < PAGE) break;
      offset += data.length;
    }
  }

  let offset = 0;
  for (;;) {
    let q = supabase
      .from("geniemap_projects")
      .select("id, name, developer_id")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (projectIds) q = q.in("id", projectIds);
    const { data, error } = await q;
    if (error) throw new Error(`geniemap project meta query failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const p of data as Array<{ id: number; name: string; developer_id: number | null }>) {
      const developerName =
        p.developer_id != null && devMap.has(p.developer_id) ? devMap.get(p.developer_id)! : null;
      map.set(p.id, { name: p.name, developerName });
    }
    if (data.length < PAGE) break;
    offset += data.length;
  }

  return map;
}

export const geniemapAssetSource: AssetSourceConfig = {
  assetsTable: "geniemap_project_assets",
  keyPrefix: "geniemap",
  loadProjectMeta: loadGeniemapProjectMetaMap,
};
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/lib/sync/geniemap/geniemapMeta.ts
git commit -m "feat(geniemap): project meta loader + asset source config"
```

---

## Task 7: GenieMap developers sync

**Files:**
- Create: `src/lib/sync/geniemap/syncGeniemapDevelopers.ts`

**Interfaces:**
- Consumes: `getAllDevelopers` (Task 4), `SyncLogger`, `uploadToS3`/`publicObjectUrl`, `slugify`.
- Produces: `syncGeniemapDevelopers(supabase, logger): Promise<number>` (returns count of developers upserted). Mirrors developer logos to `geniemap/{slug}/_brand/logo{ext}`.

- [ ] **Step 1: Write the developers sync**

Create `src/lib/sync/geniemap/syncGeniemapDevelopers.ts`. Improves on the Reelly version by skipping the logo re-upload when the source URL is unchanged and a copy already exists.

```ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAllDevelopers } from "@/lib/geniemap/client";
import type { GeniemapDeveloper } from "@/lib/geniemap/types";
import { publicObjectUrl, uploadToS3 } from "@/lib/s3/client";
import { slugify } from "@/lib/s3/keys";
import type { SyncLogger } from "@/lib/sync/logger";

function extFromUrl(url: string, contentType?: string | null): string {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return "." + m[1].toLowerCase();
  } catch {
    // ignore
  }
  if (contentType) {
    if (contentType.includes("png")) return ".png";
    if (contentType.includes("jpeg")) return ".jpg";
    if (contentType.includes("svg")) return ".svg";
    if (contentType.includes("webp")) return ".webp";
  }
  return "";
}

/**
 * Pull every GenieMap developer, upsert to geniemap_developers, and mirror
 * logos to S3 under the geniemap/ prefix. Returns the number upserted.
 */
export async function syncGeniemapDevelopers(
  supabase: SupabaseClient,
  logger: SyncLogger,
): Promise<number> {
  await logger.info("fetching geniemap developers");
  const developers = await getAllDevelopers();
  await logger.info(`geniemap developers: ${developers.length} returned`);

  for (const dev of developers) {
    const name =
      typeof dev.name === "string" && dev.name.trim().length > 0
        ? dev.name.trim()
        : `Developer #${dev.id}`;
    await supabase.from("geniemap_developers").upsert(
      {
        id: dev.id,
        name,
        address: dev.address ?? null,
        contact_name: dev.contactName ?? null,
        contact_phone: dev.contactPhone ?? null,
        site: dev.site ?? null,
        commission_from: dev.commission?.from ?? null,
        commission_to: dev.commission?.to ?? null,
        description: dev.description ?? null,
        logo_url: dev.logoURL ?? null,
        raw: dev as unknown as Record<string, unknown>,
        synced_at: new Date().toISOString(),
      } satisfies Record<string, unknown>,
      { onConflict: "id" },
    );
  }

  // Second pass: mirror logos. Skip re-upload when the URL is unchanged AND we
  // already stored a copy (idempotency improvement over the Reelly logo sync).
  let stored = 0;
  let failed = 0;
  for (const dev of developers) {
    const logoUrl = dev.logoURL;
    if (!logoUrl) continue;

    const { data: existing } = await supabase
      .from("geniemap_developers")
      .select("logo_s3_key, logo_url")
      .eq("id", dev.id)
      .maybeSingle();
    if (existing?.logo_s3_key && existing.logo_url === logoUrl) continue;

    try {
      const res = await fetch(logoUrl);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get("content-type");
      const ext = extFromUrl(logoUrl, contentType);
      const key = `geniemap/${slugify(dev.name, `developer-${dev.id}`)}/_brand/logo${ext}`;
      const { bucket } = await uploadToS3({
        key,
        body: res.body,
        contentType: contentType ?? undefined,
      });
      await supabase
        .from("geniemap_developers")
        .update({
          logo_s3_bucket: bucket,
          logo_s3_key: key,
          logo_s3_url: publicObjectUrl(key),
          logo_mime_type: contentType,
        })
        .eq("id", dev.id);
      stored++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      await logger.warn(`geniemap developer ${dev.id} logo failed: ${msg}`);
    }
  }

  await logger.info(`geniemap developer logos: ${stored} stored, ${failed} failed`);
  return developers.length;
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/lib/sync/geniemap/syncGeniemapDevelopers.ts
git commit -m "feat(geniemap): developers sync + logo mirror"
```

---

## Task 8: GenieMap project mapper + upsert

**Files:**
- Create: `src/lib/sync/geniemap/upsertGeniemapProject.ts`

**Interfaces:**
- Consumes: `GeniemapProject` (Task 3).
- Produces: `upsertGeniemapProject(supabase, detail: GeniemapProject): Promise<void>`. Maps a detail payload to a `geniemap_projects` row, best-effort inserts a stub developer row (without clobbering the richer one from Task 7), and re-applies existing `overrides`.

- [ ] **Step 1: Write the mapper**

Create `src/lib/sync/geniemap/upsertGeniemapProject.ts`:

```ts
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeniemapProject } from "@/lib/geniemap/types";

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** GenieMap point lat/lon are decimal-degree strings. */
function coord(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** "2026-02-28T00:00:00Z" → date part "2026-02-28"; else null. */
function isoDatePart(s: string | null | undefined): string | null {
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** "2026-02-28T00:00:00Z" → "2026-Q1" (month→quarter); else null. */
function isoQuarter(s: string | null | undefined): string | null {
  const d = isoDatePart(s);
  if (!d) return null;
  const month = Number(d.slice(5, 7));
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  const q = Math.floor((month - 1) / 3) + 1;
  return `${d.slice(0, 4)}-Q${q}`;
}

export async function upsertGeniemapProject(
  supabase: SupabaseClient,
  detail: GeniemapProject,
): Promise<void> {
  // Best-effort stub developer so the FK resolves even on a single-project
  // resync that runs before the developers pass. ignoreDuplicates keeps the
  // richer row from syncGeniemapDevelopers intact.
  let developerId: number | null = null;
  if (detail.developer && typeof detail.developer === "object") {
    developerId = detail.developer.id;
    await supabase.from("geniemap_developers").upsert(
      {
        id: detail.developer.id,
        name: detail.developer.name,
        raw: detail.developer as unknown as Record<string, unknown>,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
  }

  const district = detail.district ?? null;
  const emirate = district?.emirate ?? null;
  const propertyTypes = Array.isArray(detail.unitTypes)
    ? detail.unitTypes.map((t) => t.name).filter((n): n is string => typeof n === "string")
    : [];

  const row = {
    id: detail.id,
    name: detail.name,
    developer_id: developerId,
    country: "United Arab Emirates",
    city: emirate?.name ?? null,
    district: district?.name ?? null,
    district_id: district?.id ?? null,
    emirate_id: emirate?.id ?? null,
    district_cost_level: numOrNull(district?.costLevel),
    seller_id: detail.seller?.id ?? null,
    seller_name: detail.seller?.name ?? null,
    lat: coord(detail.point?.lat),
    lng: coord(detail.point?.lon),
    min_price: numOrNull(detail.unitPriceRange?.from),
    max_price: numOrNull(detail.unitPriceRange?.to),
    currency: "AED",
    area_unit: "sqft",
    min_size: numOrNull(detail.unitAreaRange?.from),
    max_size: numOrNull(detail.unitAreaRange?.to),
    sale_status: typeof detail.status === "string" ? detail.status : null,
    status: null,
    completion_quarter: isoQuarter(detail.handover),
    completion_date: isoDatePart(detail.handover),
    completion_datetime: typeof detail.handover === "string" ? detail.handover : null,
    description: typeof detail.description === "string" ? detail.description : null,
    amenities: detail.amenities ?? null,
    finishes: detail.finishes ?? null,
    sale_types: detail.saleTypes ?? null,
    property_types: propertyTypes.length > 0 ? propertyTypes : null,
    ownership_type: typeof detail.ownershipType === "string" ? detail.ownershipType : null,
    service_charge: detail.serviceCharge != null ? String(detail.serviceCharge) : null,
    noc_fee: numOrNull(detail.noc),
    eoi_amount: numOrNull(detail.eoi),
    start_of_sales: typeof detail.startOfSales === "string" ? detail.startOfSales : null,
    cover_image_url: Array.isArray(detail.images) && detail.images.length > 0 ? detail.images[0] : null,
    raw: detail as unknown as Record<string, unknown>,
    synced_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase
    .from("geniemap_projects")
    .select("overrides")
    .eq("id", detail.id)
    .maybeSingle();

  const merged = { ...row, ...((existing?.overrides as Record<string, unknown>) ?? {}) };
  const { error } = await supabase.from("geniemap_projects").upsert(merged, { onConflict: "id" });
  if (error) throw new Error(`geniemap_projects upsert failed: ${error.message}`);
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/lib/sync/geniemap/upsertGeniemapProject.ts
git commit -m "feat(geniemap): project detail mapper + upsert"
```

---

## Task 9: GenieMap asset registration

**Files:**
- Create: `src/lib/sync/geniemap/upsertGeniemapAssets.ts`

**Interfaces:**
- Consumes: `GeniemapProject` (Task 3), `AssetKind` from `s3/keys`.
- Produces: `upsertGeniemapAssets(supabase, detail: GeniemapProject): Promise<number>` — inserts `image` rows for `images[]` and `brochure` rows for `documents[]` into `geniemap_project_assets`, deduped by `(project_id, source_hash)`.

- [ ] **Step 1: Write the asset registrar**

Create `src/lib/sync/geniemap/upsertGeniemapAssets.ts`:

```ts
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeniemapProject } from "@/lib/geniemap/types";
import type { AssetKind } from "@/lib/s3/keys";

/**
 * Register every asset URL in a GenieMap project payload. images[] → image,
 * documents[] → brochure. Existing rows (same project_id + source_hash) are
 * left untouched (ignoreDuplicates) so stored files are not re-downloaded.
 */
export async function upsertGeniemapAssets(
  supabase: SupabaseClient,
  detail: GeniemapProject,
): Promise<number> {
  const rows: Array<{
    project_id: number;
    kind: AssetKind;
    source_url: string;
    source_hash: string;
    filename: string | null;
    position: number;
  }> = [];

  const groups: Array<[AssetKind, string[]]> = [
    ["image", Array.isArray(detail.images) ? detail.images : []],
    ["brochure", Array.isArray(detail.documents) ? detail.documents : []],
  ];

  for (const [kind, urls] of groups) {
    urls.forEach((url, idx) => {
      if (typeof url !== "string" || url.length === 0) return;
      rows.push({
        project_id: detail.id,
        kind,
        source_url: url,
        source_hash: createHash("sha256").update(url).digest("hex"),
        filename: null,
        position: idx,
      });
    });
  }

  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from("geniemap_project_assets")
    .upsert(rows, { onConflict: "project_id,source_hash", ignoreDuplicates: true });
  if (error) throw new Error(`geniemap_project_assets upsert failed: ${error.message}`);

  return rows.length;
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add src/lib/sync/geniemap/upsertGeniemapAssets.ts
git commit -m "feat(geniemap): asset URL registration"
```

---

## Task 10: GenieMap orchestrator + assets-retry runner

**Files:**
- Create: `src/lib/sync/geniemap/runGeniemapSync.ts`
- Create: `src/lib/sync/geniemap/runGeniemapAssetsSync.ts`

**Interfaces:**
- Consumes: `listProjects`/`getProject`/`GeniemapApiError` (Task 4), `syncGeniemapDevelopers` (7), `upsertGeniemapProject` (8), `upsertGeniemapAssets` (9), `geniemapAssetSource` (6), `downloadPendingAssets` (5), `SyncLogger`, `createSupabaseServiceClient`.
- Produces:
  - `runGeniemapSync(options?: { projectIds?: number[]; triggeredBy?: string | null; projectConcurrency?: number }): Promise<{ runId: number; projectsAttempted: number; projectsUpserted: number; assetsQueued: number; assetsAttempted: number; errors: number }>`
  - `runGeniemapAssetsSync(options?: { triggeredBy?: string | null; projectIds?: number[]; retryFailed?: boolean }): Promise<{ runId: number; attempted: number; stored: number; stillFailed: number; errors: number }>`
- `sync_runs.kind` values: `geniemap_full`, `geniemap_single`, `geniemap_assets_retry`.

- [ ] **Step 1: Write the orchestrator**

Create `src/lib/sync/geniemap/runGeniemapSync.ts`:

```ts
import pLimit from "p-limit";
import { getProject, listProjects, GeniemapApiError } from "@/lib/geniemap/client";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "@/lib/sync/downloadAssets";
import { SyncLogger } from "@/lib/sync/logger";
import { geniemapAssetSource } from "./geniemapMeta";
import { syncGeniemapDevelopers } from "./syncGeniemapDevelopers";
import { upsertGeniemapAssets } from "./upsertGeniemapAssets";
import { upsertGeniemapProject } from "./upsertGeniemapProject";

export interface RunGeniemapSyncResult {
  runId: number;
  projectsAttempted: number;
  projectsUpserted: number;
  assetsQueued: number;
  assetsAttempted: number;
  errors: number;
}

export async function runGeniemapSync(
  options: {
    projectIds?: number[];
    triggeredBy?: string | null;
    projectConcurrency?: number;
  } = {},
): Promise<RunGeniemapSyncResult> {
  const supabase = createSupabaseServiceClient();
  const targeted = options.projectIds && options.projectIds.length > 0;

  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: targeted ? "geniemap_single" : "geniemap_full",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats = {
    developers_synced: 0,
    projects_attempted: 0,
    projects_upserted: 0,
    assets_queued: 0,
    assets_attempted: 0,
    errors: 0,
  };

  try {
    // 1. Developers first (full runs only). GenieMap projects embed the
    //    developer object, so there is no name→id map to build.
    if (!targeted) {
      try {
        stats.developers_synced = await syncGeniemapDevelopers(supabase, logger);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await logger.warn(`geniemap developers sync failed (continuing): ${msg}`);
      }
    }

    // 2. Determine the project id set.
    let ids: number[];
    if (targeted) {
      ids = options.projectIds!;
      await logger.info(`targeted geniemap sync for ${ids.length} project(s)`);
    } else {
      const pageSize = 1000;
      const collected: number[] = [];
      let offset = 0;
      for (let i = 0; i < 1000; i++) {
        const page = await listProjects({ limit: pageSize, offset });
        if (page.length === 0) break;
        collected.push(...page.map((p) => p.id));
        if (page.length < pageSize) break;
        offset += page.length;
      }
      ids = [...new Set(collected)];
      await logger.info(`paginated geniemap list → ${ids.length} project id(s)`);
    }

    // 3. Per-project detail → upsert → register assets.
    const limit = pLimit(options.projectConcurrency ?? 3);
    await Promise.all(
      ids.map((id) =>
        limit(async () => {
          stats.projects_attempted++;
          try {
            const detail = await getProject(id);
            await upsertGeniemapProject(supabase, detail);
            stats.assets_queued += await upsertGeniemapAssets(supabase, detail);
            stats.projects_upserted++;
            if (stats.projects_upserted % 25 === 0) {
              await logger.info(`progress: ${stats.projects_upserted}/${ids.length}`);
            }
          } catch (err) {
            stats.errors++;
            const msg =
              err instanceof GeniemapApiError
                ? `geniemap ${err.status}`
                : err instanceof Error
                  ? err.message
                  : String(err);
            await logger.error(`geniemap project ${id} failed: ${msg}`);
          }
        }),
      ),
    );

    // 4. Drain the GenieMap asset queue into S3 (retry failed rows too).
    const { attempted } = await downloadPendingAssets(supabase, logger, {
      projectIds: options.projectIds ?? null,
      retryFailed: true,
      concurrency: 3,
      source: geniemapAssetSource,
    });
    stats.assets_attempted = attempted;

    // 5. Finalize.
    const { count: failedCount } = await supabase
      .from("geniemap_project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed");
    const status = stats.errors > 0 || (failedCount ?? 0) > 0 ? "partial" : "succeeded";

    await supabase
      .from("sync_runs")
      .update({ status, stats, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);

    return {
      runId: runRow.id,
      projectsAttempted: stats.projects_attempted,
      projectsUpserted: stats.projects_upserted,
      assetsQueued: stats.assets_queued,
      assetsAttempted: stats.assets_attempted,
      errors: stats.errors,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logger.error(`fatal: ${msg}`);
    await supabase
      .from("sync_runs")
      .update({ status: "failed", stats, error: msg, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);
    throw err;
  }
}
```

- [ ] **Step 2: Write the assets-retry runner**

Create `src/lib/sync/geniemap/runGeniemapAssetsSync.ts`:

```ts
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "@/lib/sync/downloadAssets";
import { SyncLogger } from "@/lib/sync/logger";
import { geniemapAssetSource } from "./geniemapMeta";

export interface RunGeniemapAssetsSyncResult {
  runId: number;
  attempted: number;
  stored: number;
  stillFailed: number;
  errors: number;
}

export async function runGeniemapAssetsSync(
  options: { triggeredBy?: string | null; projectIds?: number[]; retryFailed?: boolean } = {},
): Promise<RunGeniemapAssetsSyncResult> {
  const supabase = createSupabaseServiceClient();

  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: "geniemap_assets_retry",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats: Record<string, number> = { attempted: 0, stored: 0, still_failed: 0, errors: 0 };

  try {
    const { attempted } = await downloadPendingAssets(supabase, logger, {
      projectIds: options.projectIds ?? null,
      retryFailed: options.retryFailed ?? true,
      source: geniemapAssetSource,
    });
    stats.attempted = attempted;

    let storedQ = supabase
      .from("geniemap_project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "stored");
    let failedQ = supabase
      .from("geniemap_project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed");
    if (options.projectIds && options.projectIds.length > 0) {
      storedQ = storedQ.in("project_id", options.projectIds);
      failedQ = failedQ.in("project_id", options.projectIds);
    }
    const [{ count: storedCount }, { count: failedCount }] = await Promise.all([storedQ, failedQ]);
    stats.stored = storedCount ?? 0;
    stats.still_failed = failedCount ?? 0;

    const status = (failedCount ?? 0) > 0 ? "partial" : "succeeded";
    await supabase
      .from("sync_runs")
      .update({ status, stats, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);

    return {
      runId: runRow.id,
      attempted,
      stored: stats.stored,
      stillFailed: stats.still_failed,
      errors: 0,
    };
  } catch (err) {
    stats.errors = 1;
    const msg = err instanceof Error ? err.message : String(err);
    await logger.error(`fatal: ${msg}`);
    await supabase
      .from("sync_runs")
      .update({ status: "failed", stats, error: msg, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);
    throw err;
  }
}
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: passes.

- [ ] **Step 4: Commit**

```bash
git add src/lib/sync/geniemap/runGeniemapSync.ts src/lib/sync/geniemap/runGeniemapAssetsSync.ts
git commit -m "feat(geniemap): sync orchestrator + assets-retry runner"
```

---

## Task 11: Wire the sync API route for GenieMap

**Files:**
- Modify: `src/app/api/sync/run/route.ts`

**Interfaces:**
- Consumes: `runGeniemapSync`, `runGeniemapAssetsSync` (Task 10).
- Produces: `POST /api/sync/run` now accepts `source?: "reelly" | "geniemap"` (default `reelly`). For `geniemap`: `kind "full"` (or targeted `projectIds`) → `runGeniemapSync`; `kind "assets"` → `runGeniemapAssetsSync`; `kind "assets_remaining"` → remaining-assets scan over `geniemap_project_assets` then `runGeniemapAssetsSync`.

- [ ] **Step 1: Add imports + `source` to the body schema**

In `src/app/api/sync/run/route.ts`, add imports at the top:

```ts
import { runGeniemapAssetsSync } from "@/lib/sync/geniemap/runGeniemapAssetsSync";
import { runGeniemapSync } from "@/lib/sync/geniemap/runGeniemapSync";
```

Extend `bodySchema`:

```ts
const bodySchema = z.object({
  projectIds: z.array(z.number()).optional(),
  kind: z.enum(["full", "developers", "assets", "assets_remaining"]).optional(),
  retryFailed: z.boolean().optional(),
  source: z.enum(["reelly", "geniemap"]).optional(),
});
```

- [ ] **Step 2: Parameterize the remaining-assets lookup by table**

Change `findProjectsWithRemainingAssets` to take a table name:

```ts
async function findProjectsWithRemainingAssets(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  assetsTable = "project_assets",
): Promise<number[]> {
  const ids = new Set<number>();
  const PAGE = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await svc
      .from(assetsTable)
      .select("project_id")
      .in("status", ["pending", "failed"])
      .order("project_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`remaining-assets lookup failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const r of data) {
      if (typeof r.project_id === "number") ids.add(r.project_id);
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return Array.from(ids).sort((a, b) => a - b);
}
```

- [ ] **Step 3: Branch on source inside the `try`**

Replace the `try { switch (body.kind) { ... } }` block body so GenieMap is handled first:

```ts
  try {
    if (body.source === "geniemap") {
      switch (body.kind) {
        case "assets": {
          const result = await runGeniemapAssetsSync({
            triggeredBy: user.id,
            projectIds: body.projectIds,
            retryFailed: body.retryFailed ?? true,
          });
          return NextResponse.json(result);
        }
        case "assets_remaining": {
          const remainingIds =
            body.projectIds && body.projectIds.length > 0
              ? body.projectIds
              : await findProjectsWithRemainingAssets(svc, "geniemap_project_assets");
          if (remainingIds.length === 0) {
            return NextResponse.json({
              runId: null,
              attempted: 0,
              stored: 0,
              stillFailed: 0,
              errors: 0,
              message: "All GenieMap assets are already mirrored — nothing to do.",
            });
          }
          const result = await runGeniemapAssetsSync({
            triggeredBy: user.id,
            projectIds: remainingIds,
            retryFailed: body.retryFailed ?? true,
          });
          return NextResponse.json({ ...result, projectsTouched: remainingIds.length });
        }
        default: {
          // "full" or targeted projectIds
          const result = await runGeniemapSync({
            projectIds: body.projectIds,
            triggeredBy: user.id,
          });
          return NextResponse.json(result);
        }
      }
    }

    switch (body.kind) {
      // ...existing Reelly switch unchanged...
    }
  } catch (err) {
    // ...unchanged...
  }
```

(Leave the entire existing Reelly `switch (body.kind)` exactly as-is below the GenieMap block.)

- [ ] **Step 4: Typecheck + build**

Run: `npm run typecheck`
Expected: passes.
Run: `npm run build`
Expected: builds (route compiles).

- [ ] **Step 5: Integration test — targeted single-project GenieMap sync**

With the dev server able to reach Supabase + S3 + GenieMap (env set), sync one project by calling the runner directly through a scratch script (avoids needing an admin session):

```js
// scratch-run-one.mjs — run with: node --env-file=.env.local scratch-run-one.mjs
// (Next isn't involved; this exercises the orchestrator against real services.)
```

Simpler verification without wiring a Node loader for TS: after Task 14 wires the UI, do the end-to-end check there. For now, confirm the route returns 200 for a targeted call using `curl` with a valid admin cookie, OR defer the live run to Task 14's verification. Record which you did.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/sync/run/route.ts
git commit -m "feat(geniemap): dispatch sync route by source"
```

---

## Task 12: GenieMap asset serving routes

**Files:**
- Create: `src/app/api/geniemap-assets/[id]/presign/route.ts`
- Create: `src/app/api/geniemap-assets/[id]/open/route.ts`
- Create: `src/app/api/geniemap-assets/[id]/reupload/route.ts`

**Interfaces:**
- Consumes: `presignGetUrl` (`s3/client`), `downloadPendingAssets` + `geniemapAssetSource`, `SyncLogger`, Supabase server/service clients.
- Produces: `GET /api/geniemap-assets/[id]/presign` (→ `{ url }` or 409), `GET .../open` (302 redirect), `POST .../reupload` (re-queues one asset).

- [ ] **Step 1: presign route**

Create `src/app/api/geniemap-assets/[id]/presign/route.ts` (same as the Reelly presign route but reading `geniemap_project_assets`):

```ts
import { NextResponse } from "next/server";
import { presignGetUrl } from "@/lib/s3/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabase
    .from("geniemap_project_assets")
    .select("s3_key, status")
    .eq("id", id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!data.s3_key) {
    return NextResponse.json(
      { error: `asset is ${data.status ?? "not stored"}`, status: data.status ?? null },
      { status: 409 },
    );
  }
  const url = await presignGetUrl(data.s3_key);
  return NextResponse.json({ url });
}
```

- [ ] **Step 2: open route**

Create `src/app/api/geniemap-assets/[id]/open/route.ts` (identical logic to the Reelly open route, reading `geniemap_project_assets`):

```ts
import { NextResponse } from "next/server";
import { presignGetUrl } from "@/lib/s3/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function resolveContentType(mime: string | null, kind: string, key: string): string | undefined {
  if (mime && !mime.includes("octet-stream") && !mime.includes("text/html")) return mime;
  const k = key.toLowerCase();
  if (k.endsWith(".pdf")) return "application/pdf";
  if (k.endsWith(".jpg") || k.endsWith(".jpeg")) return "image/jpeg";
  if (k.endsWith(".png")) return "image/png";
  if (k.endsWith(".webp")) return "image/webp";
  if (k.endsWith(".svg")) return "image/svg+xml";
  if (kind === "brochure" || kind === "floor_plan") return "application/pdf";
  return undefined;
}

function filenameFor(kind: string, id: string, filename: string | null, contentType: string | undefined): string {
  const ext =
    contentType === "application/pdf" ? ".pdf" :
    contentType === "image/jpeg" ? ".jpg" :
    contentType === "image/png" ? ".png" :
    contentType === "image/webp" ? ".webp" :
    contentType === "image/svg+xml" ? ".svg" : "";
  const base = filename && filename.length > 0 ? filename.replace(/\.[a-z0-9]{2,5}$/i, "") : `${kind}-${id}`;
  return `${base.replace(/[^\w.\- ]+/g, "_")}${ext}`;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabase
    .from("geniemap_project_assets")
    .select("s3_key, status, mime_type, filename, kind")
    .eq("id", id)
    .maybeSingle();
  if (error || !data?.s3_key) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (data.status !== "stored") {
    return NextResponse.json({ error: `asset is ${data.status}` }, { status: 409 });
  }

  const contentType = resolveContentType(data.mime_type, data.kind, data.s3_key);
  const niceName = filenameFor(data.kind, id, data.filename, contentType);
  const url = await presignGetUrl(data.s3_key, {
    responseContentType: contentType,
    responseContentDisposition: `inline; filename="${niceName}"`,
  });
  return NextResponse.redirect(url, { status: 302 });
}
```

- [ ] **Step 3: reupload route**

Create `src/app/api/geniemap-assets/[id]/reupload/route.ts` (mirrors the Reelly reupload route but on `geniemap_project_assets` + the GenieMap asset source):

```ts
import { NextResponse } from "next/server";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "@/lib/sync/downloadAssets";
import { geniemapAssetSource } from "@/lib/sync/geniemap/geniemapMeta";
import { SyncLogger } from "@/lib/sync/logger";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const svc = createSupabaseServiceClient();

  const { data: asset, error } = await svc
    .from("geniemap_project_assets")
    .update({ status: "pending", error: null })
    .eq("id", id)
    .select("id, project_id")
    .maybeSingle();
  if (error || !asset) return NextResponse.json({ error: "not found" }, { status: 404 });

  const { data: run } = await svc
    .from("sync_runs")
    .insert({ kind: "geniemap_assets_only", triggered_by: user.id, status: "running" })
    .select("id")
    .single();
  const logger = new SyncLogger(svc, run!.id);

  const result = await downloadPendingAssets(svc, logger, {
    projectIds: [asset.project_id],
    source: geniemapAssetSource,
  });

  await svc
    .from("sync_runs")
    .update({
      status: "succeeded",
      stats: { assets_attempted: result.attempted },
      finished_at: new Date().toISOString(),
    })
    .eq("id", run!.id);

  const { data: refreshed } = await svc
    .from("geniemap_project_assets")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  return NextResponse.json({ asset: refreshed });
}
```

- [ ] **Step 4: Typecheck + build**

Run: `npm run typecheck`
Expected: passes.
Run: `npm run build`
Expected: builds (three new routes compile).

- [ ] **Step 5: Commit**

```bash
git add src/app/api/geniemap-assets
git commit -m "feat(geniemap): asset presign/open/reupload routes"
```

---

## Task 13: Parameterize asset UI components + add nav

**Files:**
- Modify: `src/components/projects/asset-thumbs.tsx`
- Modify: `src/components/projects/asset-rail.tsx`
- Modify: `src/components/admin/admin-nav.tsx`
- Modify: `src/app/(admin)/layout.tsx`

**Interfaces:**
- Produces:
  - `AssetThumbs` / `AssetRail` accept optional `presignBase?: string` (default `/api/assets`); Reelly callers unchanged.
  - `AdminNav` `IconKey` union gains `"map"` → `MapPin` icon.
  - Layout nav includes `{ href: "/geniemap", label: "GenieMap", icon: "map" }` for all members.

- [ ] **Step 1: `presignBase` on `asset-thumbs.tsx`**

In `src/components/projects/asset-thumbs.tsx`, thread a `presignBase` prop (default `/api/assets`) from `AssetThumbs` into each `Thumb`, and use it in the presign fetch:

```tsx
export function AssetThumbs({
  assets,
  empty,
  presignBase = "/api/assets",
}: {
  assets: Asset[];
  empty: string;
  presignBase?: string;
}) {
  if (assets.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {assets.map((a) => (
        <Thumb key={a.id} asset={a} presignBase={presignBase} />
      ))}
    </div>
  );
}

function Thumb({ asset, presignBase }: { asset: Asset; presignBase: string }) {
  // ...unchanged, except the fetch line:
  //   const res = await fetch(`${presignBase}/${asset.id}/presign`);
}
```

Change the fetch on line 41 from `fetch(`/api/assets/${asset.id}/presign`)` to `fetch(`${presignBase}/${asset.id}/presign`)`.

- [ ] **Step 2: `presignBase` on `asset-rail.tsx`**

In `src/components/projects/asset-rail.tsx`, do the analogous change:

```tsx
export function AssetRail({
  assets,
  limit = 9,
  presignBase = "/api/assets",
}: {
  assets: Asset[];
  limit?: number;
  presignBase?: string;
}) {
  if (assets.length === 0) {
    return <p className="text-sm text-muted-foreground">No images yet.</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      {assets.slice(0, limit).map((a) => (
        <RailThumb key={a.id} asset={a} presignBase={presignBase} />
      ))}
    </div>
  );
}

function RailThumb({ asset, presignBase }: { asset: Asset; presignBase: string }) {
  // ...unchanged, except the fetch on line 34:
  //   const res = await fetch(`${presignBase}/${asset.id}/presign`);
}
```

- [ ] **Step 3: Add the `map` icon to `admin-nav.tsx`**

In `src/components/admin/admin-nav.tsx`:

```tsx
import { Building2, Home, Map, RefreshCw, Shield, Users, type LucideIcon } from "lucide-react";

type IconKey = "home" | "building" | "users" | "refresh" | "shield" | "map";

const icons: Record<IconKey, LucideIcon> = {
  home: Home,
  building: Building2,
  users: Users,
  refresh: RefreshCw,
  shield: Shield,
  map: Map,
};
```

- [ ] **Step 4: Add the nav item in `layout.tsx`**

In `src/app/(admin)/layout.tsx`, extend the `icon` union in the `nav` type annotation (line 17) to include `"map"`, and add the GenieMap entry right after the Projects item so it's visible to all members:

```tsx
  const nav: Array<{ href: string; label: string; icon: "home" | "building" | "users" | "refresh" | "shield" | "map" }> = [
    { href: "/dashboard", label: "Dashboard", icon: "home" },
    { href: "/projects", label: "Projects", icon: "building" },
    { href: "/geniemap", label: "GenieMap", icon: "map" },
    { href: "/developers", label: "Developers", icon: "users" },
  ];
```

- [ ] **Step 5: Typecheck + build**

Run: `npm run typecheck`
Expected: passes.
Run: `npm run build`
Expected: builds.

- [ ] **Step 6: Commit**

```bash
git add src/components/projects/asset-thumbs.tsx src/components/projects/asset-rail.tsx src/components/admin/admin-nav.tsx src/app/(admin)/layout.tsx
git commit -m "feat(geniemap): parameterize asset UI + add nav entry"
```

---

## Task 14: GenieMap browsing pages + sync controls (end-to-end)

**Files:**
- Create: `src/components/geniemap/geniemap-project-card.tsx`
- Create: `src/components/geniemap/geniemap-resync-button.tsx`
- Create: `src/components/geniemap/geniemap-sync-buttons.tsx`
- Create: `src/app/(admin)/geniemap/page.tsx`
- Create: `src/app/(admin)/geniemap/[id]/page.tsx`
- Modify: `src/app/(admin)/sync/page.tsx`

**Interfaces:**
- Consumes: `requireMember` (`@/lib/auth`), `AssetThumbs`/`AssetRail` with `presignBase="/api/geniemap-assets"`, `PageHeader`, `Card`, `Badge`/`StatusBadge`, `Button`.
- Produces: `/geniemap` (list), `/geniemap/[id]` (detail), and GenieMap controls on `/sync`.

- [ ] **Step 1: GenieMap project card**

Create `src/components/geniemap/geniemap-project-card.tsx` (card-view tile; developer name/logo come from a lookup map, like the Reelly card but without `raw`/payment-plan logic):

```tsx
import Link from "next/link";

interface GeniemapCardData {
  id: number;
  name: string;
  country: string | null;
  city: string | null;
  district: string | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  sale_status: string | null;
  is_published: boolean;
  cover_image_url: string | null;
  completion_quarter: string | null;
  developer_id: number | null;
}

export interface GeniemapDeveloperLookup {
  id: number;
  name: string;
  logo_url: string | null;
  logo_s3_url: string | null;
}

export function GeniemapProjectCard({
  project,
  developers,
}: {
  project: GeniemapCardData;
  developers: Map<number, GeniemapDeveloperLookup>;
}) {
  const dev = developers.get(project.developer_id ?? -1);
  const location = project.district ?? project.city ?? project.country ?? null;
  const priceFrom =
    project.min_price != null
      ? `${Number(project.min_price).toLocaleString("en-US")} ${project.currency ?? "AED"}`
      : "—";
  const initials =
    project.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "—";
  const logo = dev?.logo_url ?? dev?.logo_s3_url ?? null;

  return (
    <Link
      href={`/geniemap/${project.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-all hover:border-brand-gold-500/60"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted/40">
        {project.cover_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={project.cover_image_url}
            alt={project.name}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center font-serif text-3xl text-muted-foreground/40">
            {initials}
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {project.sale_status && (
            <span className="rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
              {project.sale_status.replaceAll("_", " ")}
            </span>
          )}
          {project.completion_quarter && (
            <span className="rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
              {project.completion_quarter}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="relative z-10 -mt-9 mb-3 flex h-11 w-11 items-center justify-center rounded-md border border-border/70 bg-card shadow-sm">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-8 w-8 object-contain" />
          ) : (
            <span className="font-serif text-xs font-medium text-[hsl(var(--brand-gold-600))]">{initials}</span>
          )}
        </div>
        <h3 className="font-serif text-lg font-medium leading-snug text-foreground">{project.name}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {location && <span>{location}</span>}
          {location && dev?.name && <span> · </span>}
          {dev?.name && (
            <>by <span className="text-foreground/80">{dev.name}</span></>
          )}
        </p>
        <hr className="my-4 border-border/60" />
        <div className="mt-auto">
          <div className="col-label">Price from</div>
          <div className="numeric mt-1 text-lg tabular-nums text-foreground">{priceFrom}</div>
        </div>
      </div>
    </Link>
  );
}
```

- [ ] **Step 2: GenieMap resync button**

Create `src/components/geniemap/geniemap-resync-button.tsx`:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function GeniemapResyncButton({ projectId }: { projectId: number }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function run() {
    setLoading(true);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "geniemap", projectIds: [projectId] }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`Sync failed: ${err.error ?? res.statusText}`);
      }
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" onClick={run} disabled={loading}>
      {loading ? "Resyncing…" : "Resync from GenieMap"}
    </Button>
  );
}
```

- [ ] **Step 3: GenieMap sync buttons (Sync page)**

Create `src/components/geniemap/geniemap-sync-buttons.tsx`:

```tsx
"use client";

import { Download, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function GeniemapSyncButtons() {
  const router = useRouter();
  const [loading, setLoading] = useState<null | "full" | "assets_remaining">(null);

  async function run(kind: "full" | "assets_remaining", confirmMsg: string) {
    if (!confirm(confirmMsg)) return;
    setLoading(kind);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "geniemap", kind, retryFailed: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`GenieMap sync failed: ${json.error ?? res.statusText}`);
        return;
      }
      if (json.message) alert(json.message);
      router.refresh();
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="flex flex-col items-stretch gap-2">
      <Button
        onClick={() =>
          run(
            "full",
            "Sync everything from GenieMap?\n\nFetches all developers and ~2,600 projects, then downloads their images and brochures to S3. The first run can take a while.",
          )
        }
        disabled={loading !== null}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loading === "full" ? "animate-spin" : ""}`} />
        {loading === "full" ? "Syncing…" : "Sync GenieMap"}
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          run(
            "assets_remaining",
            "Download remaining GenieMap assets?\n\nRe-runs only projects whose files are still pending or failed. No API call to GenieMap projects is made.",
          )
        }
        disabled={loading !== null}
      >
        <Download className={`h-3.5 w-3.5 ${loading === "assets_remaining" ? "animate-pulse" : ""}`} />
        {loading === "assets_remaining" ? "Syncing…" : "GenieMap remaining assets"}
      </Button>
    </div>
  );
}
```

- [ ] **Step 4: Mount the buttons on the Sync page**

In `src/app/(admin)/sync/page.tsx`, import and render the GenieMap buttons alongside the Reelly ones in the `PageHeader` `actions`:

```tsx
import { GeniemapSyncButtons } from "@/components/geniemap/geniemap-sync-buttons";
// ...
        actions={
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex flex-col items-stretch gap-2">
              <SyncAllButton />
              <SyncRemainingAssetsButton />
            </div>
            <div className="flex flex-col items-stretch gap-2 border-l border-border/60 pl-4">
              <GeniemapSyncButtons />
            </div>
          </div>
        }
```

(The existing `SyncPanel` history table below already lists all `sync_runs` rows, so GenieMap runs — kinds `geniemap_full`/`geniemap_single`/`geniemap_assets_retry` — appear there automatically. Its three Reelly "action cards" filter on `startsWith("project"|"developer"|"asset")`, none of which match `geniemap_*`, so there is no cross-source mislabeling.)

- [ ] **Step 5: GenieMap list page**

Create `src/app/(admin)/geniemap/page.tsx` (mirrors the Reelly list; reads `geniemap_projects` + a `geniemap_developers` lookup for card view; search by name, sale-status filter, list/card views, pagination):

```tsx
import { ChevronRight, LayoutGrid, List, Search } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { GeniemapProjectCard, type GeniemapDeveloperLookup } from "@/components/geniemap/geniemap-project-card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { requireMember } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface PageProps {
  searchParams: Promise<{ q?: string; status?: string; page?: string; view?: string }>;
}

const PAGE_SIZE = 25;

const FILTERS: Array<{ label: string; value: string }> = [
  { label: "All statuses", value: "" },
  { label: "Available", value: "available" },
  { label: "Launch", value: "launch" },
  { label: "Sold out", value: "sold_out" },
];

export default async function GeniemapPage({ searchParams }: PageProps) {
  const { supabase } = await requireMember();
  const { q, status, page, view: rawView } = await searchParams;
  const view = rawView === "card" ? "card" : "list";
  const pageNum = Math.max(1, Number(page ?? 1));
  const from = (pageNum - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const baseSelect =
    "id, name, country, city, district, min_price, max_price, currency, sale_status, is_published, synced_at";
  const cardExtras = ", cover_image_url, completion_quarter, developer_id";
  const selectCols = view === "card" ? baseSelect + cardExtras : baseSelect;

  let query = supabase
    .from("geniemap_projects")
    .select(selectCols, { count: "exact" })
    .order("synced_at", { ascending: false })
    .range(from, to);
  if (q) query = query.ilike("name", `%${q}%`);
  if (status) query = query.eq("sale_status", status);

  const { data, count } = await query;
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeLabel = total === 0 ? "0" : `${from + 1}–${Math.min(from + PAGE_SIZE, total)}`;

  const developers = new Map<number, GeniemapDeveloperLookup>();
  if (view === "card" && data) {
    const ids = Array.from(
      new Set(
        (data as unknown as Array<{ developer_id: number | null }>)
          .map((r) => r.developer_id)
          .filter((x): x is number => x != null),
      ),
    );
    if (ids.length > 0) {
      const { data: devs } = await supabase
        .from("geniemap_developers")
        .select("id, name, logo_url, logo_s3_url")
        .in("id", ids);
      for (const d of devs ?? []) developers.set(d.id, d as GeniemapDeveloperLookup);
    }
  }

  const viewToggleHref = (v: "list" | "card") => ({
    pathname: "/geniemap",
    query: { q, status, view: v, page: pageNum === 1 ? undefined : pageNum },
  });

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow="Portfolio"
        title="GenieMap"
        description={`${total.toLocaleString()} projects — synced from GenieMap, mirrored to our asset library.`}
      />

      <form className="mb-6 flex flex-wrap items-center gap-3" method="get">
        <input type="hidden" name="view" value={view} />
        <label className="relative">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search by name"
            className="h-10 w-80 rounded-md border border-border bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
        <div className="flex h-10 items-center rounded-md border border-border bg-card p-0.5">
          <Link href={viewToggleHref("list")} aria-label="List view" className={cn("flex h-9 w-9 items-center justify-center rounded", view === "list" ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
            <List className="h-4 w-4" />
          </Link>
          <Link href={viewToggleHref("card")} aria-label="Card view" className={cn("flex h-9 w-9 items-center justify-center rounded", view === "card" ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
            <LayoutGrid className="h-4 w-4" />
          </Link>
        </div>
        <div className="flex items-center gap-1">
          {FILTERS.map((f) => {
            const active = (status ?? "") === f.value;
            return (
              <Link key={f.label} href={{ pathname: "/geniemap", query: { q, status: f.value || undefined, view } }} className={cn("rounded-md px-3 py-1.5 text-sm", active ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
                {f.label}
              </Link>
            );
          })}
        </div>
        <div className="ml-auto text-xs text-muted-foreground">
          Showing <span className="text-foreground">{rangeLabel}</span> of <span className="text-foreground">{total.toLocaleString()}</span>
        </div>
      </form>

      {view === "card" ? (
        data && data.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {(data as unknown as Parameters<typeof GeniemapProjectCard>[0]["project"][]).map((p) => (
              <GeniemapProjectCard key={p.id} project={p} developers={developers} />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-border/70 bg-card p-12 text-center text-sm text-muted-foreground">
            No GenieMap projects yet. Trigger a sync from the Sync page.
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/70 text-left [&>th]:px-5 [&>th]:py-3">
                <th className="col-label">Project</th>
                <th className="col-label">Location</th>
                <th className="col-label">Price range</th>
                <th className="col-label">Sale status</th>
                <th className="col-label">Published</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {(data as Array<{
                id: number; name: string; country: string | null; city: string | null; district: string | null;
                min_price: number | null; max_price: number | null; currency: string | null;
                sale_status: string | null; is_published: boolean;
              }> | null)?.map((p) => {
                const priceLabel =
                  p.min_price != null
                    ? `${p.currency ?? "AED"} ${Number(p.min_price).toLocaleString()}${p.max_price ? ` – ${Number(p.max_price).toLocaleString()}` : ""}`
                    : "—";
                const initials = p.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
                return (
                  <tr key={p.id} className="group border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40">
                    <td className="px-5 py-4">
                      <Link href={`/geniemap/${p.id}`} className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-gold-500/15 font-serif text-xs font-medium text-[hsl(var(--brand-gold-600))]">
                          {initials || "—"}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{p.name}</div>
                          <div className="text-[11px] text-muted-foreground">ID #{p.id}</div>
                        </div>
                      </Link>
                    </td>
                    <td className="px-5 py-4 text-sm text-muted-foreground">
                      {[p.district, p.city, p.country].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td className="px-5 py-4 tabular-nums text-foreground">{priceLabel}</td>
                    <td className="px-5 py-4">
                      {p.sale_status ? <Badge variant="outline" className="capitalize">{p.sale_status.replaceAll("_", " ")}</Badge> : "—"}
                    </td>
                    <td className="px-5 py-4">
                      {p.is_published ? <StatusBadge tone="live">Live</StatusBadge> : <StatusBadge tone="draft">Draft</StatusBadge>}
                    </td>
                    <td className="px-5 py-4 pr-5 text-right">
                      <Link href={`/geniemap/${p.id}`} className="inline-flex h-6 w-6 items-center justify-center text-muted-foreground group-hover:text-[hsl(var(--brand-gold-600))]" aria-label={`Open ${p.name}`}>
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {(!data || data.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-sm text-muted-foreground">
                    No GenieMap projects yet. Trigger a sync from the Sync page.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="mt-6 flex items-center justify-between text-sm">
          <div className="text-xs text-muted-foreground">
            Page <span className="text-foreground">{pageNum}</span> of <span className="text-foreground">{pageCount}</span>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(0, 10).map((n) => (
              <Link key={n} href={{ pathname: "/geniemap", query: { q, status, view, page: n } }} className={cn("min-w-9 rounded-md px-3 py-1.5 text-center", n === pageNum ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
                {n}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 6: GenieMap detail page**

Create `src/app/(admin)/geniemap/[id]/page.tsx` (structured fields + gallery/brochures via `geniemap_project_assets`, served through `/api/geniemap-assets`):

```tsx
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssetRail } from "@/components/projects/asset-rail";
import { AssetThumbs } from "@/components/projects/asset-thumbs";
import { GeniemapResyncButton } from "@/components/geniemap/geniemap-resync-button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireMember } from "@/lib/auth";

interface PageProps {
  params: Promise<{ id: string }>;
}

const PRESIGN_BASE = "/api/geniemap-assets";

export default async function GeniemapDetailPage({ params }: PageProps) {
  const { supabase, role } = await requireMember();
  const { id } = await params;

  const [{ data: project }, { data: assets }] = await Promise.all([
    supabase.from("geniemap_projects").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("geniemap_project_assets")
      .select("id, kind, s3_key, s3_url, status, filename, mime_type")
      .eq("project_id", id)
      .order("kind")
      .order("position"),
  ]);
  if (!project) notFound();

  let developer: { name: string; logo_url: string | null; logo_s3_url: string | null; site: string | null } | null = null;
  if (project.developer_id != null) {
    const { data: dev } = await supabase
      .from("geniemap_developers")
      .select("name, logo_url, logo_s3_url, site")
      .eq("id", project.developer_id)
      .maybeSingle();
    developer = (dev as typeof developer) ?? null;
  }

  const images = (assets ?? []).filter((a) => a.kind === "image");
  const brochures = (assets ?? []).filter((a) => a.kind === "brochure");
  const amenities: Array<{ id?: number; name?: string; code?: string }> = Array.isArray(project.amenities) ? project.amenities : [];
  const propertyTypes: string[] = Array.isArray(project.property_types) ? project.property_types : [];
  const locationParts = [project.district, project.city, project.country].filter(Boolean);

  const priceRange =
    project.min_price != null
      ? `${project.currency ?? "AED"} ${Number(project.min_price).toLocaleString()}${project.max_price ? ` – ${Number(project.max_price).toLocaleString()}` : ""}`
      : "—";

  const facts: Array<[string, React.ReactNode]> = [
    ["Developer", developer?.name ?? "—"],
    ["Seller", project.seller_name ?? "—"],
    ["Location", locationParts.length > 0 ? locationParts.join(" · ") : "—"],
    ["Coordinates", project.lat != null && project.lng != null ? `${project.lat}, ${project.lng}` : "—"],
    ["Price", priceRange],
    ["Size", project.min_size != null ? `${Number(project.min_size).toLocaleString()} – ${Number(project.max_size ?? project.min_size).toLocaleString()} ${project.area_unit ?? ""}` : "—"],
    ["Sale status", project.sale_status ?? "—"],
    ["Handover (quarter)", project.completion_quarter ?? "—"],
    ["Handover (date)", project.completion_date ?? "—"],
    ["Ownership", project.ownership_type ?? "—"],
    ["Service charge", project.service_charge ?? "—"],
    ["NOC fee", project.noc_fee != null ? String(project.noc_fee) : "—"],
    ["Property types", propertyTypes.length > 0 ? propertyTypes.join(", ") : "—"],
  ];

  return (
    <div className="px-8 py-10">
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/geniemap" className="text-[hsl(var(--brand-gold-600))] hover:underline">GenieMap</Link>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-foreground">{project.name}</span>
      </div>

      <div className="mb-6 flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-1 items-start gap-5">
          {project.cover_image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={project.cover_image_url} alt="" className="h-28 w-44 shrink-0 rounded-md border border-border/70 object-cover shadow-sm" />
          )}
          <div className="min-w-0 flex-1">
            {(developer?.name || locationParts.length > 0) && (
              <span className="eyebrow">{[developer?.name, locationParts.slice(-2).join(", ")].filter(Boolean).join(" · ")}</span>
            )}
            <h1 className="page-title mt-3">{project.name}</h1>
            {project.description && (
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{project.description}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {propertyTypes.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
              {project.is_published ? <StatusBadge tone="live">Live</StatusBadge> : <StatusBadge tone="draft">Draft</StatusBadge>}
            </div>
          </div>
        </div>
        {role === "admin" && <GeniemapResyncButton projectId={project.id} />}
      </div>
      <hr className="rule-gold" />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle className="text-lg">Details</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt className="col-label">{k}</dt>
                    <dd className="mt-1 text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-lg">Gallery ({images.length})</CardTitle></CardHeader>
            <CardContent>
              <AssetThumbs assets={images} empty="No images yet. Run a resync to pull them." presignBase={PRESIGN_BASE} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-lg">Documents ({brochures.length})</CardTitle></CardHeader>
            <CardContent>
              {brochures.length === 0 ? (
                <p className="text-sm text-muted-foreground">No documents yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {brochures.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3">
                      <span className="truncate text-foreground">{b.filename ?? `document #${b.id}`}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant={b.status === "stored" ? "success" : b.status === "failed" ? "destructive" : "secondary"}>{b.status}</Badge>
                        {b.status === "stored" && (
                          <a href={`${PRESIGN_BASE}/${b.id}/open`} target="_blank" rel="noreferrer" className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline">Open</a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {amenities.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-lg">Amenities ({amenities.length})</CardTitle></CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {amenities.map((a, i) => (
                    <Badge key={a.id ?? i} variant="outline">{a.name ?? String(a.code ?? "—")}</Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-baseline justify-between">
                <span className="col-label">Assets</span>
                <span className="text-xs text-muted-foreground">{assets?.length ?? 0} mirrored</span>
              </div>
            </CardHeader>
            <CardContent>
              <AssetRail assets={images} limit={9} presignBase={PRESIGN_BASE} />
            </CardContent>
          </Card>

          {developer && (
            <Card>
              <CardHeader><span className="col-label">Developer</span></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex items-center gap-3">
                  {(developer.logo_url ?? developer.logo_s3_url) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={(developer.logo_url ?? developer.logo_s3_url)!} alt="" className="h-10 w-10 object-contain" />
                  )}
                  <div className="font-medium text-foreground">{developer.name}</div>
                </div>
                {developer.site && (
                  <a href={developer.site} target="_blank" rel="noreferrer" className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline">{developer.site}</a>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle className="text-lg">Raw payload</CardTitle></CardHeader>
            <CardContent>
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">show JSON</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted/50 p-3 text-[11px]">{JSON.stringify(project.raw, null, 2)}</pre>
              </details>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 7: Typecheck + build**

Run: `npm run typecheck`
Expected: passes.
Run: `npm run build`
Expected: builds; `/geniemap` and `/geniemap/[id]` appear in the route list.

- [ ] **Step 8: End-to-end live verification**

Start the app (`npm run dev`, env from `.env.local`), sign in as admin, then:
1. On `/sync`, click **Sync GenieMap** on a small scope first if possible — or run one project via the detail page after a full run. Watch the run appear in the history table and reach `succeeded`/`partial`.
2. Confirm `geniemap_projects` (~2,641), `geniemap_developers` (~571), and `geniemap_project_assets` rows exist (Supabase MCP `execute_sql`: `select count(*) from geniemap_projects;` etc.).
3. Confirm S3 has objects under the `geniemap/` prefix (e.g. via the detail page gallery rendering, which presigns from `geniemap_project_assets`).
4. Open `/geniemap` (list + card views, search, pagination) and a `/geniemap/[id]` detail page — gallery thumbnails and a document "Open" link must load (presign/open routes working).
5. Regression: run a Reelly single-project resync from a Reelly project page and confirm it still succeeds.

Record the counts and any failed-asset numbers; re-run **GenieMap remaining assets** until the failed count stops dropping (the queue self-heals across runs within the 300s route limit).

- [ ] **Step 9: Commit**

```bash
git add src/components/geniemap src/app/(admin)/geniemap src/app/(admin)/sync/page.tsx
git commit -m "feat(geniemap): browsing pages + sync controls"
```

---

## Self-Review

**1. Spec coverage:**
- New parallel tables → Task 1. ✓
- Env/auth → Task 2, 4. ✓
- Full project + developer sync, all assets to S3 → Tasks 6–11. ✓ ("everything" scope: images + documents + logos, no per-project cap.)
- S3 `geniemap/` prefix + no Reelly regression → Task 5 (keyPrefix), verified in Tasks 5/11/13 builds and Task 14 step 8.5. ✓
- Units excluded (403) → no task calls units; noted in Global Constraints. ✓
- Sync route `source` dispatch, status/reset unchanged → Task 11. ✓
- Asset serving routes → Task 12. ✓
- Nav + list + detail pages + sync controls → Tasks 13–14. ✓
- Ask Alpha must not read `geniemap_projects.raw` → no task wires Ask Alpha; stated in Global Constraints. ✓
- Logo idempotency improvement → Task 7. ✓

**2. Placeholder scan:** No "TBD"/"handle errors"/"similar to". Task 11 Step 5 explicitly offers two concrete verification paths and says to record which was used (not a placeholder — it's a real either/or because a live admin session may not be available mid-plan; the definitive live run is Task 14 Step 8). ✓

**3. Type consistency:** `AssetSourceConfig`/`ProjectMeta`/`loadProjectMetaMap` defined in Task 5, consumed in Tasks 6/10/12. `geniemapAssetSource` defined in Task 6, consumed in Tasks 10/12. `GeniemapProject`/`GeniemapDeveloper` defined in Task 3, consumed in Tasks 4/8/9. `GeniemapDeveloperLookup` defined in Task 14 Step 1, consumed in Step 5. `presignBase` prop added in Task 13, consumed in Task 14. Sync-run kinds (`geniemap_full`/`geniemap_single`/`geniemap_assets_retry`/`geniemap_assets_only`) are consistent between Tasks 10/12 and the UI note in Task 14. ✓
