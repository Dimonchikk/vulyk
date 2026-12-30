import { createOffice } from './office.js';
import { createMap } from './map.js';
import { ACTIVE, screen, seen as watch } from './screen.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null && k !== false)); return n; };
const COLUMNS = [
  { name: 'Черга', of: ['queued', 'later'], cls: 'queue', icon: 'clock', cells: 1, title: 'Черга порожня', empty: 'Нове завдання чекатиме тут, поки звільниться агент.' },
  { name: 'В роботі', of: ['planning', 'working', 'reviewing', 'running', 'checked'], cls: 'busy', icon: 'work', cells: 3, title: 'Агенти вільні', empty: 'Один складе план, другий зробить, третій перевірить.' },
  { name: 'Потрібні ви', of: ['approval', 'failed', 'check', 'accept'], cls: 'yours', icon: 'you', cells: 2, title: 'Від вас нічого не треба', empty: 'Тут ви приймаєте роботу або повертаєте її із зауваженням.' },
  { name: 'Готово', of: ['done'], cls: 'ready', icon: 'review', cells: 6, title: 'Готових робіт ще немає', empty: 'Відкрийте прийняту роботу, щоб узяти файли.' },
];
const STATUS = { queued: 'У черзі', planning: 'Складає план', working: 'Виконує', reviewing: 'Перевіряє', approval: 'Чекає на ваше рішення', failed: 'Зупинено', done: 'Прийнято', later: 'Чекає на свою хвилю', checked: 'Перевірено, чекає на решту хвилі', running: 'Агенти працюють', check: 'План чекає на вас', accept: 'Чекає на ваше рішення' };
const WHO = { plan: 'Планувальник', work: 'Виконавець', review: 'Контролер', you: 'Ви', system: 'Програма', lead: 'Координатор', arch: 'Архітектор' };
let state = { tasks: [], epics: [], screens: {}, settings: {}, models: [] }, openId = null, sections = {}, attached = [], returnFocus = null;

