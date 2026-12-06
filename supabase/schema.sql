-- Схема базы для трекера микроэлементов. Выполняется один раз в Supabase: SQL Editor -> New query -> Run.

create table public.meals (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  day        date not null,
  d          numeric check (d   >= 0 and d   <= 1000),    -- витамин D, мкг
  b12        numeric check (b12 >= 0 and b12 <= 10000),   -- витамин B12, мкг
  fe         numeric check (fe  >= 0 and fe  <= 500),     -- железо, мг
  ca         numeric check (ca  >= 0 and ca  <= 10000),   -- кальций, мг
  mg         numeric check (mg  >= 0 and mg  <= 5000),    -- магний, мг
  is_demo    boolean not null default true,               -- учебная запись
  created_at timestamptz not null default now(),
  check (d is not null or b12 is not null or fe is not null or ca is not null or mg is not null)
);

create table public.events (
  id         bigint generated always as identity primary key,
  type       text not null check (type in ('meal_saved', 'meal_deleted', 'validation_error', 'low_coverage')),
  user_id    uuid not null default auth.uid(),
  meal_id    uuid,
  day        date,
  is_demo    boolean not null default true,
  complete   boolean,
  n          int,
  nutrients  text,
  fields     text,
  created_at timestamptz not null default now()
);

create index events_created_at_idx on public.events (created_at desc);
create index meals_user_day_idx on public.meals (user_id, day);

-- Права доступа.
alter table public.meals  enable row level security;
alter table public.events enable row level security;

-- Журнал приватный: каждый видит, добавляет и удаляет только свои записи. Изменять записи нельзя.
create policy "meals: select own" on public.meals for select to authenticated using (user_id = auth.uid());
create policy "meals: insert own" on public.meals for insert to authenticated with check (user_id = auth.uid());
create policy "meals: delete own" on public.meals for delete to authenticated using (user_id = auth.uid());

-- События читают все (для панели метрик), добавлять может только вошедший пользователь и только от своего имени.
-- Менять и удалять события нельзя.
create policy "events: read all"   on public.events for select to anon, authenticated using (true);
create policy "events: insert own" on public.events for insert to authenticated with check (user_id = auth.uid());
