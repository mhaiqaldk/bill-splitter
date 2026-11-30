-- Gives patungan_app a fresh random password and lets it log in.
-- Run it once after 0001. Running it again changes the password (rotation),
-- and then the old DATABASE_URL stops working.
--
-- The result shows the password once. Copy it into DATABASE_URL in
-- .env.local and in Vercel. Don't save it anywhere else, and don't paste it in chat.

-- A schema the Supabase API doesn't expose, so the helper below can't be called from outside.
create schema if not exists patungan_private;
revoke all on schema patungan_private from public, anon, authenticated;

create or replace function patungan_private.new_login() returns text
language plpgsql
set search_path = ''
as $$
declare
  -- 256 random bits from the server's secure random source (two v4 UUIDs, minus fixed bits).
  pw text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  execute format('alter role patungan_app with login password %L', pw);
  return pw;
end
$$;
revoke all on function patungan_private.new_login() from public, anon, authenticated;

select patungan_private.new_login() as patungan_app_password;

drop function patungan_private.new_login();
