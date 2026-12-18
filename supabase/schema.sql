-- Sowcast schema. Run once in the Supabase SQL editor (Dashboard > SQL Editor > New query).
-- Safe to run again (uses "if not exists"). Matches the Farmer / Planting types in lib/farmers.ts.
--
-- The server uses the service key, which bypasses row level security. RLS is enabled with
-- no policies, so the public anon key can read and write nothing. Farmer locations are
-- personal data: never expose these tables to the browser.

create table if not exists farmers (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('discord', 'web', 'mcp', 'demo')),
  external_id text not null,            -- the owner: a Discord user ID, or 'acct_<account id>' (channel 'web')
  name text,                            -- the farm's name; one person can have several farms
  lat double precision not null,
  lon double precision not null,
  zone text not null check (zone in ('north', 'middle_belt', 'south')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Several farms per person (added after the first version, which allowed one). Safe to run again, and
-- safe on a database that already has farms: the old one-farm-per-person rule is dropped, farms get an
-- updated_at (the newest is the person's default farm), and names are unique per person ignoring
-- capital letters. A farm with no name counts as the name '' so a person has at most one unnamed farm.
alter table farmers add column if not exists updated_at timestamptz not null default now();
-- Email accounts own farms under channel 'web' (added with email sign-in). Safe to run again.
alter table farmers drop constraint if exists farmers_channel_check;
alter table farmers add constraint farmers_channel_check check (channel in ('discord', 'web', 'mcp', 'demo'));
alter table farmers drop constraint if exists farmers_channel_external_id_key;
create unique index if not exists farmers_person_name_idx
  on farmers (channel, external_id, lower(coalesce(name, '')));

create table if not exists plantings (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references farmers(id) on delete cascade,
  crop text not null,                   -- canonical crop id, e.g. 'maize'
  planted_on date not null,
  irrigated boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists plantings_farmer_idx on plantings (farmer_id, planted_on);

-- One row per alert sent, so the daily job never repeats itself.
-- code matches AdviceItem.code from lib/advice.ts (e.g. DRY_SPELL, HARVEST_BEFORE_RAIN).
create table if not exists alerts_sent (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references farmers(id) on delete cascade,
  planting_id uuid references plantings(id) on delete cascade,
  code text not null,
  sent_on date not null,
  created_at timestamptz not null default now(),
  unique (farmer_id, planting_id, code, sent_on)
);

alter table farmers enable row level security;
alter table plantings enable row level security;
alter table alerts_sent enable row level security;

-- Newer Supabase projects do not grant API roles access to new tables automatically.
-- Only the server's service role gets access; anon and authenticated get nothing.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.farmers, public.plantings, public.alerts_sent to service_role;

-- ---------------------------------------------------------------------------------------------
-- MCP access tokens (ported from the copy trader). A farmer signs in on the website (Discord or email),
-- mints a token on the Connect page and pastes it into Claude or ChatGPT. The token says WHICH owner
-- is calling (owner_id: a Discord user ID, or 'acct_<account id>' for an email-only account), so a chat
-- app acts on the same farms as the Discord bot and the website.
--
-- Only the SHA-256 of a token is stored. The token itself is shown once, when it is minted.
-- Tokens are 256 random bits, so a plain hash is enough (no salt or slow hash needed).
-- ---------------------------------------------------------------------------------------------
create table if not exists mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '' check (char_length(label) <= 60),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
-- A database made before email sign-in has discord_user_id: rename it, then move the index to the new name.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'mcp_tokens' and column_name = 'discord_user_id'
  ) then
    alter table mcp_tokens rename column discord_user_id to owner_id;
  end if;
end;
$$;
drop index if exists mcp_tokens_user_idx;
create index if not exists mcp_tokens_owner_idx on mcp_tokens (owner_id, created_at);

-- The database enforces the 5 active tokens per user, so two mints in the same instant cannot both
-- pass. Keep the 5 in step with MAX_ACTIVE_TOKENS in lib/mcp-tokens.ts. The advisory lock makes two
-- concurrent inserts for the SAME user queue up, so the second one sees the first one's row.
create or replace function enforce_mcp_token_limit()
returns trigger
language plpgsql
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('mcp_tokens:' || new.owner_id, 0));
  if (select count(*) from mcp_tokens where owner_id = new.owner_id and revoked_at is null) >= 5 then
    raise exception 'token limit reached' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists mcp_tokens_limit on mcp_tokens;
create trigger mcp_tokens_limit
  before insert on mcp_tokens
  for each row execute function enforce_mcp_token_limit();

alter table mcp_tokens enable row level security;
revoke all on mcp_tokens from public, anon, authenticated;
grant select, insert, update on public.mcp_tokens to service_role;

-- ---------------------------------------------------------------------------------------------
-- Accounts and email sign-in. A person signs in with Discord, with an email code, or both.
--   - discord_user_id: set once the person has signed in with (or connected) Discord.
--   - email: set once the person has proved they own it with a code. Never stored unverified.
-- The owner of a person's farms and tokens is their Discord user ID when they have one, otherwise
-- 'acct_<id>'. Connecting Discord to an email-only account moves its farms and tokens to the Discord
-- ID (see lib/auth/accounts.ts), so the bot, the website and Claude all see the same farms.
--
-- The email codes themselves are made, emailed and checked by Supabase Auth (lib/auth/email-otp.ts), which
-- keeps its own users in the auth schema. This table stays the app's own list of people.
-- ---------------------------------------------------------------------------------------------
create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  email text check (email is null or (email = lower(email) and char_length(email) <= 254)),
  email_verified_at timestamptz,
  discord_user_id text,
  display_name text not null default '' check (char_length(display_name) <= 80),
  created_at timestamptz not null default now(),
  check (email is not null or discord_user_id is not null)
);
create unique index if not exists accounts_email_idx on accounts (email) where email is not null;
create unique index if not exists accounts_discord_idx on accounts (discord_user_id) where discord_user_id is not null;