let toastTimer;
function toast(text) { (document.querySelector('dialog[open]') || document.body).append($('toast')); $('toast').textContent = text; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4500); }
async function api(path, data, method = 'POST') {
  try {
    const r = await fetch(`/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data ?? {}) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error);
    return out;
  } catch (e) { toast(e instanceof TypeError ? 'Програма не відповідає. Перевірте, чи її запущено.' : e.message); return null; }
}

const office = createOffice({ canvas: $('canvas'), labels: $('labels'), folders: $('folders-map'), onOpen: open, onScreen: showScreen });
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
// Великий екран агента: відкривається з офісу й іде за завданням від планувальника до контролера
let watched = null, watchKey = '';
const WORKER = { planning: 'plan', working: 'work', reviewing: 'review' };
function showScreen(id) { watched = id; watchKey = ''; store('tv-seen', '1'); $('tv-hint').hidden = true; renderScreen(); if (!$('tv').open) $('tv').showModal(); }
function renderScreen() {
  const t = watched && state.tasks.find(t => t.id === watched);
  if (!t) { if ($('tv').open) $('tv').close(); return; }
  const now = state.screens?.[t.id], s = !t.ask ? watch(t, now) : now && now.kind !== 'think' ? { ...now, wait: true } : { kind: 'ask', title: 'Агент чекає на вашу відповідь', lines: [] }, on = ACTIVE.includes(t.status), who = WORKER[t.status] || 'system', last = t.log.at(-1);
  const key = JSON.stringify([s, t.status, t.title, last?.text]);
  if (key === watchKey) return;
  watchKey = key;
  $('tv').replaceChildren(
    el('div', { className: 'top' }, badge(on ? who : 'review'), el('div', {}, el('h2', { id: 'tv-title', textContent: on ? WHO[who] : STATUS[t.status] }), el('p', { textContent: `№${t.num}: ${t.title}` })), el('button', { className: 'round', title: 'Закрити (Esc)', ariaLabel: 'Закрити', innerHTML: svg('close', 18), onclick: () => $('tv').close() })),
    screen(t, s, 'tv'), t.ask ? askBox(t, true) : el('div', { className: 'bar' }, el('p', { className: 'grow', textContent: on && last ? last.text : '' }), el('button', { className: 'quiet', textContent: 'Відкрити завдання', onclick: () => { $('tv').close(); open(t.id); } })));
}
$('tv').addEventListener('close', () => { watched = null; });
$('tv').addEventListener('click', e => { if (e.target === $('tv')) $('tv').close(); });
const screenBlock = t => { const s = watch(t, state.screens?.[t.id]); section('screen', [ACTIVE.includes(t.status) && !t.ask && s], () => ACTIVE.includes(t.status) && !t.ask && block('screen', 'Екран агента', null, screen(t, s, 'card'))); };
const map = createMap({ view: document.querySelector('.mapview'), onOpen: open });
let shown = 'board';
function view(name) {
  shown = name;
  for (const v of ['board', 'map', 'office']) { $(v).hidden = v !== name; $(`to-${v}`).setAttribute('aria-pressed', v === name); }
  document.querySelector('main').classList.toggle('wide', name !== 'board');
  office.show(name === 'office'); map.show(name === 'map'); if (name === 'map') renderMap(); store('view', name);
}
for (const v of ['board', 'map', 'office']) $(`to-${v}`).onclick = () => view(v);
const ICONS = {
  screen: '<path d="M3.500 4.500h13v8.500h-13zM8 16h4M10 13v3"/>',
  file: '<path d="M5.5 3.5h6l3 3v10h-9zM11.5 3.500v3h3"/>', text: '<path d="M4 5.5h12M4 9h12M4 12.500h7"/>', target: '<circle cx="10" cy="10" r="6.5"/><path d="M7.200 10.200l2 2 3.600-4"/>', info: '<circle cx="10" cy="10" r="6.5"/><path d="M10 9.200v4M10 6.600h.01"/>',
  close: '<path d="M5.500 5.500l9 9M14.500 5.500l-9 9"/>', chat: '<path d="M4 4.500h12v8.500H9.500L6 16v-3H4z"/>', next: '<path d="M8 5.500l4.500 4.500L8 14.500"/>',
  clock: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6.2V10l2.6 1.8"/>',
  plan: '<path d="M7.5 5.5h8M7.5 10h8M7.5 14.5h8M4 5.5h.01M4 10h.01M4 14.5h.01"/>', work: '<path d="M4 16l.8-3.4L13 4.4l2.6 2.6-8.2 8.2zM11.3 6.1l2.6 2.6"/>',
  review: '<path d="M4.5 10.5l3.7 3.7L15.5 6.5"/>', you: '<circle cx="10" cy="7" r="2.8"/><path d="M4.5 16c.7-3 2.8-4.3 5.5-4.3s4.8 1.3 5.5 4.3"/>',
  system: '<path d="M10 5v6M10 14.5h.01"/>', lead: '<circle cx="10" cy="5" r="2"/><circle cx="5" cy="15" r="2"/><circle cx="15" cy="15" r="2"/><path d="M9 6.8L6 13.2M11 6.8l3 6.4"/>', arch: '<path d="M10 3.5l6.5 3.5L10 10.5 3.5 7zM3.5 11l6.5 3.5 6.5-3.5"/>',
};
const svg = (name, size = 16) => `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.system}</svg>`;
const badge = who => el('i', { className: 'who', innerHTML: svg(who) });
const dayName = at => { const d = new Date(at), n = new Date(), ago = Math.round((new Date(n).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return ago < 1 ? 'Сьогодні' : ago === 1 ? 'Учора' : d.toLocaleDateString('uk', { day: 'numeric', month: 'long' }); };
const FIRST = [['plan', 'Складе план і критерії'], ['work', 'Зробить роботу'], ['review', 'Перевірить результат']];
// Стрічка подій для журналу й картки завдання. Кілька дій поспіль того самого агента показуємо одним блоком.
function timeline(rows, named) {
  const out = []; let day, last, lines;
  for (const l of rows) {
    const d = dayName(l.at);
    if (d !== day) { out.push(el('li', { className: 'day', textContent: d })); day = d; last = null; }
    if (!last || last.t !== l.t || last.who !== l.who) {
      lines = el('div', {}, el('div', { className: 'head' }, el('b', { textContent: WHO[l.who] }), named && el('button', { textContent: `№${l.t.num}`, title: l.t.title, onclick: () => open(l.t.id) })));
      out.push(el('li', { className: `step ${l.who}` }, badge(l.who), lines));
    }
    lines.append(el('p', {}, el('span', { textContent: l.text }), el('time', { textContent: new Date(l.at).toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' }) }))); last = l;
  }
  return out;
}
let journalKey = '';
function renderMap() {
  map.update(state);
  const busy = state.tasks.filter(t => ['planning', 'working', 'reviewing'].includes(t.status)).length;
  $('live').textContent = busy ? `Працюють: ${busy}` : ''; $('live').className = busy ? 'on' : '';
  const rows = [...state.epics, ...state.tasks].flatMap(t => t.log.slice(-60).map(l => ({ ...l, t }))).sort((a, b) => b.at - a.at).slice(0, 80);
  const key = rows.length ? `${rows.length}${rows[0].at}${rows[0].text}${rows[0].t.id}${dayName(rows[0].at)}` : 'empty';
  if (key === journalKey) return; journalKey = key;
  const list = $('journal').querySelector('ul'); $('journal').classList.toggle('blank', !rows.length);
  if (!rows.length) return list.replaceChildren(el('li', { className: 'intro' }, el('strong', { textContent: 'Поки що тихо' }), el('p', { textContent: 'Доручіть завдання, і тут буде видно кожен крок агентів.' })),
    ...FIRST.map(([who, text]) => el('li', { className: `step ${who}` }, badge(who), el('div', {}, el('b', { textContent: WHO[who] }), el('p', {}, el('span', { textContent: text }))))));
  list.replaceChildren(...timeline(rows, true));
}
$('theme').onclick = () => { const d = document.documentElement.dataset; d.theme = d.theme === 'dark' ? 'light' : 'dark'; store('theme', d.theme); office.repaint(); };

// Запити агентів видно зверху в обох виглядах.
let askKey = '';
function askBox(t, inDrawer) {
  const q = t.ask, help = q.kind === 'help';
  const say = (allow, always) => act(t, 'answer', { id: q.id, allow, always });
  return el('div', { className: 'ask' },
    el('strong', { textContent: q.text }),
    !inDrawer && el('p', { textContent: `Завдання №${t.num}: ${t.title}` }),
    q.detail && (help || q.kind === 'demo' ? el('p', { textContent: q.detail }) : el('pre', { textContent: q.detail })),
    el('div', { className: 'bar' },
      el('button', { className: 'primary', textContent: help ? 'Готово' : 'Дозволити', onclick: () => say(true) }),
      q.always && el('button', { className: 'quiet', textContent: q.kind === 'delete' ? 'Дозволити всі видалення в цьому завданні' : 'Дозволити всі натискання в цьому завданні', onclick: () => say(true, true) }),
      el('button', { className: 'quiet', textContent: help ? 'Не можу' : 'Відмовити', onclick: () => say(false) })));
}
function renderTvHint() { let old; try { old = localStorage.getItem('tv-seen'); } catch {} $('tv-hint').hidden = Boolean(old) || !state.tasks.some(t => ACTIVE.includes(t.status)); }
function renderAsks() {
  const list = state.tasks.filter(t => t.ask), key = list.map(t => t.ask.id).join();
  const ready = state.epics.filter(e => ['check', 'accept'].includes(e.status)), full = `${key}|${ready.map(e => e.id + e.status + e.wave)}`;
  if (full !== askKey) {
    askKey = full;
    $('asks').replaceChildren(...list.map(t => askBox(t)), ...ready.map(e => el('div', { className: 'ask' }, el('strong', { textContent: e.status === 'check' ? 'План проєкту готовий' : e.wave < e.waves ? `Хвилю ${e.wave} перевірено` : 'Проєкт готовий' }), el('p', { textContent: `Проєкт №${e.num}: ${e.title}` }),
      el('div', { className: 'bar' }, el('button', { className: 'primary', textContent: 'Переглянути', onclick: () => open(e.id) })))));
  }
  const n = list.length + ready.length + state.tasks.filter(t => t.status === 'approval').length;
  document.title = n ? `(${n}) Вулик` : 'Вулик';
}

function card(t) {
  const stage = ['planning', 'working', 'reviewing'].indexOf(t.status);
  const last = t.log.at(-1);
  const b = el('button', { className: 'card', onclick: () => open(t.id) },
    el('strong', { textContent: t.title }),
    el('small', { className: t.status === 'failed' ? 'err' : t.ask ? 'wait' : '', textContent: t.status === 'failed' ? t.error : t.ask ? 'Чекає на ваш дозвіл' : stage >= 0 ? `${WHO[last?.who] ?? 'Агент'}: ${last?.text ?? ''}` : t.status === 'approval' && t.review && !t.review.passed ? 'Готово, але контролер має зауваження' : STATUS[t.status] }),
    el('small', { textContent: `${t.waves !== undefined ? 'Проєкт ' : ''}№${t.num}${t.wave ? `, хвиля ${t.wave}${t.waves ? ` з ${t.waves}` : ''}` : ''}${t.demo ? ', демо' : t.engine === 'api' ? `, приблизно $${t.cost.toFixed(2)}` : ''}` }));
  if (stage >= 0) b.append(el('span', { className: 'track' }, ...[0, 1, 2].map(i => el('i', { className: i < stage ? 'ok' : i === stage ? 'now' : '' }))));
  b.dataset.id = t.id;
  return b;
}
// Порожня колонка: стільники зі значком посередині
const hex = (x, y, r, cls) => `<polygon class="${cls}" points="${[0, 1, 2, 3, 4, 5].map(i => `${(x + r * Math.sin(i * Math.PI / 3)).toFixed(1)},${(y - r * Math.cos(i * Math.PI / 3)).toFixed(1)}`).join(' ')}"/>`;
const AROUND = [[41.6, 0], [-20.8, -36], [20.8, 36], [-41.6, 0], [20.8, -36], [-20.8, 36]];
const comb = c => el('div', { className: 'comb', innerHTML: `<svg viewBox="-66 -62 132 124" aria-hidden="true">${AROUND.map(([x, y], i) => hex(x, y, 20, i < c.cells ? 'full' : 'cell')).join('')}${hex(0, 0, 21, 'mid')}<g transform="translate(-13 -13) scale(1.3)" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[c.icon]}</g></svg>` });
function renderBoard() {
  const focus = document.activeElement?.dataset?.id, tops = [...$('board').children].map(c => c.scrollTop);
  $('board').replaceChildren(...COLUMNS.map(c => {
    const list = [...state.epics, ...state.tasks.filter(t => !t.epic || !['done'].includes(t.status))].filter(t => c.of.includes(t.status)).sort((a, b) => a.createdAt - b.createdAt);
    if (c.name !== 'Черга') list.reverse();
    return el('div', { className: `col ${c.cls}${list.length ? ' has' : ''}` }, el('h2', {}, badge(c.icon), c.name, el('span', { textContent: list.length })), ...(list.length ? list.map(card) : [el('div', { className: 'calm' }, comb(c), el('b', { textContent: c.title }), el('p', { textContent: c.empty }))]));
  }));
  [...$('board').children].forEach((c, i) => { c.scrollTop = tops[i] || 0; });
  if (focus) $('board').querySelector(`[data-id="${focus}"]`)?.focus();
}

// Оновлює частину панелі, лише коли змінилися її дані, щоб не губити введений текст і перегляд файлу.
function section(name, key, build) {
  const k = JSON.stringify(key);
  let s = sections[name];
  if (!s) { s = sections[name] = { node: el('div') }; $('drawer').append(s.node); }
  if (s.key === k) return;
  s.key = k; s.node.replaceChildren(...[build(s.node)].flat().filter(Boolean));
}
// Проста розмітка звітів. Усе вставляється лише як текст, тож HTML від агента не виконується.
const inline = text => text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).filter(Boolean).map(t => /^\*\*.+\*\*$/.test(t) ? el('strong', { textContent: t.slice(2, -2) }) : /^`.+`$/.test(t) ? el('code', { textContent: t.slice(1, -1) }) : t);
function rich(text) {
  const out = []; let list = null, para = null;
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)/), head = line.match(/^#{1,6}\s+(.*)/);
    if (item) {
      const tag = item[1] ? 'OL' : 'UL'; para = null;
      if (list?.tagName !== tag) { list = el(tag); if (item[1]) list.start = Number(item[1]); out.push(list); }
      list.append(el('li', {}, ...inline(item[2])));
    } else if (!line.trim()) para = null;
    else {
      list = null;
      if (head) { para = null; out.push(el('p', {}, el('strong', {}, ...inline(head[1])))); }
      else if (para) para.append('\n', ...inline(line));
      else out.push(para = el('p', {}, ...inline(line)));
    }
  }
  return out;
}
const ul = (tag, items) => el(tag, {}, ...items.map(textContent => el('li', { textContent })));
const block = (icon, title, extra, ...body) => el('section', { className: 'block' }, el('h3', {}, badge(icon), title, extra), ...body);
const logList = t => t.log.length > 0 && block('clock', 'Хід роботи', null, el('ul', { className: 'feed' }, ...timeline(t.log.slice().reverse())));
const TONE = { approval: 'you', check: 'you', accept: 'you', failed: 'bad', done: 'ok', checked: 'ok', queued: 'wait', later: 'wait' };
const cardHead = (t, ...chips) => el('div', { className: 'cap' }, el('div', { className: 'top' }, el('h2', { textContent: t.title }), el('button', { className: 'round', title: 'Закрити (Esc)', ariaLabel: 'Закрити', innerHTML: svg('close', 18), onclick: close })),
  el('div', { className: 'chips' }, el('span', { className: `pill ${TONE[t.status] || 'go'}`, textContent: t.ask ? 'Просить дозволу' : STATUS[t.status] }), ...chips.filter(Boolean).map(textContent => el('span', { textContent }))));
// Шлях завдання: план, робота, перевірка, ваше рішення
const STAGES = [['plan', 'План'], ['work', 'Робота'], ['review', 'Перевірка'], ['you', 'Ви']], AT = { queued: -1, later: -1, planning: 0, check: 0, working: 1, running: 1, reviewing: 2, approval: 3, accept: 3, checked: 4, done: 4 };
function path(t, stop) {
  const failed = t.status === 'failed', at = failed ? t.review ? 2 : t.plan || t.parts?.length ? 1 : 0 : AT[t.status] ?? 1, last = t.log.at(-1), live = !failed && at < 3 && t.status !== 'later' && t.status !== 'check';
  return el('div', { className: 'route' }, el('ol', {}, ...STAGES.map(([icon, name], i) => el('li', { className: i < at ? 'ok' : i === at ? failed ? 'bad' : i === 3 || t.status === 'check' ? 'you' : 'now' : '' }, badge(i < at ? 'review' : icon), el('span', { textContent: name })))),
    live && el('div', { className: 'live' }, el('p', { textContent: t.ask ? 'Чекає на ваш дозвіл' : at < 0 ? 'Почне, щойно звільниться агент' : last ? `${WHO[last.who]}: ${last.text}` : STATUS[t.status] }), el('button', { className: 'quiet', textContent: 'Зупинити', onclick: stop })));
}
const onEnter = (field, go) => { field.title = 'Enter: надіслати. Shift+Enter: новий рядок.'; field.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } }); };
const act = (t, name, data) => api(`tasks/${t.id}/${name}`, data);

function decision(t) {
  if (t.status === 'approval' || t.status === 'done' && !t.epic) {
    const text = el('textarea', { rows: 3, placeholder: 'Наприклад: зроби коротше і додай ціни в гривнях' });
    text.setAttribute('aria-label', 'Що змінити');
    const back = () => text.value.trim() ? act(t, 'return', { comment: text.value }) : (toast('Напишіть, що змінити.'), text.focus()); onEnter(text, back);
    return el('div', { className: t.status === 'approval' ? 'decide' : 'block' },
      el('h3', {}, badge(t.status === 'approval' ? 'you' : 'chat'), t.status === 'approval' ? 'Приймаєте роботу?' : 'Хочете щось змінити?'),
      t.status === 'approval' && t.review && el('p', { textContent: `Контролер: ${t.review.summary}` }),
      t.status === 'approval' && t.review?.issues.length > 0 && ul('ul', t.review.issues),
      text,
      el('div', { className: 'bar' },
        el('button', { className: 'quiet', textContent: 'Повернути агентам', onclick: back }),
        t.status === 'approval' && el('button', { className: 'primary', textContent: 'Прийняти', onclick: async () => { if (await act(t, 'approve')) toast('Прийнято'); } })));
  }
  if (t.epic && ['later', 'checked', 'done'].includes(t.status)) return null;
  if (t.status === 'failed') return el('div', { className: 'decide bad' }, el('h3', {}, badge('system'), 'Роботу зупинено'), el('p', { textContent: t.error }), el('button', { className: 'primary', textContent: 'Продовжити', onclick: () => act(t, 'retry') }));
  return null;
}
async function files(t, node) {
  const kind = t.waves === undefined ? 'tasks' : 'epics';
  const list = await fetch(`/api/${kind}/${t.id}/files`).then(r => r.ok ? r.json() : []).catch(() => []);
  const preview = el('div');
  const show = async f => {
    const url = `/files/${t.id}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    if (/\.html?$/i.test(f.path)) { const i = el('iframe', { className: 'preview', src: url, title: f.path }); i.setAttribute('sandbox', 'allow-scripts allow-modals allow-forms'); preview.replaceChildren(i); }
    else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(f.path)) preview.replaceChildren(el('img', { className: 'preview', src: url, alt: f.path }));
    else if (/\.(pdf|docx?|xlsx?|zip|pptx?)$/i.test(f.path) || f.size > 1e6) preview.replaceChildren(el('p', { textContent: 'Цей файл зручніше відкрити з папки.' }));
    else preview.replaceChildren(el('pre', { className: 'preview', textContent: await fetch(url).then(r => r.text()).catch(() => 'Не вдалося відкрити файл.') }));
  };
  const size = n => n < 1024 ? `${n} Б` : n < 1048576 ? `${Math.round(n / 1024)} КБ` : `${(n / 1048576).toFixed(1)} МБ`;
  const row = f => {
    const parts = f.path.split('/'), name = parts.pop(), type = /\.([a-z0-9]{1,4})$/i.exec(name)?.[1] || '…';
    const b = el('button', { title: f.path, ariaPressed: 'false', onclick: () => {
      const on = b.ariaPressed !== 'true'; for (const x of b.parentNode.children) x.ariaPressed = 'false';
      if (on) { b.ariaPressed = 'true'; show(f); } else preview.replaceChildren();
    } }, el('i', { textContent: type }), el('span', {}, el('b', { textContent: name }), el('small', { textContent: [parts.join('/'), size(f.size)].filter(Boolean).join(', ') })), el('em', { innerHTML: svg('next') }));
    return b;
  };
  node.replaceChildren(...list.length ? [block('file', 'Файли', el('button', { className: 'link', textContent: 'Відкрити папку', onclick: () => api(`${kind}/${t.id}/open`) }),
    el('div', { className: 'files' }, ...list.map(row)), preview)] : []);
}
// Вікно великого проєкту: план, хвилі, рішення, файли
function epicDecision(e, parts) {
  const go = (name, data) => api(`epics/${e.id}/${name}`, data);
  const stopped = parts.filter(t => t.status === 'failed').length;
  if (e.status === 'failed' || stopped && e.status === 'running') return el('div', { className: 'decide bad' }, el('h3', {}, badge('system'), 'Роботу зупинено'), el('p', { textContent: e.error || `Зупинено частин: ${stopped}.` }), el('button', { className: 'primary', textContent: 'Продовжити', onclick: () => go('resume') }));
  if (!['check', 'accept', 'done'].includes(e.status)) return null;
  const text = el('textarea', { rows: 3, placeholder: e.status === 'check' ? 'Наприклад: об’єднай тексти й каталог в одну частину' : 'Наприклад: зроби однаковий стиль на всіх сторінках' });
  text.setAttribute('aria-label', 'Що змінити');
  const last = e.wave >= e.waves, back = () => text.value.trim() ? go('return', { comment: text.value }) : (toast('Напишіть, що змінити.'), text.focus()); onEnter(text, back);
  return el('div', { className: e.status === 'done' ? 'block' : 'decide' },
    el('h3', {}, badge(e.status === 'done' ? 'chat' : 'you'), e.status === 'check' ? 'Запускаємо за цим планом?' : e.status === 'done' ? 'Хочете щось змінити?' : 'Приймаєте роботу?'),
    e.status === 'check' && el('p', { textContent: `Координатор розділив проєкт на частини: ${e.parts.length}. Перевірте план і запускайте.${state.settings.engine === 'api' && !e.demo ? ` Ліміт витрат діє на кожну частину окремо: $${state.settings.budget}.` : ''}` }),
    e.status === 'accept' && e.review && el('p', { textContent: `Архітектор: ${e.review.summary}` }),
    e.status === 'accept' && e.review?.issues.length > 0 && ul('ul', e.review.issues.map(i => `Частина ${i.part}: ${i.text}`)),
    text,
    el('div', { className: 'bar' },
      el('button', { className: 'quiet', textContent: e.status === 'check' ? 'Змінити план' : 'Повернути агентам', onclick: back }),
      e.status === 'check' && el('button', { className: 'primary', textContent: 'Запустити', onclick: () => go('start') }),
      e.status === 'accept' && el('button', { className: 'primary', textContent: last ? 'Прийняти проєкт' : `Прийняти й почати хвилю ${e.wave + 1}`, onclick: () => go('accept') })));
}
function renderEpic(e) {
  const parts = state.tasks.filter(t => t.epic === e.id), cost = parts.reduce((n, t) => n + t.cost, e.cost);
  section('head', [e.title, e.status, e.wave, cost], () => [
    cardHead(e, `Проєкт №${e.num}`, e.wave > 0 && `Хвиля ${e.wave} з ${e.waves}`, e.demo ? 'Демо без ШІ' : e.engine === 'api' && `≈ $${cost.toFixed(2)}`)]);
  section('path', [e.status, e.log.at(-1)], () => path(e, () => api(`epics/${e.id}/stop`)));
  screenBlock(e);
  section('decision', [e.status, e.error, e.review, e.wave, parts.filter(t => t.status === 'failed').length], () => epicDecision(e, parts));
  section('auto', [e.auto, e.status], () => e.status !== 'done' && el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: e.auto, onchange: x => api(`epics/${e.id}/auto`, { on: x.target.checked }) }), 'Приймати проміжні хвилі без мене, якщо зауважень немає'));
  section('parts', [e.parts, parts.map(t => [t.status, Boolean(t.ask)])], () => Array.from({ length: e.waves }, (_, w) => block('lead', `Хвиля ${w + 1}`, null, el('ul', { className: 'parts' }, ...e.parts.map((p, i) => [p, i]).filter(([p]) => p.wave === w + 1).map(([p, i]) => {
    const t = parts[i];
    return el('li', {}, el('span', { textContent: `${e.num}.${i + 1}` }), el('div', {}, t ? el('button', { textContent: p.title, onclick: () => open(t.id) }) : p.title, el('small', { textContent: t ? p.files.join(', ') : `${p.task} Файли: ${p.files.join(', ')}` })), el('span', { textContent: t ? t.ask ? 'Просить дозволу' : STATUS[t.status] : '' }));
  })))));
  section('files', [e.status, parts.map(t => t.log.filter(l => /^(Записує|Редагує|Переміщує|Видаляє)/.test(l.text)).length)], node => { files(e, node); return [...node.childNodes]; });
  section('brief', e.brief, () => block('text', 'Опис проєкту', null, el('p', { textContent: e.brief })));
  section('log', e.log, () => logList(e));
  section('delete', e.status, () => ['done', 'failed', 'check', 'accept'].includes(e.status) && el('div', { className: 'bar' }, el('button', { className: 'danger link', textContent: 'Видалити проєкт', onclick: () => { if (confirm(`Видалити проєкт «${e.title}» разом з усіма його частинами й файлами? Відновити їх не вийде.`)) api(`epics/${e.id}`, {}, 'DELETE'); } })));
}
function renderDrawer() {
  const epic = state.epics.find(e => e.id === openId);
  if (epic) return renderEpic(epic);
  const t = state.tasks.find(t => t.id === openId);
  if (!t) return close();
  const owner = t.epic && state.epics.find(e => e.id === t.epic), model = state.models.find(m => m.id === t.model)?.name;
  section('head', [t.title, t.status, Boolean(t.ask), t.round, t.cost, model], () => [
    cardHead(t, `№${t.num}`, t.round > 1 && `Коло ${t.round}`, model, t.demo ? 'Демо без ШІ' : t.engine === 'api' && `≈ $${t.cost.toFixed(2)}`)]);
  section('path', [t.status, t.log.at(-1), Boolean(t.ask)], () => path(t, () => act(t, 'stop')));
  screenBlock(t);
  section('owner', owner?.title, () => owner && el('p', {}, `Частина проєкту №${owner.num}, хвиля ${t.wave}. Змінює: ${t.files.join(', ')}. `, el('button', { className: 'link', textContent: 'Відкрити проєкт', onclick: () => open(owner.id) })));
  section('ask', t.ask, () => t.ask && askBox(t, true));
  section('decision', [t.status, t.error, t.review, t.feedback.length], () => decision(t));
  section('report', t.report, () => t.report && block('work', 'Звіт виконавця', null, el('div', { className: 'rich' }, ...rich(t.report))));
  section('files', [t.status, t.log.filter(l => /^(Записує|Редагує|Переміщує|Видаляє)/.test(l.text)).length], node => { files(t, node); return [...node.childNodes]; });
  section('brief', [t.brief, t.feedback], () => [block('text', 'Завдання', null, el('p', { textContent: t.brief })), t.feedback.length > 0 && block('chat', 'Ваші зауваження', null, ul('ol', t.feedback))]);
  section('plan', [t.plan, t.review?.passed], () => t.plan && [t.plan.steps.length > 0 && block('plan', 'План', null, ul('ol', t.plan.steps)),
    t.plan.criteria.length > 0 && block('target', 'За чим перевіряють', t.review?.passed && el('span', { className: 'pill ok', textContent: 'Перевірку пройдено' }), Object.assign(ul('ul', t.plan.criteria), { className: `ticks${t.review?.passed ? ' ok' : ''}` })),
    t.plan.assumptions.length > 0 && block('info', 'Припущення', null, ul('ul', t.plan.assumptions))]);
  section('log', t.log, () => logList(t));
  section('delete', t.status, () => !t.epic && ['done', 'failed', 'approval'].includes(t.status) && el('div', { className: 'bar' }, el('button', { className: 'danger link', textContent: 'Видалити завдання', onclick: () => { if (confirm(`Видалити завдання «${t.title}» разом з усіма його файлами? Відновити їх не вийде.`)) api(`tasks/${t.id}`, {}, 'DELETE'); } })));
}
function open(id) { returnFocus = id; openId = id; sections = {}; $('drawer').replaceChildren(); $('drawer').hidden = false; renderDrawer(); $('drawer').scrollTop = 0; $('drawer').focus(); }
function close() { openId = null; $('drawer').hidden = true; if (returnFocus) $(shown).querySelector(`[data-id="${returnFocus}"]`)?.focus(); returnFocus = null; }
addEventListener('keydown', e => { if (e.key === 'Escape' && ($('browse').open || $('tv').open)) return; if (e.key === 'Escape' && !$('folders').hidden) { toggleFolders(false); $('folders-open').focus(); } else if (e.key === 'Escape' && openId && !$('settings').open) close(); });

