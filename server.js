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
import { claudeStatus, handleMcp } from './claude.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.VULYK_DATA || path.join(here, 'data');
const PORT = Number(process.env.PORT) || 4317;
const ORIGINS = [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`];
const HOSTS = ORIGINS.map(o => o.slice(7));
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const ACTIVE = ['planning', 'working', 'reviewing'];
const DEFAULTS = { engine: 'claude', folders: [], apiKey: '', model: 'claude-opus-5-6', effort: 'medium', parallel: 2, maxReworks: 2, budget: 3, webSearch: true };

await fs.mkdir(path.join(DATA, 'tasks'), { recursive: true });
const load = async (name, fallback) => {
  try { return JSON.parse(await fs.readFile(path.join(DATA, name), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error(`Не вдалося прочитати ${name}: ${e.message}`); }
};
const db = await load('tasks.json', { next: 1, tasks: [] });
const settings = { ...DEFAULTS, ...await load('settings.json', {}) };
for (const t of db.tasks) { t.ask = null; t.access ??= { folders: [], browser: false, commands: false, sites: [], always: [] }; }
for (const t of db.tasks) if (ACTIVE.includes(t.status)) Object.assign(t, { status: 'failed', error: 'Програму було закрито під час роботи. Натисніть «Продовжити».' });

const browser = createBrowser(DATA);
let claude = await claudeStatus();
const answers = new Map();
const running = new Map();
const clients = new Set();
const dirOf = t => path.join(DATA, 'tasks', t.id);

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
  return { tasks: db.tasks, settings: { ...rest, hasKey: hasKey(), ready: ready(), claude, platform: process.platform }, models: Object.entries(MODELS).map(([id, m]) => ({ id, name: m.name, note: m.note })) };
};
let timer;
function changed() {
  timer ??= setTimeout(() => {
    timer = undefined;
    persist('tasks.json', db);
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
  for (const task of db.tasks) {
    if (running.size >= settings.parallel) return;
    if (task.status !== 'queued' || running.has(task.id)) continue;
    const ctl = new AbortController();
    running.set(task.id, ctl);
    work(task, ctl.signal).finally(() => { running.delete(task.id); changed(); pump(); });
  }
}
async function work(task, signal) {
  const update = patch => { if (!signal.aborted) { Object.assign(task, patch); changed(); } };
  const log = (who, text) => { task.log.push({ at: Date.now(), who, text: String(text).slice(0, 300) }); task.log = task.log.slice(-200); changed(); };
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
  const access = { ...task.access, folders: task.access.folders.filter(f => settings.folders.includes(f)) };
  const makeBox = say => createToolbox({ dir, taskId: task.id, access, dataDir: DATA, backupDir: path.join(DATA, 'backups', task.id), browser, ask, log: say, signal });
  const job = { task, dir, makeBox, ask, settings: { ...settings }, signal, log, update, port: PORT, dataDir: DATA };
  try {
    if (task.demo) await runDemo(job);
    else {
      if (!ready()) throw new TaskError(NOT_READY);
      await runTask({ ...job, client: settings.engine === 'api' ? new Anthropic({ apiKey: settings.apiKey || process.env.ANTHROPIC_API_KEY }) : null });
    }
    update({ status: 'approval' });
  } catch (e) {
    if (!signal.aborted) { update({ status: 'failed', error: explain(e) }); log('system', task.error); }
  }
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
  approve(t) { if (t.status !== 'approval') throw new HttpError(409, 'Завдання ще не чекає на рішення.'); t.status = 'done'; browser.done(t.id); },
  return(t, b) {
    if (!['approval', 'done'].includes(t.status)) throw new HttpError(409, 'Завдання ще в роботі.');
    const text = String(b.comment || '').trim();
    if (!text) throw new HttpError(400, 'Напишіть, що змінити.');
    t.feedback.push(text.slice(0, 20000)); t.status = 'queued'; t.review = null;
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
    Object.assign(t, { status: 'queued', error: null });
  },
  open(t) { openPath(dirOf(t)); },
  answer(t, b) {
    const done = t.ask && t.ask.id === b.id && answers.get(t.ask.id);
    if (!done) throw new HttpError(409, 'Цей запит уже неактуальний.');
    done({ allow: b.allow === true, always: b.always === true });
  },
};

async function route(req, res) {
  if (!HOSTS.includes(req.headers.host)) throw new HttpError(403, 'Доступ лише з цього комп’ютера.');
  const { pathname } = new URL(req.url, ORIGINS[0]);
  const parts = pathname.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { throw new HttpError(400, 'Хибна адреса.'); } });
  if (parts[0] === 'mcp') return handleMcp(req, res, body);
  const mutating = req.method !== 'GET';
  if (mutating && !ORIGINS.includes(req.headers.origin)) throw new HttpError(403, 'Запит відхилено.');
  const find = id => db.tasks.find(t => t.id === id) || (() => { throw new HttpError(404, 'Завдання не знайдено.'); })();

  if (parts[0] === 'files' && !mutating) {
    const t = find(parts[1]);
    let file;
    try { file = await safePath(dirOf(t), parts.slice(2).join('/')); } catch { throw new HttpError(404, 'Файл не знайдено.'); }
    // Створені агентом сторінки ізольовані: вони не мають доступу до програми.
    return sendFile(res, file, { 'content-security-policy': 'sandbox allow-scripts allow-modals allow-forms' });
  }
  if (parts[0] !== 'api') {
    if (mutating) throw new HttpError(405, 'Не підтримується.');
    const name = pathname === '/' ? 'index.html' : parts.join('/');
    if (!['index.html', 'app.js', 'office.js', 'theme.js', 'style.css', 'icon.svg'].includes(name)) throw new HttpError(404, 'Не знайдено.');
    return sendFile(res, path.join(here, 'public', name), { 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  }
  const [, area, id, action] = parts;
  if (area === 'ping') return json(res, { app: 'vulyk' });
  if (area === 'state' && !mutating) return json(res, state());
  if (area === 'events' && !mutating) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(`data: ${JSON.stringify(state())}\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  if (area === 'claude' && req.method === 'POST') {
    await body(req);
    claude = await claudeStatus(); changed(); pump();
    return json(res, claude);
  }
  if (area === 'folders' && req.method === 'POST') {
    const b = await body(req);
    if (b.remove) settings.folders = settings.folders.filter(f => f !== b.remove);
    else {
      const picked = b.pick === true ? await pickFolder() : b.path;
      if (!picked) return json(res, { cancelled: true });
      let full; try { full = await checkFolder(picked, DATA); } catch (e) { throw new HttpError(400, e.message); }
      if (!settings.folders.includes(full)) settings.folders.push(full);
    }
    await persist('settings.json', settings); changed();
    return json(res, { ok: true, folder: settings.folders.at(-1) });
  }
  if (area === 'settings' && req.method === 'POST') {
    const b = await body(req);
    if (['claude', 'api'].includes(b.engine)) settings.engine = b.engine;
    const int = (v, lo, hi, old) => Number.isInteger(v) && v >= lo && v <= hi ? v : old;
    if (typeof b.apiKey === 'string' && b.apiKey.trim()) settings.apiKey = b.apiKey.trim();
    if (b.removeKey === true) settings.apiKey = '';
    if (Object.hasOwn(MODELS, b.model)) settings.model = b.model;
    if (['low', 'medium', 'high'].includes(b.effort)) settings.effort = b.effort;
    settings.parallel = int(b.parallel, 1, 4, settings.parallel);
    settings.maxReworks = int(b.maxReworks, 0, 5, settings.maxReworks);
    if (typeof b.budget === 'number' && b.budget >= 0.1 && b.budget <= 100) settings.budget = b.budget;
    if (typeof b.webSearch === 'boolean') settings.webSearch = b.webSearch;
    await persist('settings.json', settings);
    changed(); pump();
    return json(res, { ok: true });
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
      const t = { id: randomUUID(), num: db.next++, title: brief.split('\n')[0].slice(0, 80), brief, status: 'queued', round: 0, plan: null, review: null, report: '', feedback: [], log: [], cost: 0, error: null, ask: null, access, engine: settings.engine, demo: b.demo === true, createdAt: Date.now() };
      await fs.mkdir(dirOf(t), { recursive: true });
      for (const f of Array.isArray(b.files) ? b.files.slice(0, 20) : []) {
        const name = path.basename(String(f.name).replace(/\\/g, '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_');
        if (name && !/^\.+$/.test(name)) await writeFile(dirOf(t), `матеріали/${name}`, Buffer.from(String(f.data), 'base64'));
      }
      db.tasks.push(t); changed(); pump();
      return json(res, { id: t.id }, 201);
    }
    const t = find(id);
    if (action === 'files' && !mutating) return json(res, await listFiles(dirOf(t)));
    if (!action && req.method === 'DELETE') {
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

function capture(cmd, args) {
  return new Promise(ok => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: false });
    let out = ''; p.stdout.setEncoding('utf8').on('data', c => { out += c; });
    p.on('error', () => ok('')); p.on('close', () => ok(out.trim()));
  });
}
function pickFolder() {
  if (process.platform === 'darwin') return capture('osascript', ['-e', 'POSIX path of (choose folder with prompt "Папка для агентів")']);
  if (process.platform === 'win32') return capture('powershell', ['-NoProfile', '-STA', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;$o=New-Object System.Windows.Forms.Form;$o.TopMost=$true;$d=New-Object System.Windows.Forms.FolderBrowserDialog;if($d.ShowDialog($o) -eq "OK"){$d.SelectedPath}']);
  return capture('zenity', ['--file-selection', '--directory']);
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
  pump();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { for (const c of running.values()) c.abort(); await browser.close(); process.exit(0); });
