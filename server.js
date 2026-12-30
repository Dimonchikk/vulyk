import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { MODELS, TaskError, runTask, runDemo } from './agents.js';
import { listFiles, safePath, writeFile } from './files.js';
import { createBrowser } from './browser.js';
import { checkFolder, createToolbox } from './toolbox.js';
import { browse, places } from './folders.js';
import { createUpdater } from './update.js';
import { createConnector, hasBrowser } from './connect.js';
import { claudeStatus, handleMcp, setOwn } from './claude.js';
import { demoPart, overlap, projectText, reviewWave, splitEpic } from './epics.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(await fs.readFile(path.join(here, 'package.json'), 'utf8')).version;
const DATA = process.env.VULYK_DATA || path.join(here, 'data');
const PORT = Number(process.env.PORT) || 4317;
const ORIGINS = [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`];
const HOSTS = ORIGINS.map(o => o.slice(7));
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const ACTIVE = ['planning', 'working', 'reviewing'];
const DEFAULTS = { engine: 'claude', folders: [], apiKey: '', model: 'claude-opus-5-6', effort: 'medium', parallel: 3, maxReworks: 2, budget: 3, webSearch: true };

await fs.mkdir(path.join(DATA, 'tasks'), { recursive: true });
const load = async (name, fallback) => {
  try { return JSON.parse(await fs.readFile(path.join(DATA, name), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error(`Не вдалося прочитати ${name}: ${e.message}`); }
};
const db = await load('tasks.json', { next: 1, tasks: [] });
db.epics ??= [];
const settings = { ...DEFAULTS, ...await load('settings.json', {}) };
for (const t of db.tasks) { t.ask = null; t.access ??= { folders: [], browser: false, commands: false, sites: [], always: [] }; }
for (const t of [...db.tasks, ...db.epics]) if (ACTIVE.includes(t.status)) Object.assign(t, { status: 'failed', error: 'Програму було закрито під час роботи. Натисніть «Продовжити».' });

const browser = createBrowser(DATA);
setOwn(DATA);
let claude = await claudeStatus(), browserFound = await hasBrowser();
const connector = createConnector({ changed: () => changed(), done: refreshClaude });
async function refreshClaude() { claude = await claudeStatus(); browserFound = await hasBrowser(); changed(); pump(); }
const answers = new Map();
const screens = new Map(), shots = new Map(); // екрани агентів живуть лише в пам'яті й на диск не потрапляють
let shotCount = 0;
const running = new Map();
const clients = new Set();
const updater = createUpdater({ version: VERSION, busy: () => running.size > 0, changed: () => changed() });
const dirOf = t => path.join(DATA, 'tasks', t.epic || t.id); // частини проєкту мають спільну папку
const partsOf = e => db.tasks.filter(t => t.epic === e.id);

async function save(name, value) {
  const file = path.join(DATA, name), tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
  await fs.rename(tmp, file);
}
let chain = Promise.resolve();
const persist = (name, value) => (chain = chain.then(() => save(name, value)).catch(e => console.error('Помилка збереження:', e.message)));

const hasKey = () => Boolean(settings.apiKey || process.env.ANTHROPIC_API_KEY);
const ready = () => settings.engine === 'claude' ? claude.loggedIn : hasKey();
const NOT_READY = 'Спершу підключіть Claude у налаштуваннях.';
const state = () => {
  const { apiKey, ...rest } = settings;
  return { version: VERSION, update: updater.info, connect: connector.info, tasks: db.tasks, epics: db.epics, screens: Object.fromEntries(screens), settings: { ...rest, hasKey: hasKey(), ready: ready(), claude, browserFound, platform: process.platform }, models: Object.entries(MODELS).map(([id, m]) => ({ id, name: m.name, note: m.note })) };
};
let timer, unsaved = false;
function changed(keep = true) {
  unsaved ||= keep;
  timer ??= setTimeout(() => {
    timer = undefined;
    if (unsaved) persist('tasks.json', db);
    unsaved = false;
    const data = `data: ${JSON.stringify(state())}\n\n`;
    for (const c of clients) c.write(data);
  }, 80);
}

function explain(e) {
  if (e instanceof TaskError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return 'API-ключ не підійшов. Перевірте його в налаштуваннях.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'Цей ключ не має доступу до вибраної моделі.';
  if (e instanceof Anthropic.RateLimitError) return 'Забагато запитів. Зачекайте хвилину й натисніть «Продовжити».';
  if (e instanceof Anthropic.APIConnectionError) return "Немає зв'язку із сервером ШІ. Перевірте інтернет.";
  if (e instanceof Anthropic.APIError) return `Помилка сервера ШІ (${e.status ?? '?'}): ${e.message}`;
  return `Помилка: ${e.message}`;
}

function pump() {
  const begin = (item, run) => {
    const ctl = new AbortController();
    running.set(item.id, ctl);
    run(item, ctl.signal).finally(() => { running.delete(item.id); changed(); pump(); });
  };
  for (const e of db.epics) {
    if (running.size >= settings.parallel) return;
    if (running.has(e.id)) continue;
    const now = partsOf(e).filter(t => t.wave <= e.wave);
    if (e.status === 'queued') begin(e, split);
    else if (e.status === 'running' && now.length && now.every(t => ['checked', 'done'].includes(t.status))) begin(e, gate);
  }
  for (const task of db.tasks) {
    if (running.size >= settings.parallel) return;
    if (task.status !== 'queued' || running.has(task.id)) continue;
    if (task.epic && db.tasks.some(t => t.epic === task.epic && running.has(t.id) && overlap(t.files, task.files))) continue;
    begin(task, work);
  }
}
// Хвилі великого проєкту
async function split(epic, signal) {
  const job = prepare(epic, signal);
  job.update({ status: 'planning', error: null });
  await finish(job, async () => {
    const { title, parts } = await splitEpic(job);
    job.update({ title, parts, comment: '', waves: Math.max(...parts.map(p => p.wave)), status: 'check' });
    job.log('lead', `План готовий: частин ${parts.length}, хвиль ${epic.waves}`);
  });
}
function openWave(epic, wave) {
  Object.assign(epic, { wave, fixes: 0, review: null, status: 'running' });
  for (const t of partsOf(epic)) if (t.wave === wave && t.status === 'later') t.status = 'queued';
  epic.log.push({ at: Date.now(), who: 'lead', text: `Починає хвилю ${wave}` });
}
function acceptWave(epic, who) {
  for (const t of partsOf(epic)) if (t.wave <= epic.wave && t.status === 'checked') { t.status = 'done'; browser.done(t.id); }
  epic.log.push({ at: Date.now(), who, text: epic.wave < epic.waves ? `Прийнято хвилю ${epic.wave}` : 'Прийнято проєкт' });
  if (epic.wave < epic.waves) openWave(epic, epic.wave + 1); else epic.status = 'done';
}
async function gate(epic, signal) {
  const job = prepare(epic, signal);
  job.update({ status: 'reviewing', error: null });
  await finish(job, async () => {
    const review = await reviewWave(job, partsOf(epic)), byUser = Boolean(epic.comment);
    signal.throwIfAborted();
    job.log('arch', review.passed ? `Хвиля ${epic.wave}: зауважень немає` : `Хвиля ${epic.wave}: зауважень ${review.issues.length}`);
    Object.assign(epic, { review, comment: '' });
    if (!review.passed && (byUser || epic.fixes < settings.maxReworks)) {
      if (!byUser) epic.fixes++;
      for (const t of partsOf(epic)) {
        const issues = review.issues.filter(i => i.part === t.part).map(i => i.text);
        if (issues.length) Object.assign(t, { status: 'queued', review: { passed: false, summary: review.summary, issues } });
      }
      epic.status = 'running';
    } else if (review.passed && epic.auto && epic.wave < epic.waves) acceptWave(epic, 'lead');
    else epic.status = 'accept'; // останнє слово завжди за замовником
  });
}
function prepare(task, signal) {
  const update = patch => { if (!signal.aborted) { Object.assign(task, patch); changed(); } };
  const log = (who, text) => { if (signal.aborted) return; task.log.push({ at: Date.now(), who, text: String(text).slice(0, 300) }); task.log = task.log.slice(-200); if (text.startsWith?.('Шукає в інтернеті: ')) show(who, { kind: 'search', title: text.slice(19), lines: [] }); changed(); };
  const show = (who, { image, done, ...s }) => {
    if (signal.aborted) return;
    const old = screens.get(task.id);
    if (done) { if (!old) return; screens.set(task.id, { ...old, done }); return changed(false); }
    if (image) { shots.set(task.id, image); s.shot = ++shotCount; }
    screens.set(task.id, { who, at: Date.now(), ...s }); changed(false);
  };
  let line = Promise.resolve();
  const ask = q => (line = line.catch(() => {}).then(() => {
    signal.throwIfAborted();
    if (task.access.always.includes(q.kind)) return { allow: true };
    return new Promise((ok, no) => {
      const id = randomUUID();
      const stop = () => { answers.delete(id); no(new Error('aborted')); };
      signal.addEventListener('abort', stop, { once: true });
      answers.set(id, a => {
        answers.delete(id); signal.removeEventListener('abort', stop);
        if (a.allow && a.always && q.always) task.access.always.push(q.kind);
        update({ ask: null }); log('you', `${a.allow ? 'Дозволено' : 'Відмовлено'}: ${q.text}`); ok(a);
      });
      update({ ask: { id, ...q } });
    });
  }));
  const dir = dirOf(task);
  // Список папок живий: дозвіл діє одразу, а прибрана в програмі папка одразу закривається.
  const access = { ...task.access, get folders() { return task.access.folders.filter(f => settings.folders.includes(f)); }, get refused() { return task.access.refused || []; } };
  const epic = task.epic && db.epics.find(e => e.id === task.epic), team = () => epic ? [epic, ...partsOf(epic)] : [task]; // у проєкті рішення спільне для всіх частин
  const remember = (key, full) => { for (const t of team()) t.access = { ...t.access, [key]: [...new Set([...(t.access[key] || []), full])] }; };
  const grant = async full => { if (!settings.folders.includes(full)) { settings.folders.push(full); await persist('settings.json', settings); } remember('folders', full); changed(); };
  const refuse = full => { remember('refused', full); changed(); };
  const makeBox = (say, who) => createToolbox({ show: s => show(who, s), places: ['review', 'arch'].includes(who) ? null : places, grant, refuse, dir, taskId: task.id, access, dataDir: DATA, backupDir: path.join(DATA, 'backups', task.id), browser, ask, log: say, signal, owned: task.epic ? task.files : null });
  const client = !task.demo && settings.engine === 'api' && hasKey() ? new Anthropic({ apiKey: settings.apiKey || process.env.ANTHROPIC_API_KEY }) : null;
  update({ model: task.demo ? null : settings.model });
  return { task, dir, makeBox, show, ask, client, settings: { ...settings }, signal, log, update, port: PORT, dataDir: DATA };
}
async function work(task, signal) {
  const job = prepare(task, signal), epic = task.epic && db.epics.find(e => e.id === task.epic);
  await finish(job, async () => {
    if (task.demo) await (epic ? demoPart(job) : runDemo(job));
    else await runTask({ ...job, project: epic ? projectText(epic, partsOf(epic), task) : '' });
    job.update({ status: epic && task.review?.passed ? 'checked' : 'approval' });
  });
}
async function finish({ task, signal, update, log }, run) {
  try {
    if (!task.demo && !ready()) throw new TaskError(NOT_READY);
    await run();
  } catch (e) {
    if (!signal.aborted) { update({ status: 'failed', error: explain(e) }); log('system', task.error); }
  } finally { screens.delete(task.id); shots.delete(task.id); }
}

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
async function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'Потрібен JSON.');
  const parts = []; let size = 0;
  for await (const c of req) { if ((size += c.length) > 30e6) throw new HttpError(413, 'Файли завеликі: разом до 20 МБ.'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new HttpError(400, 'Пошкоджений запит.'); }
}
const json = (res, value, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };

async function sendFile(res, file, headers = {}) {
  let data;
  try { data = await fs.readFile(file); } catch { throw new HttpError(404, 'Файл не знайдено.'); }
  const type = TYPES[path.extname(file).toLowerCase()] || 'text/plain';
  res.writeHead(200, { 'content-type': /^(text|application\/json|image\/svg)/.test(type) ? `${type}; charset=utf-8` : type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...headers });
  res.end(data);
}
function launch(cmd, args) { const p = spawn(cmd, args, { detached: true, stdio: 'ignore' }); p.on('error', () => {}); p.unref(); return p; }
const openPath = target => launch(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [target]);

const actions = {
  approve(t) { if (t.status !== 'approval') throw new HttpError(409, 'Завдання ще не чекає на рішення.'); t.status = t.epic ? 'checked' : 'done'; if (!t.epic) browser.done(t.id); },
  return(t, b) {
    if (t.epic && t.status !== 'approval') throw new HttpError(409, 'Цю частину вже перевірено. Напишіть зауваження до всього проєкту.');
    if (!['approval', 'done'].includes(t.status)) throw new HttpError(409, 'Завдання ще в роботі.');
    const text = String(b.comment || '').trim();
    if (!text) throw new HttpError(400, 'Напишіть, що змінити.');
    t.feedback.push(text.slice(0, 20000)); t.status = 'queued'; t.review = null; delete t.access.refused; // після зауваження агент може попросити папку ще раз
    t.log.push({ at: Date.now(), who: 'you', text: `Повернуто: ${text.slice(0, 200)}` });
  },
  stop(t) {
    if (t.status !== 'queued' && !running.has(t.id)) throw new HttpError(409, 'Завдання не виконується.');
    running.get(t.id)?.abort();
    Object.assign(t, { status: 'failed', ask: null, error: 'Зупинено вами.' });
  },
  retry(t) {
    if (t.status !== 'failed') throw new HttpError(409, 'Завдання не зупинене.');
    if (running.has(t.id)) throw new HttpError(409, 'Агент ще завершує роботу. Спробуйте за мить.');
    Object.assign(t, { status: 'queued', error: null }); delete t.access.refused;
  },
  open(t) { openPath(dirOf(t)); },
  answer(t, b) {
    const done = t.ask && t.ask.id === b.id && answers.get(t.ask.id);
    if (!done) throw new HttpError(409, 'Цей запит уже неактуальний.');
    done({ allow: b.allow === true, always: b.always === true });
  },
};

const epicActions = {
  start(e) {
    if (e.status !== 'check') throw new HttpError(409, 'План ще не готовий.');
    e.parts.forEach((p, i) => db.tasks.push({ id: randomUUID(), num: `${e.num}.${i + 1}`, epic: e.id, part: i + 1, wave: p.wave, files: p.files, title: p.title, brief: p.task, status: 'later', round: 0,
      plan: { title: p.title, steps: [p.task], criteria: p.criteria, assumptions: [] }, review: null, report: '', feedback: [], log: [], cost: 0, error: null, ask: null,
      access: { ...e.access, sites: [], always: [] }, engine: e.engine, demo: e.demo, createdAt: Date.now() }));
    e.log.push({ at: Date.now(), who: 'you', text: 'Затверджено план' });
    openWave(e, 1);
  },
  accept(e) { if (e.status !== 'accept') throw new HttpError(409, 'Хвиля ще не готова.'); acceptWave(e, 'you'); },
  return(e, b) {
    if (!['check', 'accept', 'done'].includes(e.status)) throw new HttpError(409, 'Проєкт ще в роботі.');
    const text = String(b.comment || '').trim();
    if (!text) throw new HttpError(400, 'Напишіть, що змінити.');
    e.log.push({ at: Date.now(), who: 'you', text: `Зауваження: ${text.slice(0, 200)}` }); for (const x of [e, ...partsOf(e)]) delete x.access.refused;
    Object.assign(e, { comment: text.slice(0, 20000), fixes: 0, status: e.status === 'check' ? 'queued' : 'running' });
  },
  auto(e, b) { e.auto = b.on === true; },
  stop(e) {
    if (['done', 'failed'].includes(e.status)) throw new HttpError(409, 'Проєкт не виконується.');
    running.get(e.id)?.abort();
    for (const t of partsOf(e)) if (t.status === 'queued' || running.has(t.id)) actions.stop(t);
    Object.assign(e, { status: 'failed', error: 'Зупинено вами.' });
  },
  resume(e) {
    const parts = partsOf(e), stopped = parts.filter(t => t.status === 'failed');
    if (e.status !== 'failed' && !stopped.length) throw new HttpError(409, 'Проєкт не зупинено.');
    if (running.has(e.id) || stopped.some(t => running.has(t.id))) throw new HttpError(409, 'Агент ще завершує роботу. Спробуйте за мить.');
    for (const t of stopped) Object.assign(t, { status: 'queued', error: null });
    if (e.status === 'failed') Object.assign(e, { error: null, status: parts.length ? 'running' : 'queued' });
  },
  open(e) { openPath(dirOf(e)); },
};
async function saveAttached(t, files) {
  await fs.mkdir(dirOf(t), { recursive: true });
  for (const f of Array.isArray(files) ? files.slice(0, 20) : []) {
    const name = path.basename(String(f.name).replace(/\\/g, '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_');
    if (name && !/^\.+$/.test(name)) await writeFile(dirOf(t), `матеріали/${name}`, Buffer.from(String(f.data), 'base64'));
  }
}

async function route(req, res) {
  if (!HOSTS.includes(req.headers.host)) throw new HttpError(403, 'Доступ лише з цього комп’ютера.');
  const { pathname } = new URL(req.url, ORIGINS[0]);
  const parts = pathname.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { throw new HttpError(400, 'Хибна адреса.'); } });
  if (parts[0] === 'mcp') return handleMcp(req, res, body);
  const mutating = req.method !== 'GET';
  if (mutating && !ORIGINS.includes(req.headers.origin)) throw new HttpError(403, 'Запит відхилено.');
  const find = id => db.tasks.find(t => t.id === id) || (() => { throw new HttpError(404, 'Завдання не знайдено.'); })();

  if (parts[0] === 'files' && !mutating) {
    const t = db.epics.find(e => e.id === parts[1]) || find(parts[1]);
    let file;
    try { file = await safePath(dirOf(t), parts.slice(2).join('/')); } catch { throw new HttpError(404, 'Файл не знайдено.'); }
    // Створені агентом сторінки ізольовані: вони не мають доступу до програми.
    return sendFile(res, file, { 'content-security-policy': 'sandbox allow-scripts allow-modals allow-forms' });
  }
  if (parts[0] !== 'api') {
    if (mutating) throw new HttpError(405, 'Не підтримується.');
    const name = pathname === '/' ? 'index.html' : parts.join('/');
    if (!['index.html', 'app.js', 'office.js', 'screen.js', 'map.js', 'theme.js', 'style.css', 'icon.svg'].includes(name)) throw new HttpError(404, 'Не знайдено.');
    return sendFile(res, path.join(here, 'public', name), { 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  }
  const [, area, id, action] = parts;
  if (area === 'ping') return json(res, { app: 'vulyk' });
  if (area === 'state' && !mutating) return json(res, state());
  if (area === 'shot' && !mutating) {
    const s = shots.get(id);
    if (!s) throw new HttpError(404, 'Знімка немає.');
    res.writeHead(200, { 'content-type': s.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    return res.end(s.data);
  }
  if (area === 'events' && !mutating) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(`data: ${JSON.stringify(state())}\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  if (area === 'claude' && req.method === 'POST') {
    const b = await body(req);
    if (b.connect === true) { connector.start(); return json(res, { ok: true }); }
    if (b.cancel === true) { connector.cancel(); return json(res, { ok: true }); }
    if (b.code !== undefined) { try { connector.code(b.code); } catch (e) { throw new HttpError(400, e.message); } return json(res, { ok: true }); }
    await refreshClaude();
    return json(res, claude);
  }
  if (area === 'update' && req.method === 'POST') {
    const b = await body(req);
    if (b.check !== true) return json(res, updater.install());
    try { return json(res, await updater.check()); } catch (e) { throw new HttpError(502, e.limited ? e.message : 'Не вдалося перевірити оновлення. Перевірте інтернет.'); }
  }
  if (area === 'folders' && req.method === 'POST') {
    const b = await body(req);
    let full;
    if (b.browse === true) { try { return json(res, await browse(b.path, DATA)); } catch (e) { throw new HttpError(400, e.message); } }
    if (b.remove) settings.folders = settings.folders.filter(f => f !== b.remove);
    else {
      try { full = await checkFolder(b.path, DATA); } catch (e) { throw new HttpError(400, e.message); }
      if (!settings.folders.includes(full)) settings.folders.push(full);
    }
    await persist('settings.json', settings); changed();
    return json(res, { ok: true, folder: full });
  }
  if (area === 'settings' && req.method === 'POST') {
    const b = await body(req);
    if (['claude', 'api'].includes(b.engine)) settings.engine = b.engine;
    const int = (v, lo, hi, old) => Number.isInteger(v) && v >= lo && v <= hi ? v : old;
    if (typeof b.apiKey === 'string' && b.apiKey.trim()) settings.apiKey = b.apiKey.trim();
    if (b.removeKey === true) settings.apiKey = '';
    if (Object.hasOwn(MODELS, b.model)) settings.model = b.model;
    if (['low', 'medium', 'high'].includes(b.effort)) settings.effort = b.effort;
    settings.parallel = int(b.parallel, 1, 8, settings.parallel);
    settings.maxReworks = int(b.maxReworks, 0, 5, settings.maxReworks);
    if (typeof b.budget === 'number' && b.budget >= 0.1 && b.budget <= 100) settings.budget = b.budget;
    if (typeof b.webSearch === 'boolean') settings.webSearch = b.webSearch;
    await persist('settings.json', settings);
    changed(); pump();
    return json(res, { ok: true });
  }
  if (area === 'epics' && id) {
    const e = db.epics.find(e => e.id === id);
    if (!e) throw new HttpError(404, 'Проєкт не знайдено.');
    if (action === 'files' && !mutating) return json(res, await listFiles(dirOf(e)));
    if (!action && req.method === 'DELETE') {
      const all = partsOf(e);
      if ([e, ...all].some(t => running.has(t.id))) throw new HttpError(409, 'Спершу зупиніть проєкт.');
      for (const t of all) browser.done(t.id);
      await fs.rm(dirOf(e), { recursive: true, force: true });
      db.tasks = db.tasks.filter(t => t.epic !== e.id); db.epics.splice(db.epics.indexOf(e), 1); changed();
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && Object.hasOwn(epicActions, action)) {
      epicActions[action](e, await body(req)); changed(); pump();
      return json(res, { ok: true });
    }
  }
  if (area === 'tasks') {
    if (!id && req.method === 'POST') {
      const b = await body(req);
      const brief = String(b.brief || '').trim();
      if (!brief) throw new HttpError(400, 'Опишіть завдання.');
      if (brief.length > 100000) throw new HttpError(400, 'Опис задовгий. Додайте його файлом.');
      if (!b.demo && !ready()) throw new HttpError(400, NOT_READY);
      const want = b.access || {};
      const access = { folders: settings.folders.filter(f => Array.isArray(want.folders) && want.folders.includes(f)), browser: want.browser === true, commands: want.commands === true, sites: [], always: [] };
      const common = { id: randomUUID(), num: db.next++, title: brief.split('\n')[0].slice(0, 80), brief, status: 'queued', review: null, log: [], cost: 0, error: null, ask: null, access, engine: settings.engine, demo: b.demo === true, createdAt: Date.now() };
      const t = b.epic === true ? { ...common, parts: [], wave: 0, waves: 0, fixes: 0, comment: '', auto: b.auto === true } : { ...common, round: 0, plan: null, report: '', feedback: [] };
      await saveAttached(t, b.files);
      (b.epic === true ? db.epics : db.tasks).push(t); changed(); pump();
      return json(res, { id: t.id }, 201);
    }
    const t = find(id);
    if (action === 'files' && !mutating) return json(res, await listFiles(dirOf(t)));
    if (!action && req.method === 'DELETE') {
      if (t.epic) throw new HttpError(409, 'Це частина проєкту. Видалити можна лише весь проєкт.');
      if (running.has(t.id)) throw new HttpError(409, 'Спершу зупиніть завдання.');
      browser.done(t.id);
      await fs.rm(dirOf(t), { recursive: true, force: true });
      db.tasks.splice(db.tasks.indexOf(t), 1); changed();
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && Object.hasOwn(actions, action)) {
      actions[action](t, await body(req)); changed(); pump();
      return json(res, { ok: true });
    }
  }
  throw new HttpError(404, 'Не знайдено.');
}

