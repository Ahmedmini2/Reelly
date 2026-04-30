-- Allegiance CMS initial schema

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ============================================================
-- Profiles (mirrors auth.users, holds role)
-- ============================================================
create table if not exists profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text,
  role       text not null default 'viewer',  -- admin | editor | viewer
  created_at timestamptz not null default now()
);

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ============================================================
-- Developers
-- ============================================================
create table if not exists developers (
  id         bigint primary key,
  name       text not null,
  logo_url   text,
  raw        jsonb not null,
  synced_at  timestamptz not null default now()
);

-- ============================================================
-- Projects
-- ============================================================
create table if not exists projects (
  id                 bigint primary key,
  name               text not null,
  slug               text generated always as (lower(regexp_replace(coalesce(name,''), '\s+', '-', 'g'))) stored,
  developer_id       bigint references developers(id),
  country            text,
  region             text,
  district           text,
  lat                double precision,
  lng                double precision,
  min_price          numeric,
  max_price          numeric,
  currency           text,
  area_unit          text,
  min_size           numeric,
  max_size           numeric,
  sale_status        text,
  status             text,
  completion_quarter text,
  completion_date    date,
  has_escrow         boolean,
  post_handover     boolean,
  description        text,
  amenities          jsonb,
  overrides          jsonb not null default '{}'::jsonb,
  is_published       boolean not null default true,
  raw                jsonb not null,
  reelly_updated_at  timestamptz,
  synced_at          timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists projects_developer_idx on projects(developer_id);
create index if not exists projects_status_idx    on projects(status, sale_status);
create index if not exists projects_country_idx   on projects(country);
create index if not exists projects_name_trgm     on projects using gin (name gin_trgm_ops);

create or replace function touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists projects_touch_updated_at on projects;
create trigger projects_touch_updated_at before update on projects
  for each row execute function touch_updated_at();

-- ============================================================
-- Project units
-- ============================================================
create table if not exists project_units (
  id          bigserial primary key,
  project_id  bigint not null references projects(id) on delete cascade,
  reelly_id   bigint,
  unit_type   text,
  bedrooms    numeric,
  price_from  numeric,
  price_to    numeric,
  size_from   numeric,
  size_to     numeric,
  raw         jsonb not null,
  unique (project_id, reelly_id)
);

create index if not exists project_units_project_idx on project_units(project_id);

-- ============================================================
-- Project assets (brochures, floor plans, images)
-- ============================================================
do $$ begin
  create type asset_kind as enum ('brochure', 'floor_plan', 'image');
exception when duplicate_object then null; end $$;

do $$ begin
  create type asset_status as enum ('pending', 'downloading', 'stored', 'failed');
exception when duplicate_object then null; end $$;

create table if not exists project_assets (
  id             bigserial primary key,
  project_id     bigint not null references projects(id) on delete cascade,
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

create index if not exists project_assets_project_kind_idx on project_assets(project_id, kind, position);
create index if not exists project_assets_status_idx       on project_assets(status);

-- ============================================================
-- Sync runs + logs
-- ============================================================
do $$ begin
  create type sync_status as enum ('running', 'succeeded', 'failed', 'partial');
exception when duplicate_object then null; end $$;

create table if not exists sync_runs (
  id           bigserial primary key,
  kind         text not null,
  triggered_by uuid references auth.users(id),
  status       sync_status not null default 'running',
  stats        jsonb not null default '{}'::jsonb,
  error        text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);

create index if not exists sync_runs_started_idx on sync_runs(started_at desc);

create table if not exists sync_run_logs (
  id         bigserial primary key,
  run_id     bigint not null references sync_runs(id) on delete cascade,
  level      text not null,
  message    text not null,
  meta       jsonb,
  created_at timestamptz not null default now()
);

create index if not exists sync_run_logs_run_idx on sync_run_logs(run_id, id);

-- ============================================================
-- RLS
-- ============================================================
alter table profiles        enable row level security;
alter table developers      enable row level security;
alter table projects        enable row level security;
alter table project_units   enable row level security;
alter table project_assets  enable row level security;
alter table sync_runs       enable row level security;
alter table sync_run_logs   enable row level security;

-- Helper: is current user admin?
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','editor'));
$$;

-- profiles: user can read own row; admins can read/update all
drop policy if exists profiles_self_read on profiles;
create policy profiles_self_read on profiles for select
  using (auth.uid() = id or is_admin());

drop policy if exists profiles_admin_write on profiles;
create policy profiles_admin_write on profiles for all
  using (is_admin()) with check (is_admin());

-- CMS tables: admins/editors can read+write; nobody else
do $$
declare t text;
begin
  for t in select unnest(array['developers','projects','project_units','project_assets','sync_runs','sync_run_logs']) loop
    execute format('drop policy if exists %I_admin_all on %I', t, t);
    execute format('create policy %I_admin_all on %I for all using (is_admin()) with check (is_admin())', t, t);
  end loop;
end $$;
