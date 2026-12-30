import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { safePath } from '../files.js';
import { checkFolder, createToolbox } from '../toolbox.js';
import { download, newer } from '../update.js';
import { fakeRelease } from './fake-claude-release.mjs';
import { createBrowser, checkUrl } from '../browser.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Імітація сервера ШІ: відповідає у форматі потоку Messages API.
function fakeApi(script) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const p = JSON.parse(raw); calls.push({ params: p, headers: req.headers });
    const { blocks, stop } = script(p, calls.length);
    const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: p.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } });
    blocks.forEach((b, index) => {
      if (b.type === 'text') {
        send('content_block_start', { index, content_block: { type: 'text', text: '' } });
        send('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
      } else {
        send('content_block_start', { index, content_block: { ...b, input: {} } });
        send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      }
      send('content_block_stop', { index });
    });
    send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 500 } });
    send('message_stop', {}); res.end();
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ calls, url: `http://127.0.0.1:${srv.address().port}`, close: () => { srv.closeAllConnections(); srv.close(); } })));
}
const say = v => ({ blocks: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }], stop: 'end_turn' });
const role = p => p.system.startsWith('Ти координатор') ? 'split' : p.system.startsWith('Ти архітектор') ? 'arch' : p.system.startsWith('Ти планувальник') ? 'plan' : p.system.startsWith('Ти виконавець') ? 'work' : 'review';

async function app(t, script, port, engine = 'api', env = {}) {
  const api = await fakeApi(script);
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-'));
  let fake = path.join(root, 'test', 'fake-claude.mjs');
  if (process.platform === 'win32') { // Windows не запускає .mjs напряму
    const cmd = path.join(data, 'claude.cmd'); await fs.writeFile(cmd, `@"${process.execPath}" "${fake}" %*\r\n`); fake = cmd;
  }
  const proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: port, VULYK_DATA: data, ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: api.url, VULYK_DEMO_SPEED: '0.01', VULYK_CLAUDE: fake, VULYK_RELEASES: 'http://127.0.0.1:1/', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => { proc.kill(); api.close(); await fs.rm(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await new Promise((ok, no) => { proc.stdout.once('data', ok); proc.once('exit', c => no(new Error(`сервер не запустився, код ${c}`))); });
  const url = `http://127.0.0.1:${port}`;
  const post = (p, b = {}, headers = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, ...headers }, body: JSON.stringify(b) });
  const task = async () => (await (await fetch(`${url}/api/state`)).json()).tasks[0];
  const until = async status => { for (let i = 0; i < 100; i++) { const x = await task(); if (x.status === status) return x; await sleep(50); } assert.fail(`не дочекались ${status}: ${JSON.stringify(await task())}`); };
  const asked = async () => { for (let i = 0; i < 200; i++) { const x = await task(); if (x.ask) return x; await sleep(50); } assert.fail(`немає запиту: ${JSON.stringify(await task())}`); };
  await post('/api/settings', { engine });
  return { api, data, url, post, task, until, asked };
}