function openApp() {
  const url = ORIGINS[0];
  // На Windows відкриваємо окремим вікном через Edge, на інших системах у браузері.
  if (process.platform === 'win32') launch('cmd', ['/c', 'start', '', 'msedge', `--app=${url}`]);
  else openPath(url);
}
const server = http.createServer((req, res) => route(req, res).catch(e => {
  if (!(e instanceof HttpError)) console.error(e);
  if (res.headersSent) return res.end();
  json(res, { error: e instanceof HttpError ? e.message : 'Внутрішня помилка.' }, e instanceof HttpError ? e.code : 500);
}));
server.on('error', async e => {
  if (e.code === 'EADDRINUSE') {
    const ping = await fetch(`${ORIGINS[0]}/api/ping`).then(r => r.json()).catch(() => null);
    if (ping?.app === 'vulyk') { console.log('Вулик уже запущено.'); if (process.argv.includes('--open')) openApp(); process.exit(0); }
    console.error(`Порт ${PORT} зайнятий іншою програмою. Задайте інший через змінну PORT.`);
  } else console.error(e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Вулик працює: ${ORIGINS[0]}\nЩоб закрити програму, закрийте це вікно.`);
  if (process.argv.includes('--open')) openApp();
  // Після оновлення вікно зазвичай уже відкрите й під’єднається саме
  if (process.argv.includes('--updated')) setTimeout(() => { if (!clients.size) openApp(); }, 9000);
  updater.start(); pump();
  setTimeout(() => { if (!running.size) connector.refresh(); }, 60000).unref();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { for (const c of running.values()) c.abort(); connector.cancel(); await browser.close(); process.exit(0); });
