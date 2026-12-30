// Вдає сервер Claude Code для перевірок: віддає маленьку «програму», яка вміє install, auth status і auth login.
import http from 'node:http';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
const PROGRAM = `#!${process.execPath}
const fs = require('fs'), path = require('path'), os = require('os'), a = process.argv.slice(2), home = os.homedir();
const bin = path.join(home, '.local', 'bin'), key = path.join(process.env.CLAUDE_CONFIG_DIR || home, 'in');
if (a[0] === '--version') process.exit(0);
else if (a[0] === 'install' && process.env.FAKE_NO_INSTALL) { console.log("Checking installation…\\n✘ Couldn't install Claude Code\\n\\nEPERM: operation not permitted\\n\\nTry running with --force to override checks"); process.exit(1); }
else if (a[0] === 'install') { fs.mkdirSync(bin, { recursive: true }); fs.copyFileSync(__filename, path.join(bin, 'claude')); fs.chmodSync(path.join(bin, 'claude'), 0o755); }
else if (a[1] === 'status') process.exit(fs.existsSync(key) ? 0 : 1);
else if (a[1] === 'login') { console.log('visit:\\nhttps://claude.ai/oauth/authorize?x=1\\n'); process.stdin.on('data', d => { if (String(d).trim() === 'good#code-123') { fs.writeFileSync(key, ''); process.exit(0); } process.exit(1); }); }
`;
export function fakeRelease({ broken = false, lost = false, noZst = false } = {}) {
  const full = Buffer.from(PROGRAM), zst = zlib.zstdCompressSync?.(full), sum = b => createHash('sha256').update(b).digest('hex'), id = `${process.platform}-${process.arch}`;
  const of = (b, binary) => JSON.stringify({ platforms: { [id]: { binary, checksum: broken ? '0'.repeat(64) : sum(b), size: b.length } } });
  return http.createServer((q, r) => {
    const f = q.url.split('/').at(-1), body = { latest: '9.9.9\n', 'manifest.json': of(full, 'claude'), 'manifest.zst.json': zst && !noZst && of(zst, lost ? 'lost.zst' : 'claude.zst'), claude: full, 'claude.zst': zst }[f];
    if (!body) r.writeHead(404); r.end(body || '');
  });
}
if (process.argv[2]) fakeRelease().listen(Number(process.argv[2]), '127.0.0.1');
