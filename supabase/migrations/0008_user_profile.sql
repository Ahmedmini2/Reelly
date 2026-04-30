-- Extended user profile + role simplification.
--
-- Old role values: 'admin' | 'editor' | 'viewer'  (text, no constraint)
-- New role values: 'admin' | 'salesagent'         (text, with check constraint)
--
-- Migration:
--   admin  -> admin
--   editor -> salesagent
--   viewer -> salesagent
--   anything else / null -> salesagent

-- ============================================================
-- Profile fields
-- ============================================================
alter table profiles
  add column if not exists first_name text,
  add column if not exists last_name  text,
  add column if not exists phone      text,
  add column if not exists avatar_key text;     -- S3 key, presign on read

-- ============================================================
-- Role values
-- ============================================================
update profiles
  set role = case
    when role = 'admin' then 'admin'
    else 'salesagent'
  end;

-- Workspace owner is always admin. Idempotent — safe to re-run.
update profiles
  set role = 'admin'
  where lower(email) = 'ahmed.othman@allegiance.ae';

alter table profiles
  alter column role set default 'salesagent';

alter table profiles
  drop constraint if exists profiles_role_check;
alter table profiles
  add constraint profiles_role_check check (role in ('admin', 'salesagent'));

-- New users land as salesagent by default. The handle_new_user trigger inserts
-- (id, email) and lets the column default fill role.

-- ============================================================
-- Permission helpers
-- ============================================================
-- is_admin(): only literal admins (write-side gate)
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- is_member(): admin OR salesagent (read-side gate for shared catalogue tables)
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin', 'salesagent')
  );
$$;

-- ============================================================
-- RLS — split the catalogue tables: members read, admins write.
--   sync_runs / sync_run_logs stay admin-only.
--   profiles policy stays as-is (self read + admin write).
--   ask_alpha_* tables stay user-scoped (already per-user).
-- ============================================================
do $$
declare t text;
begin
  for t in select unnest(array['developers','projects','project_units','project_assets']) loop
    execute format('drop policy if exists %I_admin_all     on %I', t, t);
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

-- sync_runs / sync_run_logs: admin-only (no salesagent visibility)
do $$
declare t text;
begin
  for t in select unnest(array['sync_runs','sync_run_logs']) loop
    execute format('drop policy if exists %I_admin_all on %I', t, t);
    execute format('create policy %I_admin_all on %I for all using (is_admin()) with check (is_admin())', t, t);
  end loop;
end $$;
