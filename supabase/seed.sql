-- Run AFTER you have created an auth user via Supabase dashboard.
-- Replace the email with your own admin email.
update profiles set role = 'admin' where email = 'you@example.com';
