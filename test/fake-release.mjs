// Вдає сторінку випусків GitHub: node fake-release.mjs <файл> <порт>. Для перевірки кнопки «Оновити».
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [file, port] = process.argv.slice(2), bytes = fs.readFileSync(file);
const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
http.createServer((q, r) => q.url === '/file' ? r.end(bytes) : r.end(JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name: path.basename(file), size: bytes.length, digest, browser_download_url: `http://127.0.0.1:${port}/file` }] }))).listen(Number(port), '127.0.0.1');
