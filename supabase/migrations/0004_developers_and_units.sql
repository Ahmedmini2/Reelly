-- Developer logo stored on our own S3
alter table developers add column if not exists logo_s3_bucket text;
alter table developers add column if not exists logo_s3_key    text;
alter table developers add column if not exists logo_s3_url    text;
alter table developers add column if not exists logo_mime_type text;
alter table developers add column if not exists description    text;
alter table developers add column if not exists website        text;

-- Richer unit columns (data now comes from /projects/{id}/units)
alter table project_units add column if not exists unit_number    text;
alter table project_units add column if not exists floor          numeric;
alter table project_units add column if not exists bathrooms      numeric;
alter table project_units add column if not exists view           text;
alter table project_units add column if not exists orientation    text;
alter table project_units add column if not exists status         text;
alter table project_units add column if not exists layout_id      bigint;
alter table project_units add column if not exists building_id    bigint;
alter table project_units add column if not exists currency       text;
alter table project_units add column if not exists area_unit      text;
alter table project_units add column if not exists plan_image_url text;
alter table project_units add column if not exists price          numeric;
