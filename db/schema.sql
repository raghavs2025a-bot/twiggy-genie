create table if not exists restaurants(
  id text primary key, name text not null, city text not null, cuisine text not null,
  description text, lat float8 not null, lng float8 not null, rating float8,
  open_hours text, is_open boolean not null, price_band int);
create table if not exists dishes(
  id text primary key, restaurant_id text not null references restaurants(id), name text not null,
  veg_type text not null check (veg_type in ('veg','egg','nonveg')), jain_friendly boolean not null,
  spice_level int, allergens text[] not null default '{}', price int not null,
  prep_minutes int not null, rating float8);
create table if not exists users(
  id uuid primary key default gen_random_uuid(), email text unique, password_hash text,
  address text, city text not null, lat float8 not null, lng float8 not null,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}', budget int);
create table if not exists api_tokens(
  token_hash text primary key, user_id uuid not null references users(id));
create table if not exists cart_items(
  user_id uuid not null references users(id), dish_id text not null references dishes(id),
  qty int not null check (qty > 0), primary key (user_id, dish_id));
create table if not exists previews(
  id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id),
  cart jsonb not null, total int not null, expires_at timestamptz not null, used_at timestamptz);
create table if not exists orders(
  id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id),
  items jsonb not null, total int not null, eta_minutes int not null,
  created_at timestamptz not null default now(), cancelled_at timestamptz);
