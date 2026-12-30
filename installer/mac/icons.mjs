// Малює іконку й тло DMG з docs/logo.svg. Потрібні Mac і Chrome: node installer/mac/icons.mjs
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const dir = new URL('.', import.meta.url), tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'vulyk-'));
const logo = await fs.readFile(new URL('../../docs/logo.svg', dir), 'utf8');
const out = name => new URL(name, dir).pathname.split('/').map(decodeURIComponent).join('/');
const browser = await chromium.launch({ channel: 'chrome' });
async function shot(html, w, h, scale, file) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  await page.setContent(`<style>*{margin:0}body{width:${w}px;height:${h}px;overflow:hidden}</style>${html}`);
  await page.screenshot({ path: file, omitBackground: true }); await page.close();
}
const set = path.join(tmp, 'Vulyk.iconset'); await fs.mkdir(set);
for (const s of [16, 32, 128, 256, 512]) for (const k of [1, 2]) {
  // Іконки macOS мають поля: 824 з 1024
  const px = s * k, size = px * 824 / 1024, pad = (px - size) / 2;
  await shot(`<div style="padding:${pad}px;filter:drop-shadow(0 ${px * .008}px ${px * .012}px #0005)">${logo.replace('<svg ', `<svg style="display:block;width:${size}px;height:${size}px" `)}</div>`, px, px, 1, path.join(set, `icon_${s}x${s}${k === 2 ? '@2x' : ''}.png`));
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', out('Vulyk.icns')]);
const bg = `<div style="width:640px;height:400px;background:linear-gradient(#f5f8f7,#dcebe7);font:600 17px -apple-system,Helvetica;color:#17695f;text-align:center"><div style="padding-top:44px">Перетягніть «Вулик» у «Програми»</div>
<svg style="position:absolute;left:276px;top:166px" width="88" height="48" viewBox="0 0 88 48" fill="none" stroke="#e59a2c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 24h72M60 7l19 17-19 17"/></svg></div>`;
for (const k of [1, 2]) await shot(bg, 640, 400, k, path.join(tmp, `bg${k}.png`));
execFileSync('sips', ['-s', 'dpiWidth', '144', '-s', 'dpiHeight', '144', path.join(tmp, 'bg2.png')], { stdio: 'ignore' });
execFileSync('tiffutil', ['-cathidpicheck', path.join(tmp, 'bg1.png'), path.join(tmp, 'bg2.png'), '-out', out('background.tiff')], { stdio: 'ignore' });
await fs.copyFile(path.join(tmp, 'bg2.png'), process.argv[2] || path.join(tmp, 'preview.png'));
await browser.close(); await fs.rm(tmp, { recursive: true });
