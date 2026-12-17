/* Обратная связь: отзыв из приложения превращается в задачу GitHub Issues.
   Серверная часть: supabase/feedback.sql. Ключей и токенов здесь нет. */
(function () {
'use strict';

var cfg = window.APP_CONFIG || {};
var CATS = [
  ['bug', 'Ошибка в работе'],
  ['value', 'Неверное значение или норма'],
  ['idea', 'Идея'],
  ['unclear', 'Что-то непонятно']
];
var sb = null, rows = [], busy = false, pollTimers = {};

function el(tag, attrs, kids) {
  var n = document.createElement(tag);
  Object.keys(attrs || {}).forEach(function (k) {
    if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach(function (c) { n.append(c); });
  return n;
}
function $(sel) { return document.querySelector(sel); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

var css = '#feedback{max-width:720px;margin:32px auto;padding:0 16px 48px;font:inherit;color:inherit}' +
  '#feedback h2{font-size:1.25rem;margin:0 0 4px}' +
  '#feedback .fb-card{border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:14px;padding:18px;margin-top:12px}' +
  '#feedback label{display:block;font-weight:600;margin:12px 0 6px}' +
  '#feedback select,#feedback textarea{width:100%;box-sizing:border-box;font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 30%,transparent);border-radius:10px;padding:10px}' +
  '#feedback textarea{min-height:96px;resize:vertical}' +
  '#feedback .fb-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:14px}' +
  '#feedback button{font:inherit;font-weight:600;border-radius:10px;padding:10px 16px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer}' +
  '#feedback button[disabled]{opacity:.5;cursor:default}' +
  '#feedback .fb-note{opacity:.75;font-size:.9rem;margin:4px 0 0}' +
  '#feedback .fb-msg{margin-top:12px;min-height:1.2em}' +
  '#feedback .fb-bad{color:#e5766b}#feedback .fb-ok{color:#6fc3a7}' +
  '#feedback ul{list-style:none;padding:0;margin:8px 0 0}' +
  '#feedback li{padding:10px 0;border-top:1px solid color-mix(in srgb,currentColor 15%,transparent)}' +
  '#feedback li:first-child{border-top:0}' +
  '#feedback a{color:inherit;text-decoration:underline}' +
  '#feedback .fb-check{display:flex;gap:8px;align-items:center;font-weight:400;margin:0}';

function build() {
  var st = el('style', { text: css });
  document.head.append(st);

  var sel = el('select', { id: 'fb-cat' }, [el('option', { value: '', text: 'Выберите категорию' })]);
  CATS.forEach(function (c) { sel.append(el('option', { value: c[0], text: c[1] })); });

  var box = el('section', { id: 'feedback', 'aria-labelledby': 'fb-title' }, [
    el('h2', { id: 'fb-title', text: 'Обратная связь' }),
    el('p', { class: 'fb-note', text: 'Ваш отзыв станет задачей в репозитории проекта. Отправить тот же отзыв повторно нельзя: вы получите ссылку на уже созданную задачу.' }),
    el('div', { class: 'fb-card' }, [
      el('label', { for: 'fb-cat', text: 'Категория' }), sel,
      el('label', { for: 'fb-text', text: 'Что вы заметили' }),
      el('textarea', { id: 'fb-text', maxlength: '1000', placeholder: 'Например: какое значение вы считаете неверным и почему' }),
      el('div', { class: 'fb-row' }, [
        el('button', { id: 'fb-send', type: 'button', text: 'Отправить отзыв' }),
        el('label', { class: 'fb-check' }, [el('input', { id: 'fb-fail', type: 'checkbox' }), document.createTextNode('Имитировать сбой GitHub (для проверки)')])
      ]),
      el('p', { class: 'fb-msg', id: 'fb-msg', role: 'status' })
    ]),
    el('div', { class: 'fb-card' }, [
      el('strong', { text: 'Мои отзывы' }),
      el('ul', { id: 'fb-list' })
    ])
  ]);
  (document.querySelector('main') || document.body).append(box);
  $('#fb-send').addEventListener('click', onSend);
}

function say(text, kind) {
  var m = $('#fb-msg'); m.textContent = text || '';
  m.className = 'fb-msg' + (kind ? ' fb-' + kind : '');
}

async function sha(text) {
  var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('').slice(0, 32);
}
function norm(t) { return t.trim().replace(/\s+/g, ' ').toLowerCase(); }

function catName(k) { var c = CATS.filter(function (x) { return x[0] === k; })[0]; return c ? c[1] : k; }

function renderList() {
  var ul = $('#fb-list'); ul.textContent = '';
  if (!rows.length) { ul.append(el('li', { class: 'fb-note', text: 'Пока нет отзывов.' })); return; }
  rows.forEach(function (r) {
    var li = el('li', {}, []);
    li.append(el('div', { text: catName(r.category) + ': ' + (r.body.length > 90 ? r.body.slice(0, 90) + '…' : r.body) }));
    var line = el('div', { class: 'fb-note' });
    if (r.status === 'created') {
      line.append(document.createTextNode('Создана задача '));
      var a = el('a', { href: r.issue_url, target: '_blank', rel: 'noopener', text: '#' + r.issue_number });
      line.append(a);
    } else if (r.status === 'queued') {
      line.append(document.createTextNode('Отправляется…'));
    } else {
      line.append(document.createTextNode('Не отправлено. Причина: ' + (r.error || 'неизвестна') + ' '));
      var b = el('button', { type: 'button', text: 'Повторить' });
      b.addEventListener('click', function () { submit(r.idem_key, r.category, r.body, false); });
      line.append(b);
    }
    li.append(line);
    ul.append(li);
  });
}

async function loadRows() {
  var res = await sb.from('feedback').select('*').order('created_at', { ascending: false }).limit(10);
  if (res.error) throw res.error;
  rows = res.data || [];
  renderList();
}

async function poll(id) {
  for (var i = 0; i < 12; i++) {
    await wait(1200);
    var res = await sb.rpc('feedback_status', { p_id: id });
    if (res.error) throw res.error;
    var r = res.data;
    if (r.status !== 'queued') return r;
  }
  return null;
}

async function submit(key, category, body, testFail) {
  if (busy) return;
  busy = true; $('#fb-send').disabled = true;
  say('Отправляем…');
  try {
    var res = await sb.rpc('send_feedback', { p_key: key, p_category: category, p_body: body, p_test_fail: !!testFail });
    if (res.error) throw res.error;
    var r = res.data;
    if (r.duplicate && r.status === 'created') {
      say('Такой отзыв уже отправлен: это задача #' + r.issue_number + '.', 'ok');
    } else {
      await loadRows();
      var done = r.status === 'queued' ? await poll(r.id) : r;
      if (!done) say('GitHub пока не ответил. Обновите страницу через минуту.', 'bad');
      else if (done.status === 'created') say('Готово: создана задача #' + done.issue_number + '.', 'ok');
      else say('Не удалось создать задачу. Причина: ' + (done.error || 'неизвестна') + '. Отзыв сохранён, его можно отправить повторно.', 'bad');
    }
    await loadRows();
  } catch (e) {
    say('Не удалось отправить. Причина: ' + (e && e.message ? e.message : 'неизвестна') + '.', 'bad');
  } finally {
    busy = false; $('#fb-send').disabled = false;
  }
}

async function onSend() {
  var cat = $('#fb-cat').value, text = $('#fb-text').value.trim();
  if (!cat) { say('Выберите категорию.', 'bad'); return; }
  if (text.length < 5) { say('Напишите хотя бы несколько слов: не короче 5 символов.', 'bad'); return; }
  var key = await sha(cat + '|' + norm(text));
  await submit(key, cat, text, $('#fb-fail').checked);
}

async function connect() {
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) throw new Error('нет подключения к базе');
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  // Вход выполняет основное приложение; здесь только подхватываем ту же сессию.
  for (var i = 0; i < 8; i++) {
    var s = await sb.auth.getSession();
    if (s.data && s.data.session) return;
    await wait(500);
  }
  var r = await sb.auth.signInAnonymously();
  if (r.error) throw r.error;
}

async function init() {
  build();
  try {
    await connect();
    await loadRows();
    // Отзывы, которые остались в очереди после закрытия страницы, дозаписываем по ответу GitHub.
    var pending = rows.filter(function (r) { return r.status === 'queued'; });
    if (pending.length) {
      for (var i = 0; i < pending.length; i++) {
        var st = await sb.rpc('feedback_status', { p_id: pending[i].id });
        if (st.error) throw st.error;
      }
      await loadRows();
    }
  } catch (e) {
    say('Обратная связь недоступна. Причина: ' + (e && e.message ? e.message : 'неизвестна') + '.', 'bad');
    $('#fb-send').disabled = true;
  }
}
init();
})();
