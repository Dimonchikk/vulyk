// Перегляд папок для вікна «Виберіть папку»: лише назви папок, без файлів і службових місць.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SECRET, checkFolder } from './toolbox.js';

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const isDir = p => fs.stat(p).then(s => s.isDirectory(), () => false);
// Відключений мережевий диск може відповідати дуже довго, тому не чекаємо.
const soon = (promise, ms, fallback) => { let t; return Promise.race([promise, new Promise(ok => { t = setTimeout(ok, ms, fallback); })]).finally(() => clearTimeout(t)); };

// OneDrive переносить «Робочий стіл» і «Документи», тож справжні адреси питаємо у Windows.
const WHERE = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$k=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';foreach($n in 'Desktop','Personal','{374DE290-123F-4565-9164-39C4925E467B}'){[Environment]::ExpandEnvironmentVariables([string]$k.$n)}`;
const askWindows = () => new Promise(ok => {
  const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', WHERE], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 8000 });
  let out = ''; p.stdout.setEncoding('utf8').on('data', c => { out += c; });
  p.on('error', () => ok([])); p.on('close', () => ok(out.split(/\r?\n/).map(s => s.trim())));
});
let known;
export async function places() {
  const home = os.homedir();
  known ??= WIN ? askWindows() : Promise.resolve([]);
  const real = await soon(known, 4000, []);
  const main = await Promise.all([['Робочий стіл', 'Desktop'], ['Документи', 'Documents'], ['Завантаження', 'Downloads']].map(async ([name, dir], i) => {
    for (const p of [real[i], path.join(home, dir)]) if (p && path.isAbsolute(p) && await soon(isDir(p), 800, false)) return { name, path: p };
  }));
  let disks = [];
  if (WIN) disks = await Promise.all([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(async l => await soon(isDir(`${l}:\\`), 800, false) && { name: `Диск ${l}:`, path: `${l}:\\` }));
  if (MAC) disks = (await fs.readdir('/Volumes', { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory() && !/^(\.|com\.apple\.|Recovery$)/.test(d.name)).map(d => ({ name: d.name, path: `/Volumes/${d.name}` }));
  return [...main, { name: 'Моя папка', path: home }, ...disks].filter(Boolean);
}

const hidden = (dir, name) => /^[.$]|^System Volume Information$/i.test(name) || SECRET.test(path.join(dir, name))
  || MAC && (/\.(app|photoslibrary|bundle)$/i.test(name) || name === 'Library' && dir === os.homedir());

export async function browse(raw, dataDir) {
  const list = await places();
  const at = raw === undefined ? os.homedir() : raw; // «Робочий стіл» на Mac спершу питає дозволу
  if (typeof at !== 'string' || !path.isAbsolute(at)) throw new Error('Потрібен повний шлях до папки.');
  const full = path.resolve(at), up = path.dirname(full);
  const out = { path: full, parent: up === full ? null : up, places: list, dirs: [], blocked: null };
  try {
    const found = await Promise.all((await fs.readdir(full, { withFileTypes: true })).map(async d =>
      !hidden(full, d.name) && (d.isDirectory() || !WIN && d.isSymbolicLink() && await isDir(path.join(full, d.name))) && { name: d.name, path: path.join(full, d.name) }));
    out.dirs = found.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'uk', { numeric: true }));
  } catch (e) {
    out.blocked = e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'Такої папки немає.'
      : MAC ? 'Mac не дає доступу до цієї папки. Дозвольте його: Системні параметри → Приватність і безпека → Файли та папки → Вулик.' : 'Система не дає доступу до цієї папки.';
    return out;
  }
  await checkFolder(full, dataDir).catch(e => { out.blocked = e.message; });
  return out;
}
