// Малює іконку й картинки встановлювача з docs/logo.svg. Потрібен Chrome: node installer/icons.mjs
import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';

const dir = new URL('.', import.meta.url);
const logo = await fs.readFile(new URL('../docs/logo.svg', dir), 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const draw = (w, h, size, bg) => page.evaluate(async ({ logo, w, h, size, bg }) => {
  const img = new Image(); img.src = 'data:image/svg+xml,' + encodeURIComponent(logo.replace('<svg ', `<svg width="${size}" height="${size}" `)); await img.decode();
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  if (bg) { const f = g.createLinearGradient(0, 0, 0, h); bg.forEach((x, i) => f.addColorStop(i / Math.max(1, bg.length - 1), x)); g.fillStyle = f; g.fillRect(0, 0, w, h); }
  g.drawImage(img, (w - size) / 2, (h - size) / 2, size, size);
  return { px: [...g.getImageData(0, 0, w, h).data], png: c.toDataURL('image/png').split(',')[1] };
}, { logo, w, h, size, bg });
const header = (w, h, bits) => { const b = Buffer.alloc(40); b.writeUInt32LE(40, 0); b.writeInt32LE(w, 4); b.writeInt32LE(h, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(bits, 14); return b; };
function rows(px, w, h, n, pad) {
  const out = Buffer.alloc((w * n + pad) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((h - 1 - y) * w + x) * 4, o = y * (w * n + pad) + x * n; out[o] = px[i + 2]; out[o + 1] = px[i + 1]; out[o + 2] = px[i]; if (n === 4) out[o + 3] = px[i + 3]; }
  return out;
}
const images = [];
for (const s of [16, 20, 24, 32, 40, 48, 64, 256]) {
  const { px, png } = await draw(s, s, s);
  images.push([s, s === 256 ? Buffer.from(png, 'base64') : Buffer.concat([header(s, s * 2, 32), rows(px, s, s, 4, 0), Buffer.alloc(Math.ceil(s / 32) * 4 * s)])]);
}
const head = Buffer.alloc(6 + 16 * images.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
let at = head.length;
images.forEach(([s, b], i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12); at += b.length; });
await fs.writeFile(new URL('vulyk.ico', dir), Buffer.concat([head, ...images.map(x => x[1])]));
for (const [name, w, h, size, bg] of [['wizard-small.bmp', 138, 138, 126, ['#fff']], ['wizard.bmp', 328, 628, 190, ['#17695f', '#072e2b']]]) {
  const { px } = await draw(w, h, size, bg), data = rows(px, w, h, 3, (4 - w * 3 % 4) % 4), file = Buffer.alloc(14);
  file.write('BM'); file.writeUInt32LE(54 + data.length, 2); file.writeUInt32LE(54, 10);
  await fs.writeFile(new URL(name, dir), Buffer.concat([file, header(w, h, 24), data]));
}
await browser.close();
