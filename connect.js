// Підключення Claude однією кнопкою: завантажує Claude Code з офіційного сервера, звіряє, встановлює й відкриває вхід у браузері.
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { claudeStatus, findClaude, own, start } from './claude.js';
import { download } from './update.js';

const BASE = process.env.VULYK_CLAUDE_RELEASES || 'https://downloads.claude.ai/claude-code-releases'; // змінна потрібна лише для перевірок
const PLATFORM = `${process.platform}-${process.arch}`;
const LOGIN_LIMIT = 15 * 60000;

async function sha256(file) { const h = createHash('sha256'); await pipeline(createReadStream(file), h); return h.digest('hex'); }

// Claude Code пише причину під заголовком «Couldn't…», а останнім рядком додає загальну пораду
function reason(text) {
  const lines = text.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '').split(/[\r\n]+/).map(l => l.trim()).filter(l => l && !/--force|^Paste code|^https:/.test(l));
  const at = lines.findLastIndex(l => /Couldn't install/.test(l));
  return (at >= 0 && lines.slice(at + 1).join(' ') || lines.at(-1) || 'Причина невідома.').slice(0, 300);
}
const exists = p => fs.access(p).then(() => true, () => false);
export async function hasBrowser() {
  const { ProgramFiles: a, LOCALAPPDATA: b } = process.env, c = process.env['ProgramFiles(x86)'];
  const list = process.platform === 'win32' ? [a, c, b].filter(Boolean).flatMap(d => [path.join(d, 'Microsoft/Edge/Application/msedge.exe'), path.join(d, 'Google/Chrome/Application/chrome.exe')])
    : process.platform === 'darwin' ? ['Google Chrome', 'Microsoft Edge'].map(n => `/Applications/${n}.app`) : ['/opt/google/chrome/chrome', '/opt/microsoft/msedge/msedge'];
  return (await Promise.all(list.map(exists))).includes(true);
}

