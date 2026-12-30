// Готує latest.json для випуску: node installer/latest.mjs <тека> <файл>…  Програма бере з нього нову версію й контрольні суми.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [dir, ...files] = process.argv.slice(2), tag = `v${JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version}`;
const assets = files.map(f => {
  const b = fs.readFileSync(f), name = path.basename(f);
  return { name, size: b.length, digest: `sha256:${createHash('sha256').update(b).digest('hex')}`, browser_download_url: `https://github.com/Dimonchikk/vulyk/releases/download/${tag}/${name}` };
});
fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ tag_name: tag, assets }, null, 1));
