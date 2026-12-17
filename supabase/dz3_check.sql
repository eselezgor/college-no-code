-- ДЗ №3. Запросы для проверки результатов. Запускать в Supabase: SQL Editor.

-- 1. Работа каждого участника: один анонимный пользователь = один браузер.
select user_id,
       min(created_at)                                   as первое_событие,
       max(created_at) filter (where type = 'meal_saved') as сохранение,
       count(*) filter (where type = 'validation_error')  as ошибок_ввода,
       count(*) filter (where type = 'meal_saved')        as сохранено
from public.events
group by user_id
order by min(created_at);

-- 2. Записи, где введены значения с учебной этикетки (D 2,5; B12 0,6; железо 4,2; кальций 120; магний 45).
select user_id, name, d, b12, fe, ca, mg, created_at
from public.meals
where d = 2.5 and b12 = 0.6 and fe = 4.2 and ca = 120 and mg = 45
order by created_at;

-- 3. Журнал интеграции: каждый отзыв, статус, число попыток, номер задачи и ошибка.
select created_at, category, status, attempts, issue_number, issue_url, error
from public.feedback
order by created_at;