test('план, робота, повернення контролером, доопрацювання, рішення замовника', async t => {
  let reviews = 0;
  const a = await app(t, p => {
    const last = p.messages.at(-1).content;
    if (role(p) === 'plan') return say({ title: 'Тест', steps: ['а'], criteria: ['є файл'], assumptions: [] });
    if (role(p) === 'work') return p.messages.length === 1
      ? { blocks: [{ type: 'tool_use', id: 'tu_1', name: 'write_file', input: { path: 'звіт.md', content: 'готово' } }, { type: 'tool_use', id: 'tu_2', name: 'write_file', input: { path: '../../../втеча.txt', content: 'x' } }], stop: 'tool_use' }
      : (assert.equal(last.length, 2), assert.equal(last[1].is_error, true), say('Зроблено'));
    return say(++reviews === 1 ? { passed: false, summary: 'ні', issues: ['виправ абзац'] } : { passed: true, summary: 'так', issues: [] });
  }, 4391);
  assert.equal((await a.post('/api/tasks', { brief: 'Зроби звіт', files: [{ name: '../дані.txt', data: Buffer.from('1').toString('base64') }] })).status, 201);
  let x = await a.until('approval');
  assert.equal(x.round, 2); assert.equal(x.review.passed, true); assert.ok(x.cost > 0);
  const files = (await (await fetch(`${a.url}/api/tasks/${x.id}/files`)).json()).map(f => f.path).sort();
  assert.deepEqual(files, ['звіт.md', 'матеріали/дані.txt'].sort());
  const second = a.api.calls.filter(c => role(c.params) === 'work')[2];
  assert.match(JSON.stringify(second.params.messages), /виправ абзац/);
  assert.equal(second.params.fallbacks, 'default');
  await a.post(`/api/tasks/${x.id}/return`, { comment: 'зроби коротше' });
  await sleep(100); x = await a.until('approval');
  assert.match(JSON.stringify(a.api.calls.filter(c => role(c.params) === 'work').at(-1).params.messages[0]), /зроби коротше/);
  await a.post(`/api/tasks/${x.id}/approve`); assert.equal((await a.task()).status, 'done');
});

test('ліміт витрат зупиняє завдання', async t => {
  const a = await app(t, p => role(p) === 'plan' ? say({ title: 'Т', steps: [], criteria: [], assumptions: [] }) : { blocks: [{ type: 'tool_use', id: 'x', name: 'list_files', input: {} }], stop: 'tool_use' }, 4392);
  await a.post('/api/settings', { budget: 0.1 });
  await a.post('/api/tasks', { brief: 'Вічне' });
  const x = await a.until('failed');
  assert.match(x.error, /ліміту витрат/); assert.ok(x.cost < 0.13);
});

test('демо не викликає ШІ, ключ не віддається, чужі запити відхиляються', async t => {
  const a = await app(t, () => assert.fail('виклику не має бути'), 4393);
  await a.post('/api/settings', { apiKey: 'sk-secret-123' });
  assert.doesNotMatch(await (await fetch(`${a.url}/api/state`)).text(), /sk-secret/);
  assert.equal((await a.post('/api/tasks', { brief: 'x' }, { origin: 'https://evil.example' })).status, 403);
  await a.post('/api/tasks', { brief: 'Покажи', demo: true });
  const q = await a.asked(), screens = async () => (await (await fetch(`${a.url}/api/state`)).json()).screens;
  assert.equal((await screens())[q.id].kind, 'write'); assert.equal((await screens())[q.id].who, 'work');
  await a.post(`/api/tasks/${q.id}/answer`, { id: q.ask.id, allow: true });
  const x = await a.until('approval'); await sleep(200);
  assert.deepEqual(await screens(), {}); assert.equal((await fetch(`${a.url}/api/shot/${x.id}`)).status, 404);
  assert.doesNotMatch(await fs.readFile(path.join(a.data, 'tasks.json'), 'utf8'), /"screens"|"kind": ?"write"/);
  assert.equal(a.api.calls.length, 0);
  const f = await fetch(`${a.url}/files/${x.id}/${encodeURIComponent('демо-результат.md')}`);
  assert.equal(f.status, 200); assert.match(f.headers.get('content-security-policy'), /^sandbox/);
  assert.equal((await fetch(`${a.url}/files/${x.id}/..%2f..%2fsettings.json`)).status, 404);
});

test('символьне посилання не виводить за межі папки', async t => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-')); t.after(() => fs.rm(d, { recursive: true }));
  await fs.symlink(os.homedir(), path.join(d, 'дім'));
  await assert.rejects(safePath(d, 'дім/новий.txt'), /за межі/);
});

