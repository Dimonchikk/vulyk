import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dateText, listFiles, safePath, readForAgent, sizeText, summarize, writeFile, replaceInFile } from './files.js';
import { checkUrl, snapshot } from './browser.js';
import { covers } from './epics.js';

export const SECRET = /(^|[\\/])(\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.docker|\.claude|\.anthropic|\.config|\.netrc|\.npmrc|\.git-credentials|Keychains|AppData|Application Support|Cookies|Login Data|\.env[^\\/]*|id_(rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(pem|key|kdbx|p12|pfx))([\\/]|$)/i;

const str = description => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = Object.keys(properties)) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } });
const P = str('Шлях: відносний у папці завдання або повний у дозволеній папці');
const READ = [
  tool('list_files', 'Показує всі файли в папці завдання.'),
  tool('list_folder', 'Показує вміст однієї папки: назву, розмір і дату зміни кожного файлу.', { path: P }),
  tool('folder_summary', 'Рахує все в папці разом із вкладеними: кількість і розмір за типами, найбільші файли, точні копії файлів. Нічого не змінює.', { path: P }),
  tool('read_file', 'Читає файл: текст, зображення або PDF. Довгий текст читається частинами через offset.', { path: P, offset: { type: 'integer', description: 'З якого символу читати' } }, ['path']),
];
const WRITE = [
  tool('write_file', 'Створює файл або повністю замінює його вміст.', { path: P, content: str('Повний вміст') }),
  tool('replace_in_file', 'Замінює один унікальний фрагмент у файлі.', { path: P, old_text: str('Точний наявний фрагмент'), new_text: str('Новий текст') }),
  tool('move_file', 'Переміщує або перейменовує файл. Не замінює наявних файлів.', { from: P, to: P }),
  tool('delete_file', 'Видаляє файл після дозволу замовника. Копія зберігається.', { path: P }),
];
const FOLDER = [tool('ask_folder', 'Просить замовника дозволити папку, якої немає в розділі «доступ», і чекає на відповідь. Проси лише ту, без якої завдання не виконати.', { folder: str('Повний шлях або одна з назв: Завантаження, Документи, Робочий стіл'), reason: str('Навіщо вона потрібна, одним простим реченням') })];
const COMMAND = [tool('run_command', 'Запускає одну команду в терміналі після дозволу замовника. Ліміт 2 хвилини.', { command: str('Команда'), cwd: P, reason: str('Навіщо вона потрібна, простими словами') })];
const BROWSER = [
  tool('browser_open', 'Відкриває сторінку в браузері та повертає її текст і пронумеровані елементи.', { url: str('Повна адреса') }),
  tool('browser_read', 'Перечитує поточну сторінку. Номери елементів оновлюються.'),
  tool('browser_click', 'Натискає елемент за номером.', { ref: { type: 'integer', description: 'Номер елемента' } }),
  tool('browser_type', 'Вписує текст у поле за номером. Форму не надсилає.', { ref: { type: 'integer', description: 'Номер поля' }, text: str('Текст') }),
  tool('browser_select', 'Вибирає варіант у списку за номером.', { ref: { type: 'integer', description: 'Номер списку' }, option: str('Назва варіанта') }),
  tool('browser_screenshot', 'Робить знімок видимої частини сторінки.'),
  tool('ask_user', 'Просить замовника зробити щось самостійно у вікні браузера, наприклад увійти в акаунт або пройти перевірку, і чекає.', { message: str('Що саме зробити') }),
];