export function createConnector({ changed, done }) {
  const info = { step: 'idle', progress: 0, link: null, error: null };
  let stop = null, login = null;
  const set = patch => { Object.assign(info, patch); changed(); };

  async function run(args, bin, signal, limit, onText = () => {}) {
    const p = start(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    p.stdin.on('error', () => {});
    let text = '', late = false;
    const kill = () => p.kill(), timer = setTimeout(() => { late = true; kill(); }, limit);
    signal.addEventListener('abort', kill);
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', t => { text = (text + t).slice(-4000); onText(text, p); });
    const code = await new Promise((ok, no) => { p.on('error', no); p.on('close', ok); }).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', kill); });
    signal.throwIfAborted();
    return { code, text, late };
  }

  // Завантажує Claude Code у тимчасову папку, звіряє й передає далі
  async function fetched(signal, use) {
    const get = async (p, type) => { const r = await fetch(`${BASE}/${p}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) }); if (!r.ok) throw new Error(`Сервер відповів ${r.status}.`); return r[type](); };
    const version = (await get('latest', 'text')).trim();
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error('Сервер Claude недоступний. Можливо, він не працює у вашій країні.');
    const full = (await get(`${version}/manifest.json`, 'json')).platforms?.[PLATFORM];
    if (!full || !/^[0-9a-f]{64}$/.test(full.checksum)) throw new Error('Для цього комп’ютера немає Claude Code.');
    // Стиснений файл у кілька разів менший, але його вміє розпакувати не кожна версія Node.js
    const small = zlib.createZstdDecompress && (await get(`${version}/manifest.zst.json`, 'json').catch(() => null))?.platforms?.[PLATFORM];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-claude-')), name = process.platform === 'win32' ? 'claude.exe' : 'claude', bin = path.join(dir, name);
    const show = patch => { if (info.step !== 'idle') set(patch); }; // тихе оновлення нічого не показує
    try {
      const pull = (from, to, m) => download({ browser_download_url: `${BASE}/${version}/${PLATFORM}/${from}`, digest: `sha256:${m.checksum}`, size: m.size }, to, p => { if (p !== info.progress) show({ progress: p }); }, signal);
      // Якщо стисненого файлу немає або він пошкоджений, беремо повний
      if (small && await pull(path.basename(small.binary || `${name}.zst`), `${bin}.zst`, small).then(() => true, e => { signal.throwIfAborted(); console.error(`Стиснений файл: ${e.message}`); return false; })) {
        show({ step: 'install' });
        await pipeline(createReadStream(`${bin}.zst`), zlib.createZstdDecompress(), createWriteStream(bin), { signal });
        if (await sha256(bin) !== full.checksum) throw new Error('Файл пошкоджено під час завантаження.');
        await fs.rm(`${bin}.zst`, { force: true });
      } else { show({ progress: 0 }); await pull(name, bin, full); show({ step: 'install' }); }
      await fs.chmod(bin, 0o755);
      await use(bin);
    } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {}); }
  }

  const works = async (bin, signal) => { try { return (await run(['--version'], bin, signal, 60000)).code === 0; } catch { signal.throwIfAborted(); return false; } };
  // Кладе перевірений файл у папку «Вулика». Стару копію спершу відсуваємо: Windows не дає замінити запущену програму.
  async function keep(bin) {
    const next = `${own.bin}.new`, old = `${own.bin}.old`;
    await fs.mkdir(path.join(own.dir, 'home'), { recursive: true });
    await fs.copyFile(bin, next); await fs.chmod(next, 0o755);
    await fs.rm(old, { force: true }).catch(() => {});
    await fs.rename(own.bin, old).catch(() => {});
    await fs.rename(next, own.bin);
    await fs.rm(old, { force: true }).catch(() => {});
  }

  async function install(signal) {
    set({ step: 'download', progress: 0 });
    await fetched(signal, async bin => {
      const r = await run(['install', 'latest'], bin, signal, 10 * 60000).catch(e => { signal.throwIfAborted(); return { code: -1, text: e.message }; });
      const found = r.code === 0 && await findClaude();
      if (found && await works(found, signal)) return;
      // Звичайне встановлення буває неможливим через права, антивірус чи інший Claude. Тоді працюємо з власною копією.
      const why = r.late ? 'Встановлення триває надто довго.' : reason(r.text);
      console.error(`Claude Code: ${why}`);
      await fs.writeFile(path.join(path.dirname(own.dir), 'connect.log'), `${new Date().toISOString()}\n${r.text}\n`).catch(() => {});
      try { await keep(bin); } catch (e) { signal.throwIfAborted(); if (e.code === 'ENOSPC') throw e; throw new Error(`Встановлення не завершилося. ${why}`); }
      if (!await works(own.bin, signal)) { await fs.rm(own.dir, { recursive: true, force: true }).catch(() => {}); throw new Error(`Встановлення не завершилося. ${why}`); }
    });
  }

  async function signIn(signal) {
    set({ step: 'login', link: null });
    const r = await run(['auth', 'login', '--claudeai'], await findClaude(), signal, LOGIN_LIMIT, (text, p) => {
      login = p;
      const link = /https:\/\/[^\s\x1b]+(?=\s)/.exec(text)?.[0];
      if (link && link !== info.link) set({ link });
    }).finally(() => { login = null; });
    if (r.late) throw new Error('Вхід не завершено. Натисніть «Підключити» і спробуйте ще раз.');
    if (r.code !== 0) throw new Error(`Увійти не вдалося. ${reason(r.text)}`);
  }

  return {
    info,
    async start() {
      if (info.step !== 'idle') return;
      stop = new AbortController();
      const { signal } = stop;
      set({ step: 'check', progress: 0, link: null, error: null });
      let error = null;
      try {
        let s = await claudeStatus();
        if (!s.installed) { await install(signal); s = await claudeStatus(); }
        if (!s.loggedIn) await signIn(signal);
      } catch (e) {
        if (!signal.aborted) error = e.code === 'ENOSPC' ? 'На диску замало місця: потрібно близько 1 ГБ.' : e instanceof TypeError || e.name === 'AbortError' || e.name === 'TimeoutError' ? 'Немає зв’язку із сервером Claude. Перевірте інтернет і спробуйте ще раз.' : e.message;
      }
      await done().catch(() => {});
      set({ step: 'idle', link: null, error });
    },
    code(text) { if (login && typeof text === 'string' && /^[\w.~-]{4,1500}#[\w.~-]{4,1500}$/.test(text.trim())) login.stdin.write(`${text.trim()}\n`); else throw new Error('Скопіюйте код повністю, разом зі знаком # посередині.'); },
    cancel() { stop?.abort(); },
    // Власна копія сама не оновлюється, тож раз на два тижні тихо беремо свіжу
    async refresh() {
      const s = await fs.stat(own.bin).catch(() => null);
      if (!s || Date.now() - s.mtimeMs < 14 * 864e5 || info.step !== 'idle') return;
      await fetched(new AbortController().signal, async bin => { await keep(bin); await fs.utimes(own.bin, new Date(), new Date()); }).catch(e => console.error(`Оновлення Claude Code: ${e.message}`));
    },
  };
}
