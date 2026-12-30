// Оновлення з GitHub: перевірка, завантаження зі звіркою контрольної суми, заміна встановленої програми.
import fs from 'node:fs/promises';
import { existsSync, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PAGE = 'https://github.com/Dimonchikk/vulyk/releases/latest';
// Спершу файл latest.json із випуску: у нього немає обмежень. API дозволяє лише 60 запитів на годину з однієї мережі, тому воно запасне.
const SOURCES = process.env.VULYK_RELEASES?.split(',') || [`${PAGE}/download/latest.json`, 'https://api.github.com/repos/Dimonchikk/vulyk/releases/latest']; // змінна потрібна лише для перевірок
const FILE = { win32: 'Vulyk-setup.exe', darwin: 'Vulyk-mac.dmg' }[process.platform];
const PREFIX = 'vulyk-update-';

export function newer(a, b) {
  const [x, y] = [a, b].map(v => String(v).split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// Самостійно оновлюємо лише встановлену програму, а не копію з кодом чи запуск просто з DMG.
function installed() {
  const exe = process.execPath, root = path.dirname(path.dirname(exe));
  if (process.platform === 'win32') return existsSync(path.join(root, 'Vulyk.exe')) && existsSync(path.join(root, 'unins000.exe')) ? {} : null;
  const app = process.platform === 'darwin' && /^(.+\.app)\/Contents\/Helpers\/node$/.exec(exe)?.[1];
  return app && !/^\/Volumes\/|\/AppTranslocation\//.test(app) && process.ppid > 1 ? { app, pid: process.ppid } : null;
}

export async function download(asset, file, progress = () => {}, cancel) {
  const want = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '')?.[1];
  if (!want) throw new Error('GitHub не дав контрольної суми.');
  const stop = new AbortController(); let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), 60000); };
  const out = createWriteStream(file), hash = createHash('sha256');
  try {
    alive();
    const r = await fetch(asset.browser_download_url, { signal: cancel ? AbortSignal.any([stop.signal, cancel]) : stop.signal, headers: { 'user-agent': 'vulyk' } });
    if (!r.ok) throw new Error(`Сервер відповів ${r.status}.`);
    let got = 0;
    for await (const part of r.body) { alive(); hash.update(part); got += part.length; if (!out.write(part)) await once(out, 'drain'); progress(Math.min(100, Math.floor(got / asset.size * 100))); }
  } finally { clearTimeout(timer); out.end(); await once(out, 'close'); }
  if (hash.digest('hex') !== want) throw new Error('Файл пошкоджено під час завантаження.');
}

// Замінює програму, коли вона вже закрилася. Не вийшло: повертає стару й відкриває DMG, щоб перетягнути вручну.
const MAC = `APP="$1"; PID="$2"; DIR="$3"
fail() { hdiutil detach "$DIR/mnt" -force; if [ -d "$DIR/old.app" ]; then rm -rf "$APP"; mv "$DIR/old.app" "$APP"; fi; open "$APP"; open "$DIR/${FILE}"; exit 1; }
mkdir "$DIR/mnt"
hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$DIR/mnt" "$DIR/${FILE}" || fail
for a in "$DIR/mnt/"*.app; do ditto "$a" "$DIR/new.app" || fail; done
hdiutil detach "$DIR/mnt" -force
codesign --verify --strict --deep "$DIR/new.app" || fail
kill -TERM "$PID"; i=0
while kill -0 "$PID" 2>/dev/null; do i=$((i+1)); [ $i -gt 100 ] && fail; sleep 0.2; done
mv "$APP" "$DIR/old.app" || fail
mv "$DIR/new.app" "$APP" || fail
open "$APP" || { sleep 2; open "$APP"; }
rm -rf "$DIR"
`;

async function latest() {
  let error;
  for (const url of SOURCES) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/vnd.github+json, application/json', 'user-agent': 'vulyk' } });
      if (r.ok) return await r.json();
      const reset = r.headers.get('x-ratelimit-remaining') === '0' && Number(r.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
      error = reset ? Object.assign(new Error(`GitHub тимчасово обмежив перевірки. Спробуйте за ${Math.min(60, Math.max(1, Math.ceil(reset / 60000)))} хв.`), { limited: true }) : new Error(`GitHub відповів ${r.status}.`);
    } catch (e) { error = e; }
  }
  throw error;
}

export function createUpdater({ version, busy, changed }) {
  const info = { version: null, status: 'idle', progress: 0, error: null };
  let asset = null;
  const set = patch => { Object.assign(info, patch); changed(); };
  async function check() {
    if (['loading', 'waiting', 'installing'].includes(info.status)) return info;
    const last = await latest(), tag = /^v?(\d+\.\d+\.\d+)$/.exec(last.tag_name)?.[1];
    if (!tag || !newer(tag, version)) { set({ version: null, status: 'idle', error: null }); return info; }
    asset = last.assets?.find(a => a.name === FILE) || null;
    set({ version: tag, status: 'available', error: null });
    return info;
  }
  async function run(place) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), PREFIX)), file = path.join(dir, FILE);
    try {
      await download(asset, file, p => { if (p !== info.progress) set({ progress: p }); });
      while (busy()) { if (info.status !== 'waiting') set({ status: 'waiting' }); await new Promise(ok => setTimeout(ok, 2000)); }
      set({ status: 'installing' });
      await new Promise(ok => setTimeout(ok, 800)); // сторінка встигає показати, що відбувається
      // Встановлювач зупиняє сервер разом із його процесами, тому запускаємо його через start: так він нам уже не належить.
      const p = process.platform === 'win32'
        ? spawn('cmd', ['/d', '/s', '/c', `"start "" "${file}" /SILENT /SUPPRESSMSGBOXES /NORESTART /VULYK=1"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
        : spawn('/bin/sh', ['-c', MAC, 'vulyk-update', place.app, String(place.pid), dir], { detached: true, stdio: 'ignore' });
      p.on('error', e => set({ status: 'available', error: e.message })); p.unref();
      // Досі працюємо, отже заміна не відбулася
      setTimeout(() => set({ status: 'available', error: 'Не вдалося встановити. Завантажте нову версію із сайту.' }), 180000).unref();
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      set({ status: 'available', error: `Не вдалося завантажити оновлення. ${e.name === 'AbortError' || e instanceof TypeError ? 'Перевірте інтернет і спробуйте ще раз.' : e.message}` });
    }
  }
  async function clean() {
    for (const n of await fs.readdir(os.tmpdir()).catch(() => [])) {
      const p = path.join(os.tmpdir(), n);
      if (n.startsWith(PREFIX) && Date.now() - (await fs.stat(p).catch(() => null))?.mtimeMs > 864e5) await fs.rm(p, { recursive: true, force: true }).catch(() => {});
    }
  }
  return {
    info, check,
    install() {
      if (info.status !== 'available') return {};
      const place = installed();
      if (!place || !asset) return { page: PAGE };
      set({ status: 'loading', progress: 0, error: null }); run(place);
      return {};
    },
    start() { clean(); const go = () => check().catch(() => {}); go(); setInterval(go, 36e5).unref(); },
  };
}