test('робота через вхід Claude: команда чекає на дозвіл', async t => {
  const a = await app(t, () => assert.fail('API не має викликатися'), 4394, 'claude');
  await a.post('/api/tasks', { brief: 'Команда', access: { commands: true } });
  const q = await a.asked();
  assert.equal(q.ask.kind, 'command'); assert.match(q.ask.detail, /echo привіт/);
  await a.post(`/api/tasks/${q.id}/answer`, { id: q.ask.id, allow: true });
  const x = await a.until('approval');
  assert.equal(x.title, 'Через Claude');
  assert.match(await (await fetch(`${a.url}/files/${x.id}/${encodeURIComponent('вивід.txt')}`)).text(), /привіт/);
  assert.deepEqual(await fs.readdir(path.join(a.data, 'claude')), []);
  assert.equal((await fetch(`${a.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});

async function box(t, access = {}, reply = { allow: true }, extra = () => ({})) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-'))); t.after(() => fs.rm(base, { recursive: true, force: true }));
  for (const d of ['data/task', 'мої', 'чужі']) await fs.mkdir(path.join(base, d), { recursive: true });
  const asks = [], shows = [], dataDir = path.join(base, 'data'), browser = createBrowser(dataDir);
  t.after(() => browser.close());
  const b = createToolbox({ dir: path.join(dataDir, 'task'), taskId: 'x', dataDir, backupDir: path.join(dataDir, 'backups'), browser, log() {}, show: x => shows.push(x), signal: new AbortController().signal,
    access: { folders: [path.join(base, 'мої')], browser: true, commands: true, sites: [], ...access }, ask: async q => { asks.push(q); return reply; }, ...extra(base) });
  return { base, asks, shows, dataDir, note: x => b.note(x), call: (n, i) => b.call('work', n, i) };
}

test('папки: межі, секрети, копії перед зміною', async t => {
  const { base, call, dataDir } = await box(t);
  const mine = path.join(base, 'мої', 'a.txt');
  await fs.writeFile(mine, 'старе'); await fs.writeFile(path.join(base, 'мої', '.env'), 'k'); await fs.writeFile(path.join(base, 'чужі', 'b.txt'), 'x');
  await fs.symlink(path.join(base, 'мої', '.env'), path.join(base, 'мої', 'ок.txt'));
  await call('write_file', { path: mine, content: 'нове' });
  assert.equal(await fs.readFile(mine, 'utf8'), 'нове');
  const [copy] = await fs.readdir(path.join(dataDir, 'backups'));
  assert.equal(await fs.readFile(path.join(dataDir, 'backups', copy), 'utf8'), 'старе');
  await assert.rejects(call('read_file', { path: path.join(base, 'чужі', 'b.txt') }), /Немає доступу/);
  await assert.rejects(call('read_file', { path: path.join(base, 'мої', '.env') }), /секретні/);
  await assert.rejects(call('read_file', { path: path.join(base, 'мої', 'ок.txt') }), /секретні/);
  await assert.rejects(checkFolder(path.parse(base).root, dataDir), /диск/);
  await assert.rejects(checkFolder(dataDir, dataDir), /службові/);
});

test('папки: розміри, дати, типи й точні копії', async t => {
  const { base, call } = await box(t), mine = path.join(base, 'мої'), big = Buffer.alloc(3 * 1048576, 1);
  await fs.mkdir(path.join(mine, 'фото')); await fs.writeFile(path.join(mine, 'програма.exe'), big);
  await fs.writeFile(path.join(mine, 'a.jpg'), 'однакове'); await fs.writeFile(path.join(mine, 'фото', 'b.jpg'), 'однакове'); await fs.writeFile(path.join(mine, 'c.jpg'), 'однаковЕ');
  await fs.writeFile(path.join(mine, '.env'), 'секрет'); await fs.symlink(path.join(base, 'чужі'), path.join(mine, 'посилання'));
  await fs.utimes(path.join(mine, 'програма.exe'), new Date(2026, 4, 12, 12), new Date(2026, 4, 12, 12));
  assert.match(await call('list_folder', { path: mine }), /програма\.exe \| 3\.0 МБ \| 2026-05-12/);
  const s = await call('folder_summary', { path: mine });
  assert.match(s, /Файлів: 4, папок усередині: 1, разом 3\.0 МБ/); assert.match(s, /\.jpg: 3, /); assert.match(s, /Найбільші[^\n]*\nпрограма\.exe \| 3\.0 МБ \| 2026-05-12/);
  const copies = s.split('Точні копії')[1];
  assert.match(copies, /a\.jpg .* = фото\/b\.jpg/); assert.doesNotMatch(copies, /c\.jpg/); assert.doesNotMatch(s, /\.env/);
  await assert.rejects(call('folder_summary', { path: path.join(base, 'чужі') }), /Немає доступу/);
});

test('папки: агент просить доступ, замовник вирішує', async t => {
  const granted = [], refused = [], folders = [];
  const make = reply => box(t, { get folders() { return folders; }, refused }, reply, base => ({ places: async () => [{ name: 'Завантаження', path: path.join(base, 'чужі') }], grant: async f => { granted.push(f); folders.push(f); }, refuse: f => refused.push(f) }));
  const no = await make({ allow: false }), foreign = path.join(no.base, 'чужі');
  await assert.rejects(no.call('list_folder', { path: foreign }), /ask_folder/);
  await assert.rejects(no.call('ask_folder', { folder: 'Завантаження', reason: 'Порахувати' }), /не дозволив/); assert.deepEqual(refused, [foreign]); assert.equal(granted.length, 0);
  await assert.rejects(no.call('ask_folder', { folder: foreign, reason: 'Ще раз' }), /уже відмовив/); assert.equal(no.asks.length, 1); // двічі про те саме не питає
  await assert.rejects(no.call('list_folder', { path: foreign }), /Немає доступу/);
  const yes = await make({ allow: true }), mine = path.join(yes.base, 'чужі'); await fs.writeFile(path.join(mine, 'b.txt'), 'x');
  assert.match(await yes.call('ask_folder', { folder: '«Downloads»', reason: 'Порахувати файли' }), /дозволив/);
  assert.equal(yes.asks[0].kind, 'folder'); assert.match(yes.asks[0].text, /«Завантаження»/); assert.ok(yes.asks[0].detail.startsWith(mine)); assert.match(yes.asks[0].detail, /Порахувати файли/);
  assert.match(await yes.call('list_folder', { path: mine }), /b\.txt/);
  assert.match(await yes.call('ask_folder', { folder: mine, reason: '' }), /уже є/); assert.equal(yes.asks.length, 1);
  for (const [f, why] of [[os.homedir(), /завелика/], [path.dirname(os.homedir()), /завелика|Системні/], [path.parse(mine).root, /диск/], [yes.dataDir, /службові/], [path.join(mine, 'немає'), /Такої папки немає/], ['Музика', /повний шлях/]]) await assert.rejects(yes.call('ask_folder', { folder: f, reason: 'x' }), why);
  assert.equal(yes.asks.length, 1);
});

test('папка на запит: дозвіл діє одразу й зберігається, контролер не просить', async t => {
  const mine = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'папка-'))); t.after(() => fs.rm(mine, { recursive: true, force: true })); await fs.writeFile(path.join(mine, 'мій.txt'), 'привіт');
  const seen = {}, use = (name, input) => ({ blocks: [{ type: 'tool_use', id: 'f1', name, input }], stop: 'tool_use' });
  const a = await app(t, p => {
    const who = role(p), first = p.messages.length === 1; if (first) seen[who] = { tools: p.tools.map(x => x.name), text: JSON.stringify(p.messages[0]) };
    if (who === 'plan') return first ? use('ask_folder', { folder: mine, reason: 'Прочитати файл' }) : say({ title: 'Папка', steps: ['а'], criteria: ['б'], assumptions: [] });
    if (who === 'work') { if (first) return use('list_folder', { path: mine }); seen.list = JSON.stringify(p.messages.at(-1)); return say('Готово'); }
    return say({ passed: true, summary: 'так', issues: [] });
  }, 4407);
  await a.post('/api/tasks', { brief: 'Прочитай файл' });
  const q = await a.asked(); assert.equal(q.ask.kind, 'folder');
  await a.post(`/api/tasks/${q.id}/answer`, { id: q.ask.id, allow: true });
  const x = await a.until('approval'); assert.deepEqual(x.access.folders, [mine]);
  assert.match(seen.list, /мій\.txt/); assert.ok(seen.work.text.includes(path.basename(mine))); assert.ok(!seen.review.tools.includes('ask_folder'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(a.data, 'settings.json'), 'utf8')).folders, [mine]);
});

test('папка на запит: у великому проєкті дозвіл спільний для всіх частин', async t => {
  const mine = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'папка-'))); t.after(() => fs.rm(mine, { recursive: true, force: true }));
  const part = (title, file, wave) => ({ title, task: `зроби ${title}`, criteria: ['є'], files: [file], wave });
  const a = await app(t, p => {
    const who = role(p);
    if (who === 'split') return say({ title: 'Проєкт', parts: [part('перша', 'a.md', 1), part('друга', 'b.md', 2)] });
    if (who === 'work' && p.messages.length === 1) return { blocks: [{ type: 'tool_use', id: 'f1', name: 'ask_folder', input: { folder: mine, reason: 'Дані' } }], stop: 'tool_use' };
    return who === 'work' ? say('Готово') : say({ passed: true, summary: 'так', issues: [] });
  }, 4408);
  const { id } = await (await a.post('/api/tasks', { brief: 'Великий', epic: true })).json();
  await epicIs(a, 'check'); await a.post(`/api/epics/${id}/start`);
  const q = await a.asked(); assert.equal(q.ask.kind, 'folder'); await a.post(`/api/tasks/${q.id}/answer`, { id: q.ask.id, allow: true });
  const s = await epicIs(a, 'accept'); assert.deepEqual([s.epics[0], ...s.tasks].map(x => x.access.folders), [[mine], [mine], [mine]]);
});

test('екран агента: показує справжні дії, відмову й секрети не показує', async t => {
  const { base, call, shows, note } = await box(t), mine = path.join(base, 'мої'), last = () => shows.filter(s => !s.done).at(-1);
  await fs.writeFile(path.join(mine, 'звіт.md'), 'рядок 1\nрядок 2'); await fs.writeFile(path.join(mine, '.env'), 'секрет');
  await call('list_folder', { path: mine }); assert.equal(last().kind, 'folder'); assert.ok(last().lines.some(l => /^звіт\.md \| /.test(l))); assert.deepEqual(shows.at(-1), { done: true });
  await call('read_file', { path: path.join(mine, 'звіт.md') }); assert.deepEqual(last(), { kind: 'read', title: 'звіт.md', lines: ['рядок 1', 'рядок 2'] });
  await fs.writeFile(path.join(mine, 'a.png'), Buffer.from('iVBORw0KGgo=', 'base64')); await call('read_file', { path: path.join(mine, 'a.png') }); assert.equal(last().image.type, 'image/png');
  await call('run_command', { command: 'echo один&& echo два', cwd: mine, reason: 'перевірка' }); assert.equal(last().kind, 'command'); assert.match(last().lines.join('\n'), /^> echo один[^]*\nодин\s*\nдва/);
  note('Порівнюю файли'); assert.deepEqual(last(), { kind: 'think', title: '', lines: ['Порівнюю файли'] });
  await call('write_file', { path: 'довгий.md', content: `${'слово '.repeat(60).trim()}\nкінець` }); assert.equal(last().lines[0].length, 359); assert.equal(last().lines[1], 'кінець'); assert.ok(!last().cut);
  await call('write_file', { path: 'великий.md', content: 'слово '.repeat(2000) }); assert.ok(last().cut); assert.match(last().lines[0], /слово…$/);
  const n = shows.filter(s => !s.done).length;
  await assert.rejects(call('read_file', { path: path.join(mine, '.env') }), /секретні/); assert.equal(shows.filter(s => !s.done).length, n);
  const no = await box(t, {}, { allow: false }); await fs.writeFile(path.join(no.base, 'мої', 'b.txt'), 'x');
  await assert.rejects(no.call('delete_file', { path: path.join(no.base, 'мої', 'b.txt') }), /не дозволив/); assert.ok(!no.shows.some(s => s.kind === 'delete'));
});

test('вибір папки: лише видимі папки, системні місця не вибираються', async t => {
  const a = await app(t, () => say(''), 4399);
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), 'vulyk-test-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  for (const d of ['Фото 10', 'Фото 2', '.ssh', '.git']) await fs.mkdir(path.join(base, d));
  await fs.writeFile(path.join(base, 'файл.txt'), 'x');
  const go = async p => (await a.post('/api/folders', { browse: true, path: p })).json();
  const first = await go();
  assert.ok(first.places.length > 1); assert.ok(first.places.some(p => p.path === os.homedir()));
  const here = await go(base);
  assert.deepEqual(here.dirs.map(d => d.name), ['Фото 2', 'Фото 10']);
  assert.equal(here.blocked, null); assert.equal(here.parent, path.dirname(base));
  const disk = await go(path.parse(base).root);
  assert.match(disk.blocked, /диск/); assert.equal(disk.parent, null);
  assert.match((await go(path.join(base, 'немає'))).blocked, /немає/);
  assert.equal((await a.post('/api/folders', { browse: true }, { origin: 'http://evil.test' })).status, 403);
  // Повторний вибір повертає саме цю папку, а шлях у лапках (так копіює Windows) теж підходить
  const pick = async p => (await (await a.post('/api/folders', { path: p })).json()).folder;
  const one = here.dirs[0].path, two = here.dirs[1].path;
  assert.equal(await pick(one), one); assert.equal(await pick(two), two); assert.equal(await pick(`"${one}"`), one);
});

test('оновлення: нова версія видна, пошкоджений файл не проходить', async t => {
  assert.ok(newer('0.1.10', '0.1.9')); assert.ok(newer('1.0.0', '0.9.9')); assert.ok(!newer('0.1.4', '0.1.4')); assert.ok(!newer('0.1.3', '0.1.4'));
  const bytes = Buffer.alloc(300000, 7), sum = createHash('sha256').update(bytes).digest('hex');
  let tag = 'v99.0.0';
  const s = http.createServer((q, r) => q.url === '/file' ? r.end(bytes) : q.url === '/gone' ? r.writeHead(404).end() : q.url === '/limit' ? r.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 290) }).end() : r.end(JSON.stringify({ tag_name: tag, assets: [] }))).listen(0, '127.0.0.1');
  await once(s, 'listening'); t.after(() => s.close());
  const at = `http://127.0.0.1:${s.address().port}`, asset = { browser_download_url: `${at}/file`, size: bytes.length, digest: `sha256:${sum}` };
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-')), 'f'); let last;
  await download(asset, file, p => { last = p; });
  assert.equal(last, 100); assert.deepEqual(await fs.readFile(file), bytes);
  await assert.rejects(download({ ...asset, digest: `sha256:${'0'.repeat(64)}` }, file), /пошкоджено/);
  await assert.rejects(download({ ...asset, digest: null }, file), /контрольної суми/);
  const a = await app(t, () => say(''), 4400, 'api', { VULYK_RELEASES: `${at}/gone,${at}` });
  const ask = async b => (await a.post('/api/update', b)).json();
  assert.equal((await ask({ check: true })).version, '99.0.0');
  assert.match((await ask({})).page, /releases/); // не встановлена копія лише веде на сторінку завантаження
  tag = 'v0.0.1'; assert.equal((await ask({ check: true })).version, null);
  const b = await app(t, () => say(''), 4405, 'api', { VULYK_RELEASES: `${at}/gone,${at}/limit` });
  const no = await b.post('/api/update', { check: true });
  assert.equal(no.status, 502); assert.match((await no.json()).error, /обмежив перевірки. Спробуйте за 5 хв/);
});

test('підключення Claude: встановлення, вхід, скасування, пошкоджений файл', { skip: process.platform === 'win32' && 'на Windows це перевіряє встановлювач зі справжнім Claude Code' }, async t => {
  for (const [port, broken, how] of [[4401, false, {}], [4402, true, { broken: true }], [4403, false, { lost: true }], [4404, false, { noZst: true }], [4406, false, { own: true }]]) {
    const s = fakeRelease(how).listen(0, '127.0.0.1'); await once(s, 'listening'); t.after(() => s.close());
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-home-')); t.after(() => fs.rm(home, { recursive: true, force: true }));
    const a = await app(t, () => say(''), port, 'claude', { HOME: home, PATH: '/usr/bin:/bin', VULYK_CLAUDE: '', VULYK_CLAUDE_RELEASES: `http://127.0.0.1:${s.address().port}`, ...(how.own && { FAKE_NO_INSTALL: '1' }) });
    const st = async () => (await fetch(`${a.url}/api/state`)).json();
    const until = async f => { for (let i = 0; i < 200; i++) { const x = await st(); if (f(x)) return x; await sleep(50); } assert.fail(JSON.stringify((await st()).connect)); };
    assert.equal((await st()).settings.claude.installed, false);
    await a.post('/api/claude', { connect: true });
    if (broken) { assert.match((await until(x => x.connect.error)).connect.error, /пошкоджено/); assert.equal((await st()).settings.claude.installed, false); continue; }
    const wait = await until(x => x.connect.link);
    assert.equal(wait.connect.step, 'login'); assert.equal(wait.connect.link, 'https://claude.ai/oauth/authorize?x=1');
    await a.post('/api/claude', { cancel: true });
    const off = await until(x => x.connect.step === 'idle');
    assert.equal(off.connect.error, null); assert.equal(off.settings.claude.installed, true); assert.equal(off.settings.ready, false);
    await a.post('/api/claude', { connect: true }); await until(x => x.connect.link);
    assert.equal((await a.post('/api/claude', { code: 'лише-половина' })).status, 400);
    await a.post('/api/claude', { code: 'good#code-123' });
    const end = await until(x => x.connect.step === 'idle');
    assert.equal(end.settings.ready, true); assert.equal(end.settings.claude.own, Boolean(how.own)); // встановлювач відмовив, але працює власна копія
  }
});

test('команди: лапки, кілька команд, кирилиця, код завершення', async t => {
  const { base, call } = await box(t);
  await fs.writeFile(path.join(base, 'data', 'task', 'мій файл.txt'), 'вміст');
  const show = process.platform === 'win32' ? 'type' : 'cat';
  const out = await call('run_command', { command: `echo "раз & два" && ${show} "мій файл.txt" && node -e "process.exit(3)"`, cwd: '.', reason: '' });
  assert.match(out, /Код завершення: 3/); assert.match(out, /раз & два/); assert.match(out, /вміст/);
});

test('відмова не запускає команду й не видаляє файл', async t => {
  const { base, call } = await box(t, {}, { allow: false });
  const f = path.join(base, 'мої', 'a.txt'); await fs.writeFile(f, 'x');
  await assert.rejects(call('delete_file', { path: f }), /не дозволив/);
  await assert.rejects(call('run_command', { command: `rm "${f}"`, cwd: '.', reason: '' }), /не дозволив/);
  assert.equal(await fs.readFile(f, 'utf8'), 'x');
  for (const u of ['http://localhost:4317', 'http://127.0.0.1', 'http://192.168.0.1', 'file:///etc/passwd', 'http://[::1]/']) assert.throws(() => checkUrl(u));
});

const state = async a => (await fetch(`${a.url}/api/state`)).json();
const epicIs = async (a, status) => { for (let i = 0; i < 200; i++) { const s = await state(a); if (s.epics[0].status === status) return s; await sleep(50); } assert.fail(`проєкт не став ${status}: ${JSON.stringify((await state(a)).epics)}`); };

test('великий проєкт: хвилі, чужі файли, архітектор, рішення замовника', async t => {
  let arch = 0, denied = 0;
  const part = (title, file, wave) => ({ title, task: `зроби ${title}`, criteria: ['є'], files: [file], wave });
  const a = await app(t, p => {
    const text = JSON.stringify(p.messages[0]), last = p.messages.at(-1).content;
    if (role(p) === 'split') return say({ title: 'Проєкт', parts: [part('кінець', 'c.md', 5), part('перша', 'a.md', 2), part('друга', './b/*', 2)] });
    if (role(p) === 'arch') return say(++arch === 1 ? { passed: false, summary: 'ні', issues: [{ part: 1, text: 'узгодь назви' }] } : { passed: true, summary: 'так', issues: [] });
    if (role(p) === 'work') {
      const mine = text.match(/Твоя частина: (\d)/)[1], file = { 1: 'a.md', 2: 'b/x.md', 3: 'c.md' }[mine];
      if (p.messages.length === 1) return { blocks: [{ type: 'tool_use', id: 'w1', name: 'write_file', input: { path: file, content: mine } }, { type: 'tool_use', id: 'w2', name: 'write_file', input: { path: mine === '1' ? 'b/x.md' : 'a.md', content: 'зіпсовано' } }], stop: 'tool_use' };
      if (last[1].is_error && /іншій частині/.test(last[1].content)) denied++;
      return say('Зроблено');
    }
    return say({ passed: true, summary: 'так', issues: [] });
  }, 4395);
  const { id } = await (await a.post('/api/tasks', { brief: 'Великий', epic: true })).json();
  let s = await epicIs(a, 'check');
  assert.deepEqual(s.epics[0].parts.map(p => [p.title, p.wave, p.files]), [['перша', 1, ['a.md']], ['друга', 1, ['b']], ['кінець', 2, ['c.md']]]);
  assert.equal(s.tasks.length, 0);
  await a.post(`/api/epics/${id}/start`);
  s = await epicIs(a, 'accept');
  assert.deepEqual(s.tasks.map(t => t.status), ['checked', 'checked', 'later']);
  assert.equal(arch, 2); assert.equal(denied, 3);
  assert.equal(a.api.calls.filter(c => role(c.params) === 'work' && /узгодь назви/.test(JSON.stringify(c.params.messages[0]))).length, 2);
  assert.equal((await fetch(`${a.url}/api/tasks/${s.tasks[0].id}`, { method: 'DELETE', headers: { origin: a.url } })).status, 409);
  await a.post(`/api/epics/${id}/accept`);
  s = await epicIs(a, 'accept');
  assert.equal(s.epics[0].wave, 2); assert.deepEqual(s.tasks.map(t => t.status), ['done', 'done', 'checked']);
  await a.post(`/api/epics/${id}/accept`); await epicIs(a, 'done');
  const files = await (await fetch(`${a.url}/api/epics/${id}/files`)).json();
  assert.deepEqual(files.map(f => f.path), ['a.md', 'b/x.md', 'c.md']);
  assert.equal(await (await fetch(`${a.url}/files/${id}/a.md`)).text(), '1');
});

test('великий проєкт: автоматичні хвилі, зупинка й продовження', async t => {
  const a = await app(t, () => assert.fail('виклику не має бути'), 4396);
  const { id } = await (await a.post('/api/tasks', { brief: 'Сайт', epic: true, demo: true, auto: true })).json();
  await epicIs(a, 'check'); await a.post(`/api/epics/${id}/start`);
  assert.equal((await a.post(`/api/epics/${id}/stop`)).status, 200);
  assert.ok((await state(a)).tasks.filter(x => x.wave === 1).every(x => x.status === 'failed'));
  for (let i = 0; i < 40 && (await a.post(`/api/epics/${id}/resume`)).status !== 200; i++) await sleep(50);
  for (let i = 0; i < 300; i++) {
    const s = await state(a), q = s.tasks.find(x => x.ask);
    if (q) await a.post(`/api/tasks/${q.id}/answer`, { id: q.ask.id, allow: true });
    if (s.epics[0].status === 'accept') { assert.equal(s.epics[0].wave, 3); assert.equal(a.api.calls.length, 0); return; }
    await sleep(40);
  }
  assert.fail(JSON.stringify((await state(a)).epics));
});

test('сайт показує ту саму програму, що й public', async () => {
  const { status, stderr } = spawnSync(process.execPath, [path.join(root, 'site.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});
