-- ДЗ №3. Интеграция: отзыв из приложения становится задачей (issue) в репозитории GitHub.
-- Запускать целиком в Supabase: SQL Editor -> Run. Перед запуском создайте два секрета (см. README, раздел «Интеграция»).

create extension if not exists pg_net with schema extensions;

-- Журнал отзывов. Одновременно это проверяемый след интеграции: статус, номер задачи, текст ошибки.
create table if not exists public.feedback (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid(),
  idem_key     text not null check (char_length(idem_key) between 8 and 100),
  category     text not null check (category in ('bug', 'value', 'idea', 'unclear')),
  body         text not null check (char_length(body) between 5 and 1000),
  status       text not null default 'queued' check (status in ('queued', 'created', 'failed')),
  attempts     int  not null default 0,
  request_id   bigint,
  issue_number int,
  issue_url    text,
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (user_id, idem_key)
);

alter table public.feedback enable row level security;

-- Пользователь видит только свои отзывы. Записывать в таблицу напрямую нельзя: только через функцию send_feedback.
create policy "feedback: select own" on public.feedback for select to authenticated using (user_id = auth.uid());
grant select on public.feedback to authenticated;

-- Шаг 1 и 2: сохранить отзыв и отправить запрос в GitHub.
-- Один и тот же ключ (idem_key) не создаёт второй запрос, пока отзыв в очереди или уже создан.
-- Отзыв со статусом failed при повторе отправляется заново.
create or replace function public.send_feedback(
  p_key       text,
  p_category  text,
  p_body      text,
  p_test_fail boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid    uuid := auth.uid();
  v_row    public.feedback;
  v_token  text;
  v_repo   text;
  v_label  text;
  v_title  text;
  v_text   text;
  v_req    bigint;
  v_dup    boolean := false;
begin
  if v_uid is null then
    raise exception 'Нет входа в приложение. Обновите страницу.';
  end if;

  if (select count(*) from public.feedback where user_id = v_uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Слишком много отзывов за час. Попробуйте позже.';
  end if;

  insert into public.feedback (user_id, idem_key, category, body)
  values (v_uid, p_key, p_category, btrim(p_body))
  on conflict (user_id, idem_key) do nothing
  returning * into v_row;

  if v_row.id is null then
    v_dup := true;
    select * into v_row from public.feedback where user_id = v_uid and idem_key = p_key;
    if v_row.status <> 'failed' then
      return to_jsonb(v_row) || jsonb_build_object('duplicate', true);
    end if;
  end if;

  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'github_token';
  select decrypted_secret into v_repo  from vault.decrypted_secrets where name = 'github_repo';

  if v_token is null or v_repo is null then
    update public.feedback
       set status = 'failed', error = 'Интеграция не настроена: нет секретов github_token и github_repo.', updated_at = now()
     where id = v_row.id returning * into v_row;
    return to_jsonb(v_row) || jsonb_build_object('duplicate', false);
  end if;

  if p_test_fail then
    v_token := 'ghp_test_invalid_token';
  end if;

  v_label := case v_row.category
    when 'bug' then 'Ошибка'
    when 'value' then 'Значение или норма'
    when 'idea' then 'Идея'
    else 'Непонятно'
  end;
  v_text  := replace(v_row.body, '@', '@' || chr(8203));
  v_title := '[' || v_label || '] ' || left(regexp_replace(v_text, '\s+', ' ', 'g'), 60);

  v_req := net.http_post(
    url     := 'https://api.github.com/repos/' || v_repo || '/issues',
    body    := jsonb_build_object(
                 'title', v_title,
                 'body',  E'**Категория:** ' || v_label || E'\n\n**Отзыв:**\n\n' || v_text
                          || E'\n\n---\nОтправлено из приложения. Идентификатор отзыва: `' || v_row.id || '`.',
                 'labels', jsonb_build_array('feedback', v_row.category)
               ),
    headers := jsonb_build_object(
                 'Authorization',        'Bearer ' || v_token,
                 'Accept',               'application/vnd.github+json',
                 'X-GitHub-Api-Version', '2022-11-28',
                 'User-Agent',           'trekker-mikroelementov',
                 'Content-Type',         'application/json'
               ),
    timeout_milliseconds := 8000
  );

  update public.feedback
     set status = 'queued', request_id = v_req, attempts = attempts + 1, error = null, updated_at = now()
   where id = v_row.id returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('duplicate', v_dup);
end;
$$;

-- Шаг 3: разобрать ответ GitHub и записать номер задачи или причину ошибки.
create or replace function public.feedback_status(p_id uuid)
returns public.feedback
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row  public.feedback;
  v_resp record;
  v_json jsonb;
  v_msg  text;
begin
  select * into v_row from public.feedback where id = p_id and user_id = auth.uid();
  if v_row.id is null then
    raise exception 'Отзыв не найден.';
  end if;
  if v_row.status <> 'queued' then
    return v_row;
  end if;

  select status_code, content, error_msg, timed_out into v_resp from net._http_response where id = v_row.request_id;

  if not found then
    if v_row.updated_at < now() - interval '2 minutes' then
      update public.feedback set status = 'failed', error = 'Нет ответа от GitHub.', updated_at = now()
       where id = v_row.id returning * into v_row;
    end if;
    return v_row;
  end if;

  begin
    v_json := v_resp.content::jsonb;
  exception when others then
    v_json := null;
  end;

  if v_resp.status_code = 201 and v_json ? 'number' then
    update public.feedback
       set status = 'created', issue_number = (v_json ->> 'number')::int, issue_url = v_json ->> 'html_url',
           error = null, updated_at = now()
     where id = v_row.id returning * into v_row;
  else
    v_msg := coalesce(
      v_resp.error_msg,
      case when v_resp.timed_out then 'Время ожидания ответа GitHub истекло.' end,
      'GitHub ответил ' || coalesce(v_resp.status_code::text, '?') || coalesce(': ' || left(v_json ->> 'message', 200), '')
    );
    update public.feedback set status = 'failed', error = v_msg, updated_at = now()
     where id = v_row.id returning * into v_row;
  end if;

  return v_row;
end;
$$;

revoke all on function public.send_feedback(text, text, text, boolean) from public, anon;
revoke all on function public.feedback_status(uuid) from public, anon;
grant execute on function public.send_feedback(text, text, text, boolean) to authenticated;
grant execute on function public.feedback_status(uuid) to authenticated;
