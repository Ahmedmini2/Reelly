-- Surface the rest of the /projects/{id} payload fields
alter table projects add column if not exists escrow_number          text;
alter table projects add column if not exists service_charge         text;
alter table projects add column if not exists furnishing             text;
alter table projects add column if not exists deposit_description    text;
alter table projects add column if not exists readiness_progress     numeric;
alter table projects add column if not exists marketing_brochure_url text;
alter table projects add column if not exists property_types         jsonb;
