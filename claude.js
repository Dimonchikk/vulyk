// Підключення через Claude Code: агенти працюють за вашим входом у Claude, а всі дії йдуть через інструменти «Вулика».
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { TaskError } from './agents.js';

const WIN = process.platform === 'win32';
// Запасна копія Claude Code: коли звичайне встановлення не вдалося, програма і вхід лежать у папці «Вулика».
export const own = { dir: '', bin: '' };
export function setOwn(dataDir) { own.dir = path.join(dataDir, 'claude-code'); own.bin = path.join(own.dir, WIN ? 'claude.exe' : 'claude'); }
export async function findClaude() {
  if (process.env.VULYK_CLAUDE) return process.env.VULYK_CLAUDE;
  if (own.bin && await fs.access(own.bin).then(() => true, () => false)) return own.bin;
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(WIN && process.env.APPDATA ? [path.join(process.env.APPDATA, 'npm')] : [])];
  for (const d of dirs) for (const n of WIN ? ['claude.exe', 'claude.cmd'] : ['claude']) {
    if (!path.isAbsolute(d)) continue;
    const f = path.join(d, n);
    if (await fs.access(f).then(() => true, () => false)) return f;
  }
  return null;
}
export function start(bin, args, options) {
  const env = { ...process.env, MCP_TOOL_TIMEOUT: '7200000' };
  delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_AUTH_TOKEN; // щоб працював саме вхід у Claude
  if (bin === own.bin) Object.assign(env, { CLAUDE_CONFIG_DIR: path.join(own.dir, 'home'), DISABLE_AUTOUPDATER: '1' }); // її оновлює сам «Вулик»
  if (/\.cmd$/i.test(bin)) return spawn([bin, ...args].map(a => `"${a}"`).join(' '), { ...options, env, shell: true, windowsHide: true });
  return spawn(bin, args, { ...options, env, windowsHide: true });
}
export async function claudeStatus() {
  const bin = await findClaude();
  if (!bin) return { installed: false, loggedIn: false };
  const loggedIn = await new Promise(ok => {
    let p; try { p = start(bin, ['auth', 'status'], { stdio: 'ignore' }); } catch { return ok(false); }
    const t = setTimeout(() => { p.kill(); ok(false); }, 15000);
    p.on('error', () => { clearTimeout(t); ok(false); });
    p.on('close', c => { clearTimeout(t); ok(c === 0); });
  });
  return { installed: true, loggedIn, own: bin === own.bin };
}

const fits = (s, v) => s.type === 'array' ? Array.isArray(v) && v.every(x => fits(s.items, x))
  : s.type === 'object' ? Boolean(v) && typeof v === 'object' && s.required.every(k => fits(s.properties[k], v[k]))
  : s.type === 'integer' ? Number.isInteger(v) : typeof v === s.type;

const sessions = new Map();
const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const toMcp = r => typeof r === 'string' ? [{ type: 'text', text: r }] : r.map(b => b.type === 'image'
  ? { type: 'image', data: b.source.data, mimeType: b.source.media_type }
  : { type: 'text', text: 'PDF можна прочитати лише при підключенні через API-ключ. Повідом про це замовника.' });

export async function handleMcp(req, res, readBody) {
  const s = sessions.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!s) { res.writeHead(401).end(); return; }
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const m = await readBody(req);
  if (m.id === undefined) { res.writeHead(202).end(); return; }
  const send = v => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (m.method === 'initialize') return send(rpc(m.id, { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'vulyk', version: '1.0.0' } }));
  if (m.method === 'ping') return send(rpc(m.id, {}));
  if (m.method === 'tools/list') return send(rpc(m.id, { tools: s.box.defs[s.role].map(d => ({ name: d.name, description: d.description, inputSchema: d.input_schema })) }));
  if (m.method !== 'tools/call') return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  // Дозвіл замовника може тривати довго, тому тримаємо з'єднання живим.
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(': ok\n\n');
  const beat = setInterval(() => res.write(': чекаємо\n\n'), 15000);
  let result;
  try { result = { content: toMcp(await s.box.call(s.role, m.params?.name, m.params?.arguments ?? {})) }; }
  catch (e) { result = { isError: true, content: [{ type: 'text', text: e.code === 'ENOENT' ? 'Файл не знайдено.' : e.message }] }; }
  clearInterval(beat);
  res.end(`event: message\ndata: ${JSON.stringify(rpc(m.id, result))}\n\n`);
}

