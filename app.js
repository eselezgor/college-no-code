(function () {
'use strict';

var NUT = [
  { k: 'd',   name: 'Витамин D',   unit: 'мкг', dv: 20,   max: 1000 },
  { k: 'b12', name: 'Витамин B12', unit: 'мкг', dv: 2.4,  max: 10000 },
  { k: 'fe',  name: 'Железо',      unit: 'мг',  dv: 18,   max: 500 },
  { k: 'ca',  name: 'Кальций',     unit: 'мг',  dv: 1300, max: 10000 },
  { k: 'mg',  name: 'Магний',      unit: 'мг',  dv: 420,  max: 5000 }
];
var S = { sb: null, uid: null, meals: [], events: [], mealsReady: false, eventsReady: false,
          saving: false, scope: 'all', day: todayStr(), last: null, failed: false };

function todayStr() { return new Date().toLocaleDateString('sv-SE'); }
function $(s) { return document.querySelector(s); }
function el(tag, attrs) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    var v = attrs[k];
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (var i = 2; i < arguments.length; i++) {
    var c = arguments[i];
    if (c == null) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}
function fmt(n) { return n == null ? '—' : String(Math.round(n * 100) / 100).replace('.', ','); }
function withTimeout(p, ms) {
  return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms || 10000); })]);
}
function ok(res) { if (res && res.error) throw res.error; return res; }
function showBanner(text) { var b = $('#banner'); b.textContent = text || ''; b.hidden = !text; }
function say(text, kind) { var m = $('#formmsg'); m.textContent = text || ''; m.className = 'formmsg' + (kind ? ' ' + kind : ''); }

/* ---------- данные ---------- */
function rowToMeal(r) {
  var vals = {};
  NUT.forEach(function (n) { vals[n.k] = r[n.k] == null ? null : Number(r[n.k]); });
  return { id: r.id, name: r.name, day: r.day, vals: vals, is_demo: !!r.is_demo, ts: r.created_at };
}
function loadMeals() {
  return withTimeout(S.sb.from('meals').select('*').order('created_at', { ascending: false }).limit(500))
    .then(ok).then(function (res) { S.meals = (res.data || []).map(rowToMeal); S.mealsReady = true; });
}
function loadEvents() {
  return withTimeout(S.sb.from('events').select('*').order('created_at', { ascending: false }).limit(1000))
    .then(ok).then(function (res) { S.events = res.data || []; S.eventsReady = true; });
}
function emit(type, extra) {
  var row = { type: type };
  for (var k in extra) row[k] = extra[k];
  return withTimeout(S.sb.from('events').insert(row)).then(ok).then(function () { return true; }, function () { return false; });
}

/* ---------- расчёт дня ---------- */
function mealsOfDay(day) { return S.meals.filter(function (m) { return m.day === day; }); }
function totals(day) {
  var t = {};
  NUT.forEach(function (n) { t[n.k] = { sum: 0, has: false }; });
  mealsOfDay(day).forEach(function (m) {
    NUT.forEach(function (n) {
      var v = m.vals[n.k];
      if (typeof v === 'number') { t[n.k].sum += v; t[n.k].has = true; }
    });
  });
  return t;
}
function lowList(day) {
  var t = totals(day), low = [];
  NUT.forEach(function (n) { if (t[n.k].has && t[n.k].sum / n.dv < 0.5) low.push(n.k); });
  return low;
}