export async function checkFolder(raw, dataDir) {
  raw = typeof raw === 'string' ? raw.trim().replace(/^"(.*)"$/, '$1') : ''; // Windows копіює шлях у лапках
  if (!path.isAbsolute(raw)) throw new Error('Потрібен повний шлях до папки.');
  let full;
  try { full = await fs.realpath(raw); if (!(await fs.stat(full)).isDirectory()) throw 0; } catch { throw new Error('Такої папки немає.'); }
  const data = await fs.realpath(dataDir);
  if (path.dirname(full) === full || /^(\/(System|Library|usr|bin|sbin|etc|private\/etc|var|private\/var\/db)(\/|$)|[a-z]:\\(windows|program files)([\\ (]|$))/i.test(full)) throw new Error('Системні папки й цілий диск додати не можна. Виберіть конкретну папку.');
  if (SECRET.test(full) || full === data || full.startsWith(data + path.sep)) throw new Error('Ця папка містить службові або секретні дані.');
  return full;
}

export function createToolbox({ dir, taskId, access, dataDir, backupDir, browser, ask, log, signal, owned = null, show = () => {}, places = null, grant = async () => {}, refuse = () => {} }) {
  let busy = 0;
  const rowsOf = text => String(text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n|\r/);
  const short = (l, n) => l.length <= n ? l : `${l.slice(0, n - 1).replace(/\s+\S{0,20}$/, '')}…`;
  const head = (text, n = 14) => rowsOf(text).slice(0, n).map(l => short(l, 140));
  // Початок тексту, який поміщається на екран агента: довгі рядки переносяться, а не обриваються
  function sheet(text, rows = 18, width = 88) {
    const all = rowsOf(text), lines = [];
    for (let left = rows; lines.length < all.length && left > 0; left -= Math.max(1, Math.ceil(lines.at(-1).length / width))) lines.push(short(all[lines.length], left * width));
    return { lines, ...((lines.length < all.length || lines.at(-1) !== all[lines.length - 1]) && { cut: true }) };
  }
  // Знімок сторінки для екрана агента. Якщо не вийшов, робота триває без нього.
  async function picture(page, note = '') {
    const image = await page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', timeout: 2500 }).catch(() => null);
    show({ kind: 'web', title: new URL(page.url()).hostname, lines: [note || await page.title().catch(() => '')], ...(image && { image: { type: 'image/jpeg', data: image } }) });
  }
  const sites = access.sites;
  const defs = {
    read: [...READ, ...(places ? FOLDER : [])],
    work: [...READ, ...WRITE, ...(places ? FOLDER : []), ...(access.browser ? BROWSER : []), ...(access.commands ? COMMAND : [])],
  };
  async function locate(p) {
    if (typeof p !== 'string') throw new Error('Потрібен шлях.');
    if (!path.isAbsolute(p)) return { root: dir, full: await safePath(dir, p), own: true };
    const own = await safePath(dir, p).catch(() => null);
    if (own) return { root: dir, full: own, own: true };
    const data = await fs.realpath(dataDir);
    for (const root of access.folders) {
      const full = await safePath(root, p).catch(() => null);
      if (!full) continue;
      const real = await fs.realpath(full).catch(() => full);
      if ([full, real].some(x => SECRET.test(path.relative(root, x)) || x === data || x.startsWith(data + path.sep))) throw new Error('Службові й секретні файли закриті для агентів.');
      return { root, full, own: false };
    }
    throw new Error(`Немає доступу до цієї папки. ${places ? 'Якщо без неї завдання не виконати, попроси її через ask_folder.' : 'Замовник її не дозволяв.'}`);
  }
  // У великому проєкті кожен агент змінює лише файли своєї частини.
  async function target(p) {
    const l = await locate(p);
    if (owned && !covers(owned, l.own ? path.relative(await fs.realpath(dir), l.full) : l.full)) throw new Error(`Цей файл належить іншій частині проєкту. Ти можеш змінювати лише: ${owned.join(', ')}. Якщо без цієї зміни не обійтися, опиши її у звіті.`);
    return l;
  }
  async function backup(full) {
    let st; try { st = await fs.stat(full); } catch { return; }
    if (!st.isFile()) throw new Error('Це не файл.');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.copyFile(full, path.join(backupDir, `${Date.now()}-${path.basename(full)}`));
  }
  const allow = async (kind, text, detail, always) => {
    const a = await ask({ kind, text, detail, always });
    signal.throwIfAborted();
    if (!a.allow) throw new Error('Замовник не дозволив цю дію. Не намагайся обійти відмову: знайди інший шлях або поясни, що лишилося незробленим.');
    return a;
  };
  const inside = (root, p) => p === root || p.startsWith(root + path.sep);
  // Папку відкриває лише замовник: агент називає її, а програма перевіряє й показує повний шлях.
  async function folder(raw, reason) {
    const name = raw.trim().replace(/^[«"']+|[»"']+$/g, '').toLowerCase(), same = { downloads: 'завантаження', documents: 'документи', desktop: 'робочий стіл' };
    const known = (await places()).slice(0, 4).filter(p => ['завантаження', 'документи', 'робочий стіл'].includes(p.name.toLowerCase()));
    const place = known.find(p => p.name.toLowerCase() === (same[name] || name));
    if (!place && !path.isAbsolute(raw.trim())) throw new Error(`Вкажи повний шлях або одну з назв: ${known.map(p => `${p.name} (${p.path})`).join(', ')}.`);
    const full = await checkFolder(place ? place.path : raw, dataDir), home = await fs.realpath(os.homedir());
    if (inside(full, home)) throw new Error('Це завелика папка. Попроси конкретну, наприклад «Завантаження».');
    if (access.folders.some(f => inside(f, full))) return `Доступ уже є: ${full}`;
    if ((access.refused || []).some(f => inside(f, full) || inside(full, f))) throw new Error('Замовник уже відмовив у доступі до цієї папки. Не проси знову: поясни, що лишилося незробленим.');
    const title = known.find(p => path.resolve(p.path) === full)?.name || path.basename(full);
    try { await allow('folder', `Відкрити агенту папку «${title}»?`, `${full}\n\nНавіщо: ${short(reason.replace(/\s+/g, ' ').trim(), 200)}\n\nАгент зможе читати й змінювати файли в цій папці. Перед видаленням запитає.`, false); }
    catch (e) { if (!signal.aborted) refuse(full); throw e; }
    await grant(full);
    return `Замовник дозволив папку: ${full}`;
  }
  async function site(raw) {
    const u = checkUrl(raw);
    if (sites.includes(u.hostname)) return u;
    await allow('site', `Відкрити сайт ${u.hostname}?`, u.href, false);
    sites.push(u.hostname);
    return u;
  }
  async function view(page) {
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await page.waitForTimeout(600);
    const now = browser.current(taskId) || page;
    if (/^https?:/.test(now.url())) { await site(now.url()); await picture(now); }
    return snapshot(now);
  }
  async function element(input) {
    if (!Number.isInteger(input.ref)) throw new Error('Потрібен номер елемента.');
    const page = browser.current(taskId);
    if (!page || page.isClosed()) throw new Error('Спершу відкрийте сторінку через browser_open.');
    await site(page.url());
    const node = page.locator(`[data-vulyk="${input.ref}"]`);
    if (await node.count() !== 1) throw new Error('Елемента з таким номером уже немає. Викличте browser_read.');
    const info = await node.evaluate(e => ({ tag: e.tagName, type: e.type || '', href: e.tagName === 'A' ? e.href : '', auto: e.autocomplete || '', label: (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.name || '').trim().slice(0, 120) }));
    return { page, node, info };
  }
  function command(cmd, cwd) {
    let next = 0;
    const screen = (out, last) => {
      if (!last && Date.now() < next) return;
      next = Date.now() + 300;
      show({ kind: 'command', title: path.basename(cwd), lines: [`> ${cmd.split('\n')[0].slice(0, 140)}`, ...head(out.trimEnd(), Infinity).slice(-12)] });
    };
    screen('', true);
    return new Promise((ok, no) => {
      const env = { ...process.env }; delete env.ANTHROPIC_API_KEY;
      const win = process.platform === 'win32';
      const options = { cwd, env, detached: !win, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
      // Windows: cmd бачить нове кодування лише в новому процесі, інакше кирилиця стає знаками питання.
      // Команда йде через змінну, тож зовнішній cmd не розбирає її лапки та знаки &.
      const p = win ? spawn('cmd.exe', ['/v:on', '/d', '/s', '/c', '"chcp 65001>nul & cmd /v:off /d /s /c "!VULYK_CMD!""'], { ...options, env: { ...env, VULYK_CMD: cmd }, windowsVerbatimArguments: true })
        : spawn(cmd, { ...options, shell: true });
      let out = '', late = false;
      const add = c => { if (out.length < 60000) out += c; screen(out); };
      p.stdout.setEncoding('utf8').on('data', add); p.stderr.setEncoding('utf8').on('data', add);
      const kill = () => { try { win ? spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']) : process.kill(-p.pid, 'SIGKILL'); } catch {} };
      const timer = setTimeout(() => { late = true; kill(); }, 120000);
      signal.addEventListener('abort', kill, { once: true });
      const end = () => { clearTimeout(timer); signal.removeEventListener('abort', kill); };
      p.on('error', e => { end(); no(e); });
      p.on('close', code => { end(); screen(out, true); ok(`${late ? 'Зупинено через 2 хвилини.' : `Код завершення: ${code}`}\n${out.slice(0, 60000) || '[без виводу]'}`); });
    });
  }
  const run = {
    async list_files() { const f = await listFiles(dir); show({ kind: 'folder', title: 'Папка завдання', lines: f.slice(0, 14).map(x => `${x.path} | ${sizeText(x.size)}`), more: Math.max(0, f.length - 14) }); return f.length ? f.map(x => `${x.path} (${x.size} Б)`).join('\n') : 'Папка порожня.'; },
    async list_folder({ path: p }) {
      const { full } = await locate(p); log(`Переглядає ${path.basename(full)}`);
      const items = await fs.readdir(full, { withFileTypes: true });
      const rows = await Promise.all(items.slice(0, 1000).map(async i => {
        if (i.isDirectory()) return `${i.name}/`;
        const st = i.isFile() && await fs.stat(path.join(full, i.name)).catch(() => null);
        return st ? `${i.name} | ${sizeText(st.size)} | ${dateText(st.mtime)}` : i.name;
      }));
      show({ kind: 'folder', title: path.basename(full), lines: rows.slice(0, 14), more: Math.max(0, items.length - 14) });
      return rows.join('\n') + (items.length > 1000 ? `\n[ще ${items.length - 1000}]` : '') || 'Папка порожня.';
    },
    async folder_summary({ path: p }) {
      const { root, full } = await locate(p); log(`Рахує файли в ${path.basename(full)}`);
      const data = await fs.realpath(dataDir), own = root === dir;
      show({ kind: 'count', title: path.basename(full), lines: [] });
      const text = await summarize(full, { signal, skip: f => !own && (SECRET.test(path.relative(root, f)) || f === data || f.startsWith(data + path.sep)) });
      show({ kind: 'count', title: path.basename(full), lines: head(text.replace(/\n\n/g, '\n')) });
      return text;
    },
    async read_file({ path: p, offset }) { const { root, full } = await locate(p); log(`Читає ${path.basename(full)}`);
      const out = await readForAgent(root, full, Number.isInteger(offset) && offset > 0 ? offset : 0), media = Array.isArray(out) && out[0];
      show({ kind: 'read', title: path.basename(full), lines: media ? [media.type === 'image' ? 'Дивиться на зображення' : 'Читає документ PDF'] : sheet(out).lines, ...(!media && sheet(out).cut && { cut: true }), ...(media?.type === 'image' && { image: { type: media.source.media_type, data: Buffer.from(media.source.data, 'base64') } }) });
      return out;
    },
    async write_file({ path: p, content }) { const l = await target(p); if (!l.own) await backup(l.full); await writeFile(l.root, l.full, content); log(`Записує ${path.basename(l.full)}`); show({ kind: 'write', title: path.basename(l.full), ...sheet(content) }); return 'Збережено.'; },
    async replace_in_file({ path: p, old_text, new_text }) { const l = await target(p); if (!l.own) await backup(l.full); await replaceInFile(l.root, l.full, old_text, new_text); log(`Редагує ${path.basename(l.full)}`); show({ kind: 'edit', title: path.basename(l.full), lines: [...head(old_text, 6).map(x => `- ${x}`), ...head(new_text, 7).map(x => `+ ${x}`)] }); return 'Замінено.'; },
    async move_file({ from, to }) {
      const a = await target(from), b = await target(to);
      if (!(await fs.stat(a.full)).isFile()) throw new Error('Переміщувати можна лише окремі файли.');
      if (await fs.stat(b.full).catch(() => null)) throw new Error('Файл із такою назвою вже є.');
      await fs.mkdir(path.dirname(b.full), { recursive: true });
      await fs.copyFile(a.full, b.full, fs.constants.COPYFILE_EXCL); await fs.unlink(a.full);
      log(`Переміщує ${path.basename(a.full)}`); show({ kind: 'move', title: path.basename(a.full), lines: [a.full, b.full] }); return 'Переміщено.';
    },
    async delete_file({ path: p }) { const l = await target(p); await allow('delete', 'Видалити файл?', l.full, true); await backup(l.full); await fs.unlink(l.full); log(`Видаляє ${path.basename(l.full)}`); show({ kind: 'delete', title: path.basename(l.full), lines: [l.full, 'Копію збережено'] }); return 'Видалено, копію збережено.'; },
    async ask_folder({ folder: f, reason }) { return folder(f, reason); },
    async run_command({ command: c, cwd, reason }) { const { full } = await locate(cwd); await allow('command', reason || 'Запустити команду?', `${c}\n\nПапка: ${full}`, false); log(`Запускає: ${c}`); return command(c, full); },
    async browser_open({ url }) { const u = await site(url); log(`Відкриває ${u.hostname}`); show({ kind: 'web', title: u.hostname, lines: ['Відкриває сторінку'] }); const page = await browser.page(taskId); await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30000 }); return view(page); },
    async browser_read() { const page = browser.current(taskId); if (!page) throw new Error('Сторінку ще не відкрито.'); return view(page); },
    async browser_click(input) {
      const { page, node, info } = await element(input);
      if (info.tag === 'A' && /^https?:/.test(info.href)) await site(info.href);
      else await allow('click', `Натиснути «${info.label || info.tag}» на ${new URL(page.url()).hostname}?`, page.url(), true);
      log(`Натискає «${info.label}»`); await node.click(); return view(page);
    },
    async browser_type(input) {
      const { page, node, info } = await element(input);
      if (info.type === 'password' || /cc-|one-time-code|password/.test(info.auto)) throw new Error('Паролі, коди й дані карток вводить лише замовник. Скористайся ask_user.');
      await node.fill(input.text); log(`Заповнює «${info.label}»`); await picture(page, `Заповнює «${info.label}»`); return 'Вписано.';
    },
    async browser_select(input) { const { node, info } = await element(input); await node.selectOption({ label: input.option }); log(`Вибирає «${input.option}» у «${info.label}»`); return 'Вибрано.'; },
    async browser_screenshot() { const page = browser.current(taskId); if (!page) throw new Error('Сторінку ще не відкрито.'); await site(page.url()); await picture(page); return [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await page.screenshot({ type: 'jpeg', quality: 70, scale: 'css' })).toString('base64') } }]; },
    async ask_user({ message }) { await allow('help', message, 'Зробіть це у вікні браузера й натисніть «Готово».', false); return 'Замовник підтвердив, що зробив це.'; },
  };
  return {
    defs, show,
    // Проміжні думки агента показуємо, лише поки він не зайнятий інструментом
    note(text) { if (!busy && String(text).trim()) show({ kind: 'think', title: '', lines: sheet(String(text).trim(), 10, 80).lines }); },
    async call(role, name, input) {
      const def = defs[role].find(d => d.name === name);
      if (!def) throw new Error(`Інструмент ${name} недоступний.`);
      if (!input || typeof input !== 'object') throw new Error('Хибні параметри.');
      for (const k of def.input_schema.required) if (typeof input[k] !== (def.input_schema.properties[k].type === 'integer' ? 'number' : 'string')) throw new Error(`Хибний параметр ${k}.`);
      signal.throwIfAborted();
      busy++;
      try { return await run[name](input); } finally { busy--; show({ done: true }); }
    },
  };
}