export async function runClaude({ task, settings, signal, system, prompt, role, schema, box, port, dataDir, log, search }) {
  const bin = await findClaude();
  if (!bin) throw new TaskError('Claude Code не знайдено. Відкрийте налаштування, щоб підключити його.');
  const token = randomBytes(24).toString('hex');
  // Порожня нейтральна папка: файли завдання не можуть підсунути Claude Code свої налаштування.
  const cwd = path.join(dataDir, 'claude');
  await fs.mkdir(cwd, { recursive: true });
  const config = path.join(cwd, `${token.slice(0, 12)}.json`);
  await fs.writeFile(config, JSON.stringify({ mcpServers: { vulyk: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 });
  sessions.set(token, { box, role });
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', settings.model, '--effort', settings.effort, '--max-turns', '80',
    '--permission-mode', 'dontAsk', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', config,
    '--tools', search ? 'WebSearch' : '', '--allowedTools', 'mcp__vulyk', ...(search ? ['WebSearch'] : [])];
  const input = `${system}\n\nДля роботи з файлами${role === 'work' ? ', браузером і командами' : ''} використовуй лише інструменти сервера vulyk.\n\n${prompt}`
    + (schema ? `\n\nУ фінальній відповіді поверни лише один об'єкт JSON за цією схемою, без пояснень і без огорожі коду:\n${JSON.stringify(schema)}` : '');
  try {
    signal.throwIfAborted();
    const result = await new Promise((ok, no) => {
      const p = start(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
      let buf = '', err = '', final;
      const line = l => {
        let e; try { e = JSON.parse(l); } catch { return; }
        if (e.type === 'result') final = e;
        if (e.type === 'assistant' && !schema) for (const b of e.message?.content || []) if (b.type === 'text') box.note(b.text);
        if (e.type === 'assistant') for (const b of e.message?.content || []) if (b.type === 'tool_use' && b.name === 'WebSearch') log(`Шукає в інтернеті: ${b.input?.query || ''}`);
      };
      p.stdout.setEncoding('utf8').on('data', c => { buf += c; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(line); });
      p.stderr.setEncoding('utf8').on('data', c => { err = (err + c).slice(-2000); });
      p.stdin.on('error', () => {}); p.stdin.end(input);
      const kill = () => { if (WIN) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']); else p.kill(); };
      signal.addEventListener('abort', kill, { once: true });
      p.on('error', no);
      p.on('close', () => {
        signal.removeEventListener('abort', kill);
        if (buf) line(buf);
        if (signal.aborted) return no(new Error('aborted'));
        if (!final) return no(new TaskError(`Claude Code завершився без відповіді. ${err.trim().split('\n').at(-1) || ''}`));
        if (final.subtype === 'error_max_turns') return no(new TaskError('Агент зробив забагато кроків. Спробуйте розбити завдання на менші.'));
        if (final.is_error || final.subtype !== 'success') return no(new TaskError(`Claude повідомив: ${final.result || final.subtype}`));
        ok(String(final.result ?? '').trim());
      });
    });
    if (!schema) return result;
    const a = result.indexOf('{'), z = result.lastIndexOf('}');
    let v; try { v = JSON.parse(result.slice(a, z + 1)); } catch { throw new TaskError('Агент повернув пошкоджену відповідь. Натисніть «Продовжити».'); }
    if (!fits(schema, v)) throw new TaskError('Агент повернув відповідь у неправильному форматі. Натисніть «Продовжити».');
    return v;
  } finally {
    sessions.delete(token);
    await fs.rm(config, { force: true });
  }
}