const picked = new Set(), use = { browser: false, commands: false, epic: false };
const base = p => p.split(/[\\/]/).filter(Boolean).at(-1);
function renderAccess() {
  const all = state.settings.folders || [];
  for (const f of picked) if (!all.includes(f)) picked.delete(f);
  $('folders-open').textContent = picked.size ? `Папки: ${picked.size}` : 'Папки'; $('folders-open').classList.toggle('on', picked.size > 0);
  $('use-browser').setAttribute('aria-pressed', use.browser); $('use-commands').setAttribute('aria-pressed', use.commands); $('use-epic').setAttribute('aria-pressed', use.epic);
  $('given').textContent = [
    use.epic && 'Координатор розділить роботу на частини й покаже план. Агенти почнуть після вашого дозволу.',
    attached.length && `Файли: ${attached.map(f => f.name).join(', ')}.`,
    picked.size && `Агент читатиме й змінюватиме файли в папках: ${[...picked].map(base).join(', ')}. Перед видаленням запитає.`,
    use.browser && 'Перед кожним новим сайтом агент запитає дозволу.', use.commands && 'Перед кожною командою агент запитає дозволу.',
  ].filter(Boolean).join(' ');
  if (!$('folders').hidden) renderFolders();
}
async function addFolder(data) {
  const out = await api('folders', data);
  if (!out?.folder) return;
  if (!state.settings.folders.includes(out.folder)) state.settings.folders.push(out.folder);
  picked.add(out.folder); renderAccess();
}
let folderKey = '';
function renderFolders() {
  const all = state.settings.folders || [], key = JSON.stringify([all, [...picked]]);
  if (key === folderKey) return; folderKey = key;
  const path = el('input', { placeholder: 'або вставте шлях' }); path.setAttribute('aria-label', 'Шлях до папки');
  const add = () => { if (path.value.trim()) addFolder({ path: path.value.trim() }); };
  path.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  const rows = all.map(f => el('div', { className: 'item' },
    el('label', { title: f }, el('input', { type: 'checkbox', checked: picked.has(f), onchange: e => { e.target.checked ? picked.add(f) : picked.delete(f); renderAccess(); } }), el('span', { textContent: f })),
    el('button', { type: 'button', className: 'link', textContent: 'Прибрати', onclick: () => api('folders', { remove: f }) })));
  $('folders').replaceChildren(...rows.length ? rows : [el('p', { className: 'hint', textContent: 'Виберіть папки, з якими агент може працювати. Якщо знадобиться інша, він спершу запитає.' })],
    el('div', { className: 'add' }, el('button', { type: 'button', className: 'quiet', textContent: 'Вибрати…', onclick: () => goTo() }), path, el('button', { type: 'button', className: 'quiet', textContent: 'Додати', onclick: add })));
}
// Власне вікно вибору: системне з фонової програми може сховатися позаду або не відкритися.
let here = null, turn = 0;
async function goTo(path) {
  const mine = ++turn, first = !$('browse').open;
  if (first) { here = null; $('places').replaceChildren(); $('dirs').replaceChildren(); $('browse-path').textContent = ''; $('browse-ok').disabled = $('browse-up').disabled = true; $('browse').showModal(); }
  const wait = setTimeout(() => { if (mine === turn) { $('browse-note').className = 'hint'; $('browse-note').textContent = state.settings.platform === 'darwin' ? 'Відкриваю… Якщо Mac запитає про доступ до папки, натисніть «Дозволити».' : 'Відкриваю…'; } }, 700);
  const out = await api('folders', { browse: true, path }); clearTimeout(wait);
  if (mine !== turn || !$('browse').open) return;
  if (!out) { if (first) $('browse').close(); return; }
  here = out;
  $('browse-path').textContent = out.path; $('browse-note').textContent = out.blocked || ''; $('browse-note').className = out.blocked ? 'hint no' : 'hint';
  $('browse-up').disabled = !out.parent; $('browse-ok').disabled = Boolean(out.blocked);
  const go = d => el('button', { type: 'button', title: d.path, onclick: () => goTo(d.path) }, el('i'), el('span', { textContent: d.name }));
  $('places').replaceChildren(...out.places.map(p => { const b = go(p); if (p.path === out.path) b.setAttribute('aria-current', 'true'); return b; }));
  $('dirs').replaceChildren(...out.dirs.length ? out.dirs.map(go) : [el('p', { className: 'empty', textContent: out.blocked ? '' : 'Усередині немає інших папок.' })]);
  $('dirs').scrollTop = 0; (first || !$('browse').contains(document.activeElement)) && ($('dirs').querySelector('button') || $('browse-close')).focus();
}
$('browse-up').onclick = () => here?.parent && goTo(here.parent);
$('browse-close').onclick = () => $('browse').close();
$('browse-ok').onclick = async () => { const p = here.path; $('browse').close(); await addFolder({ path: p }); };
function toggleFolders(on) { $('folders').hidden = !on; $('folders-open').setAttribute('aria-expanded', on); if (on) { folderKey = ''; renderFolders(); } }
$('folders-open').onclick = () => toggleFolders($('folders').hidden);
addEventListener('pointerdown', e => { if (!e.target.closest('.pop, dialog')) toggleFolders(false); });
for (const k of ['browser', 'commands', 'epic']) $(`use-${k}`).onclick = () => { use[k] = !use[k]; renderAccess(); };
$('attach').onchange = e => { attached = [...e.target.files]; renderAccess(); };
const read = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok({ name: f.name, data: r.result.split(',')[1] || '' }); r.onerror = () => no(r.error); r.readAsDataURL(f); });
let sending = false;
async function send(demo) {
  const brief = $('brief').value.trim() || (!demo ? '' : use.epic ? 'Сайт для веломайстерні' : 'Напиши коротке оголошення про відкриття майстерні');
  if (!brief) { toast('Опишіть, що треба зробити.'); return $('brief').focus(); }
  if (!demo && !state.settings.ready) { toast('Спершу підключіть Claude.'); return openSettings(); }
  if (attached.reduce((n, f) => n + f.size, 0) > 20e6) return toast('Файли завеликі: разом до 20 МБ.');
  if (sending) return;
  sending = true;
  try {
    const epic = use.epic;
    if (await api('tasks', { brief, demo, epic, access: { folders: [...picked], ...use }, files: await Promise.all(attached.map(read)) })) { $('composer').reset(); grow($('brief')); attached = []; picked.clear(); use.browser = use.commands = use.epic = false; renderAccess(); if (epic) view('map'); }
  } catch { toast('Не вдалося прочитати файл.'); } finally { sending = false; }
}
$('composer').onsubmit = e => { e.preventDefault(); send(false); };
$('demo').onclick = () => send(true);
// Поле росте разом із текстом, а довгий текст прокручується всередині
function grow(t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`; }
document.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') grow(e.target); });
addEventListener('resize', () => grow($('brief')));
grow($('brief'));
onEnter($('brief'), () => send(false));

const form = $('settings-form');
// Підключення: «Вулик» усе встановлює сам, людина лише входить у свій акаунт.
let claudeKey = '';
function connectClaude() { return api('claude', { connect: true }); }
function renderClaude() {
  const { claude, browserFound } = state.settings, c = state.connect, busy = c.step !== 'idle';
  const key = JSON.stringify([claude, browserFound, c]);
  if (key === claudeKey) return; claudeKey = key;
  const at = { download: 0, install: 0, login: 1 }[c.step] ?? -1;
  const row = (i, ok, name, text, ...more) => el('li', { className: ok ? 'ok' : at === i ? 'now' : '' }, el('i'), el('div', {}, el('b', { textContent: name }), el('p', { textContent: text }), ...more));
  const bar = el('div', { className: 'meter' }, el('span')); bar.firstChild.style.width = `${c.progress}%`;
  const code = el('input', { placeholder: 'Код зі сторінки', autocomplete: 'off' }); code.setAttribute('aria-label', 'Код зі сторінки входу');
  const help = c.step === 'login' && c.link && el('details', {}, el('summary', { textContent: 'Браузер не відкрився або показав код' }),
    el('p', {}, el('a', { href: c.link, target: '_blank', rel: 'noopener', textContent: 'Відкрити сторінку входу' })),
    el('div', { className: 'cmd' }, code, el('button', { type: 'button', className: 'quiet', textContent: 'Надіслати', onclick: async () => { if (await api('claude', { code: code.value })) toast('Перевіряю код…'); } })));
  $('claude-box').replaceChildren(
    el('ul', { className: 'setup' },
      row(0, claude.installed, 'Claude Code', claude.installed ? claude.own ? 'Встановлено в папці «Вулика».' : 'Встановлено.' : c.step === 'download' ? `Завантажую: ${c.progress}%` : c.step === 'install' ? 'Встановлюю. Це займе до кількох хвилин.' : 'Програма, через яку працюють агенти. Завантаження до 130 МБ.', c.step === 'download' && bar),
      row(1, claude.loggedIn, 'Вхід в акаунт', claude.loggedIn ? 'Виконано.' : c.step === 'login' ? 'Відкрив сторінку входу у браузері. Увійдіть там, і все продовжиться само.' : 'Відкрию сторінку Claude у браузері, а ви увійдете.', help),
      row(2, browserFound, 'Браузер для агентів', browserFound ? 'Edge або Chrome знайдено.' : 'Потрібен Edge або Chrome, лише для завдань на сайтах.', !browserFound && el('p', {}, el('a', { href: 'https://www.google.com/chrome/', target: '_blank', rel: 'noopener', textContent: 'Завантажити Chrome' })))),
    c.error && el('p', { className: 'no', textContent: c.error }) || '',
    claude.loggedIn ? el('p', { textContent: 'Усе готово. Агенти працюють через ваш акаунт Claude.' })
      : busy ? el('button', { type: 'button', className: 'quiet', textContent: 'Скасувати', onclick: () => api('claude', { cancel: true }) })
      : el('button', { type: 'button', className: 'primary', textContent: c.error ? 'Спробувати ще раз' : claude.installed ? 'Увійти в Claude' : 'Встановити й підключити', onclick: connectClaude }));
}
function renderEngine() { const e = form.engine.value; $('claude-box').hidden = e !== 'claude'; $('api-box').hidden = e !== 'api'; form.budget.disabled = e !== 'api'; }
function openSettings() {
  const s = state.settings;
  form.model.replaceChildren(...state.models.map(m => el('option', { value: m.id, textContent: `${m.name}, ${m.note}` })));
  for (const k of ['engine', 'model', 'effort', 'parallel', 'maxReworks', 'budget']) form[k].value = s[k];
  form.webSearch.checked = s.webSearch; form.apiKey.value = '';
  $('key-hint').textContent = s.hasKey ? 'Ключ додано. Залиште поле порожнім, щоб не змінювати його.' : 'Створіть ключ на platform.claude.com. Він зберігається лише на цьому комп’ютері.';
  $('key-remove').hidden = !s.hasKey;
  claudeKey = ''; renderClaude(); renderEngine();
  $('settings').showModal();
}
for (const x of form.querySelectorAll('[name=engine]')) x.onchange = renderEngine;
$('settings-open').onclick = openSettings;
$('link').onclick = () => { openSettings(); if (!state.settings.ready && state.settings.engine === 'claude') connectClaude(); };
$('settings-close').onclick = () => $('settings').close();
$('key-remove').onclick = async () => { if (await api('settings', { removeKey: true })) { $('settings').close(); toast('Ключ видалено'); } };
form.onsubmit = async e => {
  e.preventDefault();
  if (await api('settings', { engine: form.engine.value, apiKey: form.apiKey.value, model: form.model.value, effort: form.effort.value, parallel: +form.parallel.value, maxReworks: +form.maxReworks.value, budget: +form.budget.value, webSearch: form.webSearch.checked })) { form.apiKey.value = ''; $('settings').close(); toast('Збережено'); }
};

// Оновлення: кнопка з’являється, коли на GitHub є новіша версія.
let updateError = null;
function renderUpdate() {
  const u = state.update, b = $('update');
  b.hidden = !u.version; b.disabled = u.status !== 'available';
  const label = u.status === 'loading' ? `Завантажую ${u.progress}%` : u.status === 'waiting' ? 'Чекаю на агентів' : u.status === 'installing' ? 'Оновлюю…' : `Оновити до ${u.version}`; b.textContent = label;
  // Та сама кнопка є і в налаштуваннях: вікно налаштувань закриває верхню
  const c = $('update-check'); c.textContent = u.version ? label : 'Перевірити оновлення'; c.className = u.version ? 'primary' : 'link'; c.disabled = Boolean(u.version) && b.disabled; c.title = u.version ? b.title : '';
  b.title = u.status === 'waiting' ? 'Оновлення завантажено. Встановлю, щойно агенти закінчать.' : 'Програма закриється на кілька секунд і відкриється знову. Завдання й налаштування збережуться.';
  $('version').firstElementChild.textContent = `Версія ${state.version}.${u.version ? ' Є новіша.' : ''}`;
  if (u.error && u.error !== updateError) toast(u.error); updateError = u.error;
}
async function startUpdate() { const r = await api('update', {}); if (r?.page) window.open(r.page, '_blank', 'noopener'); }
$('update').onclick = startUpdate;
$('update-check').onclick = async e => {
  if (state.update.version) return startUpdate();
  e.target.disabled = true; e.target.textContent = 'Перевіряю…';
  const r = await api('update', { check: true });
  if (r) state.update = r; renderUpdate();
  if (r && !r.version) toast('У вас найновіша версія');
};

// Людина увійшла в Claude в іншому вікні й повернулася: перевіряємо самі.
let checkedAt = 0, seen = null, wasReady = null;
addEventListener('focus', () => {
  if (state.settings.ready !== false || state.settings.engine !== 'claude' || state.connect.step !== 'idle' || Date.now() - checkedAt < 5000) return;
  checkedAt = Date.now(); fetch('/api/claude', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
});
function connect() {
  const events = new EventSource('/api/events');
  events.onmessage = e => {
    state = JSON.parse(e.data);
    if (seen && seen !== state.version) return location.reload(); seen = state.version; // після оновлення беремо нову сторінку
    $('offline').hidden = true; renderUpdate();
    $('link').classList.toggle('on', state.settings.ready);
    if (wasReady === false && state.settings.ready) toast('Claude підключено'); wasReady = state.settings.ready;
    const c = state.connect, busy = !state.settings.ready && { check: 'Підключаю…', download: `Завантажую ${c.progress}%`, install: 'Встановлюю…', login: 'Чекаю на вхід' }[c.step];
    $('link').classList.toggle('busy', Boolean(busy)); $('link').lastElementChild.textContent = state.settings.ready ? 'Claude підключено' : busy || 'Підключити Claude';
    if ($('settings').open) renderClaude();
    $('link').setAttribute('aria-label', $('link').lastElementChild.textContent);
    renderAsks(); renderBoard(); renderAccess(); office.update(state.tasks, state.settings.parallel, state.screens); renderTvHint(); if ($('tv').open) renderScreen(); if (shown === 'map') renderMap();
    if (openId) renderDrawer();
  };
  events.onerror = () => {
    $('offline').hidden = false; $('offline').textContent = state.update?.status === 'installing' ? 'Оновлюю «Вулик». За кілька секунд сторінка під’єднається сама.' : 'Програму зупинено. Запустіть «Вулик» знову, і сторінка під’єднається сама.';
    $('link').classList.remove('on', 'busy'); $('link').lastElementChild.textContent = 'Немає зв’язку'; $('link').setAttribute('aria-label', 'Немає зв’язку');
    if (events.readyState === EventSource.CLOSED) setTimeout(connect, 2000); // браузер здався: пробуємо самі
  };
}
connect();
let saved; try { saved = localStorage.getItem('view'); } catch {}
view(['map', 'office'].includes(saved) ? saved : 'board');
