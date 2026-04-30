-- Run this file TOP-TO-BOTTOM in the Supabase SQL editor.
-- If the two ALTER TYPE statements fail with a transaction error,
-- highlight and run them on their own first, then the rest.

alter type asset_kind add value if not exists 'payment_plan';
alter type asset_kind add value if not exists 'other';

-- Extra location fields so we can display them without dipping into raw
alter table projects add column if not exists city    text;
alter table projects add column if not exists sector  text;