/* ---------- журнал ---------- */
function renderSummary() {
  var box = $('#summary');
  box.replaceChildren();
  var t = totals(S.day);
  NUT.forEach(function (n) {
    var d = t[n.k], pct = d.sum / n.dv * 100, cls = '', status, pc = 'none';
    if (!d.has) status = 'нет данных';
    else if (pct < 50) { status = 'меньше половины нормы'; cls = 'warn'; pc = 'warn'; }
    else if (pct < 100) { status = 'приближаетесь к норме'; pc = 'info'; }
    else { status = 'норма достигнута'; cls = 'good'; pc = 'good'; }
    box.append(el('div', { class: 'nut' },
      el('div', { class: 'nut-head' }, el('b', { text: n.name }),
        el('span', { text: d.has ? fmt(d.sum) + ' из ' + fmt(n.dv) + ' ' + n.unit + ' (' + Math.round(pct) + '%)' : 'норма ' + fmt(n.dv) + ' ' + n.unit })),
      el('div', { class: 'bar ' + cls, role: 'progressbar', 'aria-label': n.name, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, Math.round(pct))) },
        el('i', { style: 'width:' + Math.min(100, pct) + '%' })),
      el('span', { class: 'pill ' + pc, text: status })));
  });
}
function renderMeals() {
  var box = $('#meals');
  box.replaceChildren();
  if (!S.sb) { box.append(el('p', { class: 'note', text: 'Нет подключения к базе.' })); return; }
  if (!S.mealsReady) { box.append(el('p', { class: 'note', text: S.failed ? 'Не удалось загрузить записи. Обновите страницу.' : 'Загружаем…' })); return; }
  var list = mealsOfDay(S.day);
  if (!list.length) { box.append(el('p', { class: 'note', text: 'За этот день записей нет.' })); return; }
  list.forEach(function (m) {
    var vals = NUT.filter(function (n) { return typeof m.vals[n.k] === 'number'; })
      .map(function (n) { return n.name + ' ' + fmt(m.vals[n.k]) + ' ' + n.unit; }).join(' · ');
    box.append(el('div', { class: 'meal' },
      el('div', {},
        el('div', { class: 'meal-name' }, m.name, el('span', { class: 'tag', text: m.is_demo ? 'учебная' : 'фактическая' })),
        el('div', { class: 'meal-vals', text: vals })),
      el('button', { class: 'btn danger small', type: 'button', 'aria-label': 'Удалить запись ' + m.name, text: 'Удалить', onclick: function () { onDelete(m); } })));
  });
}

