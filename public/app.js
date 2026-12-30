import { createOffice } from '/office.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null && k !== false)); return n; };
const COLUMNS = [
  { name: 'Черга', of: ['queued'], empty: 'Нових завдань немає.' },
  { name: 'В роботі', of: ['planning', 'working', 'reviewing'], empty: 'Агенти вільні.' },
  { name: 'Потрібні ви', of: ['approval', 'failed'], cls: 'yours', empty: 'Тут з’являться результати на ваше рішення.' },
  { name: 'Готово', of: ['done'], empty: 'Ще нічого не прийнято.' },
];
const STATUS = { queued: 'У черзі', planning: 'Складає план', working: 'Виконує', reviewing: 'Перевіряє', approval: 'Чекає на ваше рішення', failed: 'Зупинено', done: 'Прийнято' };
const WHO = { plan: 'Планувальник', work: 'Виконавець', review: 'Контролер', you: 'Ви', system: 'Програма' };
let state = { tasks: [], settings: {}, models: [] }, openId = null, sections = {}, attached = [], returnFocus = null;

let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4500); }
async function api(path, data, method = 'POST') {
  try {
    const r = await fetch(`/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data ?? {}) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error);
    return out;
  } catch (e) { toast(e instanceof TypeError ? 'Програма не відповідає. Перевірте, чи її запущено.' : e.message); return null; }
}

const office = createOffice({ canvas: $('canvas'), labels: $('labels'), folders: $('folders-map'), onOpen: open });
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
function view(name) {
  const on = name === 'office';
  $('office').hidden = !on; $('board').hidden = on;
  $('to-office').setAttribute('aria-pressed', on); $('to-board').setAttribute('aria-pressed', !on);
  office.show(on); store('view', name);
}
$('to-office').onclick = () => view('office'); $('to-board').onclick = () => view('board');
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
function renderAsks() {
  const list = state.tasks.filter(t => t.ask), key = list.map(t => t.ask.id).join();
  if (key !== askKey) { askKey = key; $('asks').replaceChildren(...list.map(t => askBox(t))); }
  const n = list.length + state.tasks.filter(t => t.status === 'approval').length;
  document.title = n ? `(${n}) Вулик` : 'Вулик';
}

function card(t) {
  const stage = ['planning', 'working', 'reviewing'].indexOf(t.status);
  const last = t.log.at(-1);
  const b = el('button', { className: 'card', onclick: () => open(t.id) },
    el('strong', { textContent: t.title }),
    el('small', { className: t.status === 'failed' ? 'err' : t.ask ? 'wait' : '', textContent: t.status === 'failed' ? t.error : t.ask ? 'Чекає на ваш дозвіл' : stage >= 0 ? `${WHO[last?.who] ?? 'Агент'}: ${last?.text ?? ''}` : t.status === 'approval' && t.review && !t.review.passed ? 'Готово, але контролер має зауваження' : STATUS[t.status] }),
    el('small', { textContent: `№${t.num}${t.demo ? ', демо' : t.engine === 'api' ? `, приблизно $${t.cost.toFixed(2)}` : ''}` }));
  if (stage >= 0) b.append(el('span', { className: 'track' }, ...[0, 1, 2].map(i => el('i', { className: i < stage ? 'ok' : i === stage ? 'now' : '' }))));
  b.dataset.id = t.id;
  return b;
}
function renderBoard() {
  const focus = document.activeElement?.dataset?.id;
  $('board').replaceChildren(...COLUMNS.map(c => {
    const list = state.tasks.filter(t => c.of.includes(t.status));
    if (c.name !== 'Черга') list.reverse();
    return el('div', { className: `col ${c.cls || ''}${list.length ? ' has' : ''}` }, el('h2', {}, c.name, el('span', { textContent: list.length })), ...(list.length ? list.map(card) : [el('p', { className: 'empty', textContent: c.empty })]));
  }));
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
const ul = (tag, items) => el(tag, {}, ...items.map(textContent => el('li', { textContent })));
const act = (t, name, data) => api(`tasks/${t.id}/${name}`, data);

function decision(t) {
  if (t.status === 'approval' || t.status === 'done') {
    const text = el('textarea', { rows: 3, placeholder: 'Наприклад: зроби коротше і додай ціни в гривнях' });
    text.setAttribute('aria-label', 'Що змінити');
    return el('div', { className: t.status === 'approval' ? 'decide' : '' },
      t.status === 'approval' && t.review && el('p', { textContent: `Контролер: ${t.review.summary}` }),
      t.status === 'approval' && t.review?.issues.length > 0 && ul('ul', t.review.issues),
      el('h3', { textContent: 'Що змінити?' }), text,
      el('div', { className: 'bar' },
        el('button', { className: 'quiet', textContent: 'Повернути агентам', onclick: () => text.value.trim() ? act(t, 'return', { comment: text.value }) : (toast('Напишіть, що змінити.'), text.focus()) }),
        t.status === 'approval' && el('button', { className: 'primary', textContent: 'Прийняти', onclick: async () => { if (await act(t, 'approve')) toast('Прийнято'); } })));
  }
  if (t.status === 'failed') return el('div', { className: 'decide' }, el('p', { textContent: t.error }), el('button', { className: 'primary', textContent: 'Продовжити', onclick: () => act(t, 'retry') }));
  return el('div', { className: 'bar' }, el('button', { className: 'quiet', textContent: 'Зупинити', onclick: () => act(t, 'stop') }));
}
async function files(t, node) {
  const list = await fetch(`/api/tasks/${t.id}/files`).then(r => r.ok ? r.json() : []).catch(() => []);
  const preview = el('div');
  const show = async f => {
    const url = `/files/${t.id}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    if (/\.html?$/i.test(f.path)) { const i = el('iframe', { className: 'preview', src: url, title: f.path }); i.setAttribute('sandbox', 'allow-scripts allow-modals allow-forms'); preview.replaceChildren(i); }
    else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(f.path)) preview.replaceChildren(el('img', { className: 'preview', src: url, alt: f.path }));
    else if (/\.(pdf|docx?|xlsx?|zip|pptx?)$/i.test(f.path) || f.size > 1e6) preview.replaceChildren(el('p', { textContent: 'Цей файл зручніше відкрити з папки.' }));
    else preview.replaceChildren(el('pre', { className: 'preview', textContent: await fetch(url).then(r => r.text()).catch(() => 'Не вдалося відкрити файл.') }));
  };
  node.replaceChildren(...list.length ? [el('h3', { textContent: 'Файли' }), el('div', { className: 'files' }, ...list.map(f => el('button', { textContent: f.path, onclick: () => show(f) }))), preview,
    el('div', { className: 'bar' }, el('button', { className: 'quiet', textContent: 'Відкрити папку', onclick: () => act(t, 'open') }))] : []);
}
function renderDrawer() {
  const t = state.tasks.find(t => t.id === openId);
  if (!t) return close();
  section('head', [t.title, t.status, t.round, t.cost], () => [
    el('div', { className: 'top' }, el('h2', { textContent: t.title }), el('button', { className: 'quiet', id: 'drawer-close', textContent: 'Закрити', onclick: close })),
    el('p', { className: 'meta', textContent: `№${t.num}. ${STATUS[t.status]}${t.round > 1 ? `, коло ${t.round}` : ''}. ${t.demo ? 'Демо, ШІ не викликається.' : t.engine === 'api' ? `Витрачено приблизно $${t.cost.toFixed(2)}.` : ''}` })]);
  section('ask', t.ask, () => t.ask && askBox(t, true));
  section('decision', [t.status, t.error, t.review, t.feedback.length], () => decision(t));
  section('report', t.report, () => t.report && [el('h3', { textContent: 'Звіт виконавця' }), el('p', { textContent: t.report })]);
  section('files', [t.status, t.log.filter(l => /^(Записує|Редагує|Переміщує|Видаляє)/.test(l.text)).length], node => { files(t, node); return [...node.childNodes]; });
  section('brief', [t.brief, t.feedback], () => [el('h3', { textContent: 'Завдання' }), el('p', { textContent: t.brief }), t.feedback.length > 0 && el('h3', { textContent: 'Ваші зауваження' }), t.feedback.length > 0 && ul('ol', t.feedback)]);
  section('plan', t.plan, () => t.plan && [el('h3', { textContent: 'План' }), ul('ol', t.plan.steps), el('h3', { textContent: 'За чим перевіряють' }), ul('ul', t.plan.criteria), t.plan.assumptions.length > 0 && el('h3', { textContent: 'Припущення' }), t.plan.assumptions.length > 0 && ul('ul', t.plan.assumptions)]);
  section('log', t.log, () => t.log.length > 0 && [el('h3', { textContent: 'Хід роботи' }), el('ul', { className: 'log' }, ...t.log.slice().reverse().map(l => el('li', {}, el('time', { textContent: new Date(l.at).toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' }) }), el('b', { textContent: WHO[l.who] }), el('span', { textContent: l.text }))))]);
  section('delete', t.status, () => ['done', 'failed', 'approval'].includes(t.status) && el('div', { className: 'bar' }, el('button', { className: 'danger link', textContent: 'Видалити завдання', onclick: () => { if (confirm(`Видалити завдання «${t.title}» разом з усіма його файлами? Відновити їх не вийде.`)) api(`tasks/${t.id}`, {}, 'DELETE'); } })));
}
function open(id) { returnFocus = id; openId = id; sections = {}; $('drawer').replaceChildren(); $('drawer').hidden = false; renderDrawer(); $('drawer').scrollTop = 0; $('drawer-close')?.focus(); }
function close() { openId = null; $('drawer').hidden = true; if (returnFocus) $('board').querySelector(`[data-id="${returnFocus}"]`)?.focus(); returnFocus = null; }
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('folders').hidden) { toggleFolders(false); $('folders-open').focus(); } else if (e.key === 'Escape' && openId && !$('settings').open) close(); });

const picked = new Set(), use = { browser: false, commands: false };
const base = p => p.split(/[\\/]/).filter(Boolean).at(-1);
function renderAccess() {
  const all = state.settings.folders || [];
  for (const f of picked) if (!all.includes(f)) picked.delete(f);
  $('folders-open').textContent = picked.size ? `Папки: ${picked.size}` : 'Папки'; $('folders-open').classList.toggle('on', picked.size > 0);
  $('use-browser').setAttribute('aria-pressed', use.browser); $('use-commands').setAttribute('aria-pressed', use.commands);
  $('given').textContent = [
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
  $('folders').replaceChildren(...rows.length ? rows : [el('p', { className: 'hint', textContent: 'Виберіть папки, з якими агент може працювати. До решти файлів доступу не буде.' })],
    el('div', { className: 'add' }, el('button', { type: 'button', className: 'quiet', textContent: 'Вибрати…', onclick: () => addFolder({ pick: true }) }), path, el('button', { type: 'button', className: 'quiet', textContent: 'Додати', onclick: add })));
}
function toggleFolders(on) { $('folders').hidden = !on; $('folders-open').setAttribute('aria-expanded', on); if (on) { folderKey = ''; renderFolders(); } }
$('folders-open').onclick = () => toggleFolders($('folders').hidden);
addEventListener('pointerdown', e => { if (!e.target.closest('.pop')) toggleFolders(false); });
for (const k of ['browser', 'commands']) $(`use-${k}`).onclick = () => { use[k] = !use[k]; renderAccess(); };
$('attach').onchange = e => { attached = [...e.target.files]; renderAccess(); };
const read = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok({ name: f.name, data: r.result.split(',')[1] || '' }); r.onerror = () => no(r.error); r.readAsDataURL(f); });
let sending = false;
async function send(demo) {
  const brief = $('brief').value.trim() || (demo ? 'Напиши коротке оголошення про відкриття майстерні' : '');
  if (!brief) { toast('Опишіть, що треба зробити.'); return $('brief').focus(); }
  if (!demo && !state.settings.ready) { toast('Спершу підключіть Claude.'); return openSettings(); }
  if (attached.reduce((n, f) => n + f.size, 0) > 20e6) return toast('Файли завеликі: разом до 20 МБ.');
  if (sending) return;
  sending = true;
  try {
    if (await api('tasks', { brief, demo, access: { folders: [...picked], ...use }, files: await Promise.all(attached.map(read)) })) { $('composer').reset(); attached = []; picked.clear(); use.browser = use.commands = false; renderAccess(); }
  } catch { toast('Не вдалося прочитати файл.'); } finally { sending = false; }
}
$('composer').onsubmit = e => { e.preventDefault(); send(false); };
$('demo').onclick = () => send(true);
$('brief').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(false); };

const form = $('settings-form');
function renderClaude() {
  const { claude, platform } = state.settings, shell = platform === 'win32' ? 'PowerShell' : 'терміналі';
  const again = el('button', { type: 'button', className: 'quiet', textContent: 'Перевірити', onclick: async () => { again.disabled = true; const c = await api('claude', {}); if (c) { state.settings.claude = c; toast(c.loggedIn ? 'Claude підключено' : c.installed ? 'Ще не виконано вхід' : 'Claude Code не знайдено'); } renderClaude(); } });
  const code = text => el('div', { className: 'cmd' }, el('code', { textContent: text }), el('button', { type: 'button', className: 'quiet', textContent: 'Копіювати', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Скопійовано')) }));
  if (claude.loggedIn) $('claude-box').replaceChildren(el('p', { textContent: 'Підключено. Агенти працюють через Claude Code на цьому комп’ютері.' }));
  else if (claude.installed) $('claude-box').replaceChildren(el('p', { textContent: `Claude Code встановлено. Увійдіть у ньому у свій акаунт: виконайте цю команду в ${shell}, а потім натисніть «Перевірити».` }), code('claude auth login'), again);
  else $('claude-box').replaceChildren(el('p', { textContent: `Потрібна програма Claude Code. Виконайте цю команду в ${shell}, а потім натисніть «Перевірити».` }),
    code(platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'), again);
}
function renderEngine() { const e = form.engine.value; $('claude-box').hidden = e !== 'claude'; $('api-box').hidden = e !== 'api'; form.budget.disabled = e !== 'api'; }
function openSettings() {
  const s = state.settings;
  form.model.replaceChildren(...state.models.map(m => el('option', { value: m.id, textContent: `${m.name}, ${m.note}` })));
  for (const k of ['engine', 'model', 'effort', 'parallel', 'maxReworks', 'budget']) form[k].value = s[k];
  form.webSearch.checked = s.webSearch; form.apiKey.value = '';
  $('key-hint').textContent = s.hasKey ? 'Ключ додано. Залиште поле порожнім, щоб не змінювати його.' : 'Створіть ключ на platform.claude.com. Він зберігається лише на цьому комп’ютері.';
  $('key-remove').hidden = !s.hasKey;
  renderClaude(); renderEngine();
  $('settings').showModal();
}
for (const x of form.querySelectorAll('[name=engine]')) x.onchange = renderEngine;
$('settings-open').onclick = $('link').onclick = openSettings;
$('settings-close').onclick = () => $('settings').close();
$('key-remove').onclick = async () => { if (await api('settings', { removeKey: true })) { $('settings').close(); toast('Ключ видалено'); } };
form.onsubmit = async e => {
  e.preventDefault();
  if (await api('settings', { engine: form.engine.value, apiKey: form.apiKey.value, model: form.model.value, effort: form.effort.value, parallel: +form.parallel.value, maxReworks: +form.maxReworks.value, budget: +form.budget.value, webSearch: form.webSearch.checked })) { form.apiKey.value = ''; $('settings').close(); toast('Збережено'); }
};

const events = new EventSource('/api/events');
events.onmessage = e => {
  state = JSON.parse(e.data);
  $('offline').hidden = true;
  $('link').classList.toggle('on', state.settings.ready);
  $('link').lastElementChild.textContent = state.settings.ready ? 'Claude підключено' : 'Підключити Claude';
  $('link').setAttribute('aria-label', $('link').lastElementChild.textContent);
  renderAsks(); renderBoard(); renderAccess(); office.update(state.tasks, state.settings.parallel);
  if (openId) renderDrawer();
};
events.onerror = () => { $('offline').hidden = false; };
let saved; try { saved = localStorage.getItem('view'); } catch {}
view(saved === 'office' ? 'office' : 'board');
