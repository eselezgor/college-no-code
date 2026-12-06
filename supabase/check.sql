-- Сверка метрик с исходными записями. Выполняется в SQL Editor Supabase (там RLS не мешает и видны все записи).

-- 1. Записи в таблице meals и записи, посчитанные по событиям, должны совпадать.
select
  (select count(*) from public.meals) as meals_in_table,
  (select count(*)
     from public.events e
    where e.type = 'meal_saved'
      and not exists (select 1 from public.events d where d.type = 'meal_deleted' and d.meal_id = e.meal_id)
  ) as meals_by_events;

-- 2. Те же пять метрик, что на панели (все записи, учебные и фактические).
with saved as (
  select * from public.events e
   where e.type = 'meal_saved'
     and not exists (select 1 from public.events d where d.type = 'meal_deleted' and d.meal_id = e.meal_id)
)
select
  (select count(distinct user_id) from saved)                                        as users,
  (select count(*) from saved)                                                       as meals,
  (select round(100.0 * count(*) filter (where complete) / nullif(count(*), 0)) from saved) as complete_pct,
  (select count(*) from (select distinct user_id, day from public.events where type = 'low_coverage') x) as low_days,
  (select round(100.0 * count(*) filter (where type = 'validation_error')
          / nullif(count(*) filter (where type in ('validation_error', 'meal_saved')), 0))
     from public.events)                                                             as error_pct;

-- 3. Разбивка по типу записи.
select is_demo, count(*) as meals from public.meals group by is_demo;