/* ---------- метрики ---------- */
function inScope(e) { return S.scope === 'all' || (S.scope === 'real' && !e.is_demo) || (S.scope === 'demo' && !!e.is_demo); }
function compute() {
  var ev = S.events.filter(inScope);
  var saved = ev.filter(function (e) { return e.type === 'meal_saved'; });
  var del = {};
  ev.filter(function (e) { return e.type === 'meal_deleted'; }).forEach(function (e) { del[e.meal_id] = 1; });
  var kept = saved.filter(function (e) { return !del[e.meal_id]; });
  var users = {}; kept.forEach(function (e) { users[e.user_id] = 1; });
  var lows = {};
  ev.filter(function (e) { return e.type === 'low_coverage'; }).forEach(function (e) { lows[e.user_id + '|' + e.day] = 1; });
  var verr = ev.filter(function (e) { return e.type === 'validation_error'; }).length;
  var complete = kept.filter(function (e) { return e.complete; }).length;
  return {
    users: Object.keys(users).length, meals: kept.length,
    completePct: kept.length ? Math.round(complete / kept.length * 100) : null,
    lowDays: Object.keys(lows).length,
    errPct: (verr + saved.length) ? Math.round(verr / (verr + saved.length) * 100) : null,
    kept: kept
  };
}
function tile(title, value, what, how, src) {
  return el('div', { class: 'tile' }, el('h3', { text: title }), el('div', { class: 'big', text: value }),
    el('p', { class: 'def' }, el('b', { text: 'Что измеряет: ' }), what),
    el('p', { class: 'def' }, el('b', { text: 'Как считается: ' }), how),
    el('p', { class: 'def' }, el('b', { text: 'Данные: ' }), src));
}
function renderMetrics() {
  var st = $('#metrics-status');
  st.textContent = !S.sb ? 'Нет подключения к базе.' : !S.eventsReady ? (S.failed ? 'Не удалось загрузить события. Обновите страницу.' : 'Загружаем события…') : '';
  var m = compute();
  var tl = $('#tiles');
  tl.replaceChildren();
  tl.append(
    tile('Пользователи с записями', String(m.users), 'Сколько людей вели журнал.', 'Уникальные пользователи среди событий meal_saved, записи которых не удалены.', 'таблица events'),
    tile('Сохранённые приёмы пищи', String(m.meals), 'Объём использования.', 'События meal_saved минус те, для которых есть meal_deleted с тем же meal_id.', 'таблица events'),
    tile('Полнота ввода', m.completePct == null ? '—' : m.completePct + '%', 'Насколько тяжело вносить все пять микроэлементов.', 'Доля сохранённых записей, где заполнены все пять полей.', 'поле complete в meal_saved'),
    tile('Дни с низким покрытием', String(m.lowDays), 'Как часто по записанному виден недобор.', 'Уникальные пары (пользователь, день), где после сохранения записанный микроэлемент ниже 50% нормы.', 'события low_coverage'),
    tile('Доля ошибок ввода', m.errPct == null ? '—' : m.errPct + '%', 'Понятна ли форма.', 'validation_error ÷ (validation_error + все meal_saved).', 'события validation_error и meal_saved'));

  var days = [], now = new Date();
  for (var i = 6; i >= 0; i--) days.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).toLocaleDateString('sv-SE'));
  var counts = {};
  m.kept.forEach(function (e) { var d = String(e.day); counts[d] = (counts[d] || 0) + 1; });
  var max = Math.max.apply(null, days.map(function (d) { return counts[d] || 0; }).concat([1]));
  var ch = $('#chart');
  ch.replaceChildren();
  var bars = el('div', { class: 'chart', role: 'img', 'aria-label': 'Сохранённые записи по дням за последнюю неделю' });
  var labels = el('div', { class: 'labels' });
  days.forEach(function (d) {
    var c = counts[d] || 0;
    bars.append(el('div', { class: 'col' }, el('span', { class: 'v', text: String(c) }), el('div', { class: 'b', style: 'height:' + Math.round(c / max * 100) + 'px' })));
    labels.append(el('span', { text: d.slice(8) + '.' + d.slice(5, 7) }));
  });
  ch.append(bars, labels, el('p', { class: 'note', text: 'По дате приёма пищи. Самая высокая колонка соответствует ' + max + '.' }));

  var rc = $('#recon');
  rc.replaceChildren();
  if (!S.uid || !S.mealsReady || !S.eventsReady) {
    rc.append(el('p', { class: 'note', text: 'Сверка появится после загрузки журнала и событий.' }));
  } else {
    var own = S.events.filter(function (e) { return e.user_id === S.uid; });
    var d2 = {};
    own.filter(function (e) { return e.type === 'meal_deleted'; }).forEach(function (e) { d2[e.meal_id] = 1; });
    var fromEv = {};
    own.filter(function (e) { return e.type === 'meal_saved' && !d2[e.meal_id]; }).forEach(function (e) { fromEv[e.meal_id] = 1; });
    var inLog = {};
    S.meals.forEach(function (x) { inLog[x.id] = 1; });
    var a = Object.keys(inLog).filter(function (k) { return !fromEv[k]; }).length;
    var b = Object.keys(fromEv).filter(function (k) { return !inLog[k]; }).length;
    rc.append(
      el('p', {}, 'Записей в вашем журнале: ', el('b', { text: String(Object.keys(inLog).length) })),
      el('p', {}, 'Сохранённых и не удалённых записей по событиям: ', el('b', { text: String(Object.keys(fromEv).length) })),
      (a === 0 && b === 0) ? el('p', { class: 'ok', text: 'Совпадает.' })
        : el('p', { class: 'bad', text: 'Расходится: записей без события — ' + a + ', событий без записи — ' + b + '.' }));
  }

  var ev = S.events.filter(inScope).slice(0, 15);
  var box = $('#events');
  box.replaceChildren();
  if (!ev.length) { box.append(el('p', { class: 'note', text: 'Событий пока нет.' })); return; }
  var tb = el('tbody');
  ev.forEach(function (e) {
    tb.append(el('tr', {}, el('td', { text: String(e.created_at || '').replace('T', ' ').slice(0, 16) }), el('td', { text: String(e.type) }),
      el('td', { text: String(e.user_id || '').slice(0, 6) }), el('td', { text: String(e.day || '') }), el('td', { text: e.is_demo ? 'учебная' : 'фактическая' })));
  });
  box.append(el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Время (UTC)' }), el('th', { text: 'Событие' }), el('th', { text: 'Польз.' }), el('th', { text: 'День' }), el('th', { text: 'Тип' }))), tb));
}
function renderAll() { renderSummary(); renderMeals(); renderMetrics(); }

