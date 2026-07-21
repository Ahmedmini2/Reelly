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
