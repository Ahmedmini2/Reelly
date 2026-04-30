-- Extra project fields surfaced from the Reelly payload

alter table projects add column if not exists cover_image_url         text;
alter table projects add column if not exists short_description       text;
alter table projects add column if not exists managing_company        text;
alter table projects add column if not exists brand                   text;
alter table projects add column if not exists construction_start_date date;
alter table projects add column if not exists construction_end_date   date;
alter table projects add column if not exists completion_datetime     timestamptz;
alter table projects add column if not exists units_count             integer;
alter table projects add column if not exists building_count          integer;
alter table projects add column if not exists is_partner_project      boolean;