/* ---------- форма ---------- */
function buildFields() {
  var box = $('#nutfields');
  NUT.forEach(function (n) {
    box.append(el('div', { class: 'field' },
      el('label', { for: 'n-' + n.k, text: n.name + ', ' + n.unit }),
      el('input', { type: 'text', id: 'n-' + n.k, inputmode: 'decimal', autocomplete: 'off', placeholder: 'нет данных' }),
      el('p', { class: 'hint', text: 'Норма ' + fmt(n.dv) + ' ' + n.unit })));
  });
}
function parseNum(raw) {
  var t = String(raw || '').trim().replace(',', '.');
  if (t === '') return { empty: true };
  if (!/^\d+(\.\d+)?$/.test(t)) return { bad: true };
  var v = parseFloat(t);
  return isFinite(v) ? { v: v } : { bad: true };
}
function clearErrors() {
  $('#e-name').textContent = ''; $('#e-nut').textContent = '';
  $('#name').removeAttribute('aria-invalid');
  NUT.forEach(function (n) { $('#n-' + n.k).removeAttribute('aria-invalid'); });
}
function validate() {
  clearErrors();
  var errs = [], msgs = [];
  var name = $('#name').value.trim();
  if (!name) { errs.push('name'); $('#e-name').textContent = 'Введите название блюда или продукта.'; $('#name').setAttribute('aria-invalid', 'true'); }
  var vals = {}, count = 0;
  NUT.forEach(function (n) {
    var p = parseNum($('#n-' + n.k).value);
    if (p.empty) { vals[n.k] = null; return; }
    if (p.bad) { msgs.push(n.name + ': введите число, например 2,4'); errs.push(n.k); $('#n-' + n.k).setAttribute('aria-invalid', 'true'); return; }
    if (p.v > n.max) { msgs.push(n.name + ': не больше ' + fmt(n.max) + ' ' + n.unit + '. Проверьте единицы'); errs.push(n.k); $('#n-' + n.k).setAttribute('aria-invalid', 'true'); return; }
    vals[n.k] = p.v; count++;
  });
  if (!msgs.length && count === 0) { msgs.push('Введите хотя бы один микроэлемент. Пустое поле значит «нет данных»'); errs.push('nutrients'); }
  var day = $('#day').value;
  if (!day || day > todayStr()) { errs.push('day'); msgs.push('Выберите дату не позже сегодняшней'); }
  if (msgs.length) $('#e-nut').textContent = msgs.map(function (x) { return x.replace(/\.$/, ''); }).join('. ') + '.';
  return { ok: !errs.length, errs: errs, name: name, vals: vals, count: count, day: day };
}
function sig(v) { return JSON.stringify([v.name, v.day, v.vals]); }

function ask(title, text, yes) {
  return new Promise(function (resolve) {
    var ov = $('#overlay'), prev = document.activeElement;
    $('#dlg-title').textContent = title; $('#dlg-text').textContent = text; $('#dlg-yes').textContent = yes || 'Да';
    ov.hidden = false;
    function onKey(e) { if (e.key === 'Escape') done(false); }
    function done(v) {
      ov.hidden = true;
      $('#dlg-yes').onclick = null; $('#dlg-no').onclick = null;
      document.removeEventListener('keydown', onKey);
      if (prev && prev.focus) prev.focus();
      resolve(v);
    }
    $('#dlg-yes').onclick = function () { done(true); };
    $('#dlg-no').onclick = function () { done(false); };
    document.addEventListener('keydown', onKey);
    $('#dlg-no').focus();
  });
}

async function onSubmit(ev) {
  ev.preventDefault();
  if (S.saving || !S.sb || !S.uid) return;
  var v = validate();
  if (!v.ok) {
    say('Запись не сохранена. Исправьте отмеченные поля.', 'bad');
    emit('validation_error', { fields: v.errs.join(','), is_demo: $('#demo').checked, day: v.day || null });
    return;
  }
  var demo = $('#demo').checked;
  if (S.last && S.last.sig === sig(v) && Date.now() - S.last.at < 60000) {
    var again = await ask('Похоже на повтор', 'Такая же запись сохранена меньше минуты назад. Добавить ещё раз?', 'Добавить');
    if (!again) { say('Повтор не добавлен.'); return; }
  }
  S.saving = true; $('#save').disabled = true; $('#save').textContent = 'Сохраняем…'; say('');
  try {
    if ($('#simfail').checked) throw new Error('simulated');
    var row = { name: v.name, day: v.day, is_demo: demo };
    NUT.forEach(function (n) { row[n.k] = v.vals[n.k]; });
    var res = ok(await withTimeout(S.sb.from('meals').insert(row).select('id').single()));
    S.last = { sig: sig(v), at: Date.now() };
    var newId = res.data.id;
    await loadMeals();
    var evOk = await emit('meal_saved', { meal_id: newId, day: v.day, is_demo: demo, complete: v.count === NUT.length, n: v.count });
    var low = lowList(v.day);
    if (low.length) await emit('low_coverage', { day: v.day, is_demo: demo, nutrients: low.join(',') });
    S.day = v.day; $('#day').value = v.day;
    $('#name').value = ''; NUT.forEach(function (n) { $('#n-' + n.k).value = ''; });
    clearErrors();
    say(evOk ? 'Сохранено: ' + v.name + '.' : 'Запись сохранена, но событие для панели метрик записать не удалось.', evOk ? 'ok' : 'bad');
    loadEvents().then(renderMetrics, function () {});
  } catch (e) {
    say('Не удалось сохранить. Данные остались в форме, нажмите «Сохранить» ещё раз' + (e && e.message === 'simulated' ? ' (включена имитация сбоя).' : '.' + (e && e.message ? ' Причина: ' + e.message : '')), 'bad');
  } finally {
    S.saving = false; $('#save').disabled = false; $('#save').textContent = 'Сохранить';
    renderAll();
  }
}
async function onDelete(m) {
  var yes = await ask('Удалить запись?', '«' + m.name + '» будет удалена, итоги дня изменятся. Отменить это нельзя.', 'Удалить');
  if (!yes) return;
  try {
    if ($('#simfail').checked) throw new Error('simulated');
    ok(await withTimeout(S.sb.from('meals').delete().eq('id', m.id)));
    await emit('meal_deleted', { meal_id: m.id, day: m.day, is_demo: m.is_demo });
    await loadMeals();
    say('Запись удалена.', 'ok');
    loadEvents().then(renderMetrics, function () {});
  } catch (e) { say('Не удалось удалить запись. Попробуйте ещё раз.', 'bad'); }
  renderAll();
}
function fill(name, vals) {
  $('#name').value = name;
  NUT.forEach(function (n) { $('#n-' + n.k).value = vals[n.k] != null ? String(vals[n.k]).replace('.', ',') : ''; });
  clearErrors(); say('Значения подставлены. Проверьте и нажмите «Сохранить».');
}

