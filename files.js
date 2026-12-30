import fs from 'node:fs/promises';
import path from 'node:path';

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
