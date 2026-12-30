// Кладе справжній вигляд програми на сайт: docs/app — це public плюс docs/app/demo.js, який замість сервера показує запис роботи.
// node site.mjs оновлює копію, node site.mjs --check лише порівнює.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), check = process.argv.includes('--check');
const near = s => s.replace(/(from '|(?:src|href)=")\//g, (m, a) => a.startsWith('from') ? `${a}./` : a);
let stale = 0;
for (const name of await fs.readdir(path.join(here, 'public'))) {
  let text = near((await fs.readFile(path.join(here, 'public', name), 'utf8')).replace(/\r\n/g, '\n'));
  if (name === 'index.html') text = text.replace('<head>', '<head>\n<meta name="robots" content="noindex">').replace('<script src="theme.js"></script>', '<script src="demo.js"></script>').replace('</head>', '<style>header,.pop,#demo,.chip:has(#attach){display:none!important}main{padding-top:22px}</style>\n</head>');
  if (name === 'theme.js') continue; // тему задає сторінка сайту
  const to = path.join(here, 'docs', 'app', name), old = await fs.readFile(to, 'utf8').then(s => s.replace(/\r\n/g, '\n'), () => null);
  if (old === text) continue;
  stale++; if (check) console.error(`docs/app/${name} застарів. Запустіть: npm run site`); else await fs.writeFile(to, text);
}
if (check && stale) process.exit(1);
