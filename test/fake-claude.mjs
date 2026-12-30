#!/usr/bin/env node
// Імітація Claude Code для тестів: говорить із «Вуликом» через MCP.
import fs from 'node:fs';
const a = process.argv.slice(2);
if (a[0] === 'auth') process.exit(0);
if (process.env.ANTHROPIC_API_KEY) { console.error('ключ не мав потрапити сюди'); process.exit(1); }
let text = ''; for await (const c of process.stdin) text += c;
const { url, headers } = JSON.parse(fs.readFileSync(a[a.indexOf('--mcp-config') + 1])).mcpServers.vulyk;
let id = 0;
const rpc = async (method, params) => {
  const r = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const t = await r.text();
  return JSON.parse(t.startsWith(':') ? t.split('data: ')[1] : t).result;
};
await rpc('initialize', {});
const names = (await rpc('tools/list', {})).tools.map(t => t.name);
const call = (name, args) => rpc('tools/call', { name, arguments: args });
let out;
if (text.startsWith('Ти планувальник')) out = JSON.stringify({ title: 'Через Claude', steps: ['а'], criteria: ['б'], assumptions: [] });
else if (text.startsWith('Ти контролер') || text.startsWith('Ти незалежний')) {
  if (names.includes('write_file')) throw new Error('контролер не повинен писати');
  out = '```json\n' + JSON.stringify({ passed: true, summary: 'так', issues: [] }) + '\n```';
} else {
  const c = await call('run_command', { command: 'echo привіт', cwd: '.', reason: 'Перевірка' });
  await call('write_file', { path: 'вивід.txt', content: c.content[0].text });
  out = 'Готово';
}
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: out }));