-- Codes used to be stored here (hashed). Supabase Auth keeps them now, so the table is not needed. Safe to
-- run again, and safe on a database that never had it. Codes only lived for minutes, so nothing is lost.
drop table if exists email_codes;

alter table accounts enable row level security;
revoke all on accounts from public, anon, authenticated;
grant select, insert, update, delete on public.accounts to service_role;

-- ---------------------------------------------------------------------------------------------
-- Partner and contact requests from the landing page form (app/api/partners, lib/partner-requests.ts).
-- Only the server writes here, with the service key. Read them in the Supabase dashboard.
-- Keep the length limits in step with the constants in lib/partner-requests.ts.
-- ---------------------------------------------------------------------------------------------
create table if not exists partner_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  organisation text not null default '' check (char_length(organisation) <= 120),
  email text not null check (email = lower(email) and char_length(email) <= 254),
  kind text not null check (kind in ('ngo', 'government', 'funder', 'researcher', 'farmer_group', 'other')),
  message text not null check (char_length(message) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists partner_requests_created_idx on partner_requests (created_at desc);

alter table partner_requests enable row level security;
revoke all on partner_requests from public, anon, authenticated;
grant select, insert on public.partner_requests to service_role;

-- ---------------------------------------------------------------------------------------------
-- Phase 2: places and geocoding (lib/locations.ts, lib/places-supabase.ts, scripts/seed-places.ts).
--   places        the gazetteer: states, LGAs and wards, one row each, with a centroid and the zone. Seeded by
--                 scripts/seed-places.ts from open boundary data. Read-only for the app.
--   geocode_cache what the online geocoder (Open-Meteo, built on GeoNames) said for a name, so a village is looked
--                 up once. The app decides when a row is too old.
--   search_places the closest names to a typed one, using trigram similarity (pg_trgm), so "Kujee" finds "Kuje".
-- Safe to run again. Do not expose these tables to the browser.
-- ---------------------------------------------------------------------------------------------
create extension if not exists pg_trgm;

create table if not exists places (
  id uuid primary key,                  -- made from the name by the seed script, so seeding again updates in place
  kind text not null check (kind in ('state', 'lga', 'ward')),
  name text not null check (char_length(name) between 1 and 120),
  search_name text not null,            -- the name folded for matching (lib/gazetteer.ts foldName): lower case, no accents
  state text,                           -- the state's name (null for a state)
  lga text,                             -- the LGA's name (only for wards)
  parent_id uuid,                       -- the state of an LGA, or the LGA of a ward
  lat double precision not null check (lat between 3 and 15),
  lon double precision not null check (lon between 2 and 15),
  zone text check (zone in ('north', 'middle_belt', 'south')),
  source text not null,                 -- e.g. 'seed:hdx-cod-ab'; keep the licence and credit with the data you seed
  created_at timestamptz not null default now()
);
create index if not exists places_search_name_idx on places using gin (search_name gin_trgm_ops);
create index if not exists places_kind_idx on places (kind);

create table if not exists geocode_cache (
  key text primary key,                 -- 'q:<folded name>' for a search, 'id:om:<id>' for one place
  hits jsonb not null,                  -- the places found (empty list when nothing was)
  fetched_at timestamptz not null default now()
);

create or replace function search_places(q text, lim int default 10)
returns table (
  id uuid, kind text, name text, state text, lga text,
  lat double precision, lon double precision, zone text, source text
)
language sql
stable
as $$
  select p.id, p.kind, p.name, p.state, p.lga, p.lat, p.lon, p.zone, p.source
  from places p
  where p.search_name % q or p.search_name like q || '%'
  order by greatest(similarity(p.search_name, q), case when p.search_name like q || '%' then 0.7 else 0 end) desc,
           case p.kind when 'lga' then 0 when 'ward' then 1 else 2 end,
           p.name
  limit least(greatest(lim, 1), 50)
$$;

-- Where a farm's location came from: a gazetteer or built-in place, the online geocoder, or coordinates the person
-- gave. place_id is text because it holds a places.id (uuid), 'builtin:<town>' or 'om:<GeoNames id>'.
alter table farmers add column if not exists place_id text;
alter table farmers add column if not exists geocode_source text;
alter table farmers add column if not exists geocode_confidence real;
alter table farmers drop constraint if exists farmers_geocode_source_check;
alter table farmers add constraint farmers_geocode_source_check
  check (geocode_source is null or geocode_source in ('builtin', 'gazetteer', 'open-meteo', 'coordinates'));
alter table farmers drop constraint if exists farmers_geocode_confidence_check;
alter table farmers add constraint farmers_geocode_confidence_check
  check (geocode_confidence is null or geocode_confidence between 0 and 1);

alter table places enable row level security;
alter table geocode_cache enable row level security;
revoke all on places, geocode_cache from public, anon, authenticated;
revoke execute on function search_places(text, int) from public, anon, authenticated;
grant select, insert, update, delete on public.places, public.geocode_cache to service_role;
grant execute on function search_places(text, int) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Phase 5: hazard snapshots (lib/hazard-snapshots.ts, app/api/cron/hazards). One row per LGA, hazard kind and forecast
-- start day, written by the scheduled job about every 6 hours. A later run on the same day replaces the row, so the table
-- grows by about 774 x 3 rows a day. A place with no reading gets NO row (never a "none" row): missing data is not "no risk".
-- level, value, unit, dates and note are exactly what lib/hazards/ returned. Safe to run again.
-- ---------------------------------------------------------------------------------------------
create table if not exists hazard_snapshots (
  place_id uuid not null references places(id) on delete cascade,
  kind text not null check (kind in ('heat', 'rain', 'dryspell')),
  as_of date not null,                  -- the first day of the forecast window the level was graded from
  level text not null check (level in ('none', 'low', 'moderate', 'high')),
  value double precision not null,
  unit text not null check (unit in ('°C', 'mm', 'days')),
  dates text[] not null default '{}',   -- the days that put it at this level (YYYY-MM-DD)
  note text not null,
  computed_at timestamptz not null default now(),
  primary key (place_id, kind, as_of)
);
create index if not exists hazard_snapshots_latest_idx on hazard_snapshots (as_of desc, kind, level);

alter table hazard_snapshots enable row level security;
revoke all on hazard_snapshots from public, anon, authenticated;
grant select, insert, update, delete on public.hazard_snapshots to service_role;