/* ---------- вкладки и запуск ---------- */
function setTab(t) {
  $('#view-log').hidden = t !== 'log'; $('#view-metrics').hidden = t !== 'metrics';
  $('#tab-log').setAttribute('aria-selected', String(t === 'log'));
  $('#tab-metrics').setAttribute('aria-selected', String(t === 'metrics'));
  if (t === 'metrics' && S.sb) loadEvents().then(renderMetrics, function () { S.failed = true; renderMetrics(); });
  try { if (location.hash !== '#' + t) location.hash = t; } catch (e) {}
}

async function connect() {
  var cfg = window.APP_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) {
    showBanner(!window.supabase
      ? 'Не загрузилась библиотека Supabase. Проверьте интернет и обновите страницу.'
      : 'Нет подключения к базе: заполните config.js (см. README).');
    $('#role').textContent = 'Нет подключения';
    return false;
  }
  S.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var sess = ok(await S.sb.auth.getSession()).data.session;
  if (!sess) {
    var r = await S.sb.auth.signInAnonymously();
    if (r.error) throw r.error;
    sess = r.data.session;
  }
  S.uid = sess.user.id;
  return true;
}

async function init() {
  buildFields();
  $('#day').value = S.day; $('#day').max = S.day;
  $('#form').addEventListener('submit', onSubmit);
  $('#day').addEventListener('change', function () { if ($('#day').value) { S.day = $('#day').value; renderSummary(); renderMeals(); } });
  $('#ex-milk').addEventListener('click', function () { fill('Молоко, 1 стакан', { d: 3, b12: 1.3, ca: 300 }); });
  $('#ex-beef').addEventListener('click', function () { fill('Говяжий фарш, 85 г', { b12: 2.4 }); });
  $('#tab-log').addEventListener('click', function () { setTab('log'); });
  $('#tab-metrics').addEventListener('click', function () { setTab('metrics'); });
  document.querySelectorAll('input[name=scope]').forEach(function (r) { r.addEventListener('change', function () { S.scope = r.value; renderMetrics(); }); });
  window.addEventListener('hashchange', function () { var h = location.hash.slice(1); if (h === 'log' || h === 'metrics') setTab(h); });
  renderAll();
  var connected = false;
  try { connected = await connect(); }
  catch (e) {
    S.failed = true; S.sb = null;
    showBanner('Не удалось войти в базу. В Supabase должен быть включён вход Anonymous (Authentication → Sign In / Providers).' + (e && e.message ? ' Причина: ' + e.message : ''));
    $('#role').textContent = 'Нет подключения';
  }
  if (!connected) { renderAll(); return; }
  $('#role').textContent = 'Журнал виден только вам';
  var h0 = location.hash.slice(1);
  if (h0 === 'metrics') setTab('metrics');
  renderAll();
  loadMeals().then(renderAll, function () { S.failed = true; renderAll(); });
  loadEvents().then(renderMetrics, function () { S.failed = true; renderMetrics(); });
}
init();
})();
