import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const MEDIA = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const PAGE = 100_000;

// Повертає абсолютний шлях, лише якщо він лежить усередині папки завдання (з урахуванням символьних посилань).
export async function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) throw new Error('Потрібен відносний шлях до файлу.');
  const base = await fs.realpath(root);
  const full = path.resolve(base, rel);
  const inside = p => p === base || p.startsWith(base + path.sep);
  if (!inside(full)) throw new Error('Шлях виходить за межі папки завдання.');
  let probe = full;
  for (;;) {
    let real;
    try { real = await fs.realpath(probe); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (real) {
      if (!inside(real)) throw new Error('Шлях виходить за межі папки завдання.');
      return full;
    }
    probe = path.dirname(probe);
  }
}

export async function listFiles(root) {
  const out = [];
  async function walk(dir, prefix) {
    let items = [];
    try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.isDirectory()) await walk(path.join(dir, it.name), rel);
      else if (it.isFile()) out.push({ path: rel, size: (await fs.stat(path.join(dir, it.name))).size });
    }
  }
  await walk(root, '');
  return out;
}

export const sizeText = n => n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(1)} КБ` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} МБ` : `${(n / 1073741824).toFixed(2)} ГБ`;
export const dateText = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Підсумок папки разом із вкладеними: типи, найбільші файли й точні копії. Нічого не змінює.
export async function summarize(root, { skip, signal, maxFiles = 20000, maxHash = 3e9, maxTime = 60000 }) {
  const end = Date.now() + maxTime;
  const files = []; let folders = 0, hidden = 0, cut = false;
  const queue = [root];
  while (queue.length && !cut) {
    signal.throwIfAborted();
    const dir = queue.shift(), items = await fs.readdir(dir, { withFileTypes: true }).catch(() => { hidden++; return []; });
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (skip(full)) hidden++;
      else if (it.isDirectory()) { folders++; queue.push(full); }
      else if (it.isFile()) {
        if (files.length >= maxFiles) { cut = true; break; }
        const st = await fs.stat(full).catch(() => null);
        if (st) files.push({ path: path.relative(root, full).split(path.sep).join('/'), full, size: st.size, date: st.mtime, local: st.blocks !== 0 || st.size < 4096 }); else hidden++;
      }
    }
  }
  const total = files.reduce((n, f) => n + f.size, 0), types = new Map(), sizes = new Map();
  for (const f of files) {
    const type = path.extname(f.path).toLowerCase() || 'без розширення', t = types.get(type) || { n: 0, size: 0 };
    t.n++; t.size += f.size; types.set(type, t);
    // Файли, що лежать лише в хмарі, не читаємо: інакше OneDrive почав би їх завантажувати
    if (f.size && f.local) sizes.set(f.size, [...sizes.get(f.size) || [], f]);
  }
  const same = new Map(); let read = 0, unchecked = 0;
  for (const group of [...sizes.values()].filter(g => g.length > 1)) for (const f of group) {
    if (read + f.size > maxHash || Date.now() > end) { unchecked++; continue; }
    read += f.size;
    const h = createHash('sha256');
    try { await pipeline(createReadStream(f.full), h, { signal }); } catch { signal.throwIfAborted(); unchecked++; continue; }
    const key = h.digest('hex'); same.set(key, [...same.get(key) || [], f]);
  }
  const copies = [...same.values()].filter(g => g.length > 1).sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
  const line = f => `${f.path} | ${sizeText(f.size)} | ${dateText(f.date)}`;
  return [
    `Файлів: ${files.length}, папок усередині: ${folders}, разом ${sizeText(total)}.${cut ? ` Файлів більше, пораховано перші ${maxFiles}.` : ''}${hidden ? ` Пропущено закритих або недоступних місць: ${hidden}.` : ''}`,
    `\nЗа типами:\n${[...types].sort((a, b) => b[1].size - a[1].size).slice(0, 60).map(([t, v]) => `${t}: ${v.n}, ${sizeText(v.size)}`).join('\n') || 'немає'}`,
    `\nНайбільші файли (розмір, дата зміни):\n${[...files].sort((a, b) => b.size - a.size).slice(0, 30).map(line).join('\n') || 'немає'}`,
    `\nТочні копії, порівняно за вмістом:\n${copies.slice(0, 50).map(g => `${sizeText(g[0].size)}: ${g.map(f => `${f.path} (${dateText(f.date)})`).join(' = ')}`).join('\n') || 'немає'}${copies.length > 50 ? `\n[ще груп: ${copies.length - 50}]` : ''}${unchecked ? `\nНе порівняно файлів: ${unchecked}.` : ''}`,
  ].join('\n');
}

export async function readForAgent(root, rel, offset = 0) {
  const full = await safePath(root, rel);
  const buf = await fs.readFile(full);
  const ext = path.extname(full).toLowerCase();
  if (MEDIA[ext] || ext === '.pdf') {
    if (buf.length > 5_000_000) throw new Error('Файл завеликий: до 5 МБ для зображень і PDF.');
    const source = { type: 'base64', media_type: MEDIA[ext] || 'application/pdf', data: buf.toString('base64') };
    return [{ type: ext === '.pdf' ? 'document' : 'image', source }];
  }
  if (buf.subarray(0, 8000).includes(0)) throw new Error('Це двійковий файл, його не можна прочитати як текст.');
  const text = buf.toString('utf8');
  const part = text.slice(offset, offset + PAGE);
  const end = offset + part.length;
  return end < text.length ? `${part}\n\n[Показано ${offset}-${end} з ${text.length} символів. Далі: offset=${end}]` : (part || '[порожній файл]');
}

export async function writeFile(root, rel, content) {
  const full = await safePath(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

export async function replaceInFile(root, rel, oldText, newText) {
  const full = await safePath(root, rel);
  const text = await fs.readFile(full, 'utf8');
  const count = oldText ? text.split(oldText).length - 1 : 0;
  if (count !== 1) throw new Error(`Фрагмент має траплятися рівно один раз, знайдено: ${count}.`);
  await fs.writeFile(full, text.replace(oldText, () => newText));
}
