-- Fields surfaced from the actual /projects/{id}/units response
alter table project_units add column if not exists price_per_area numeric;
alter table project_units add column if not exists size           numeric;
alter table project_units add column if not exists layout_name    text;
alter table project_units add column if not exists layout_type    text;
alter table project_units add column if not exists layout_images  jsonb;
alter table project_units add column if not exists modified_at    timestamptz;
