// Екран агента: що він робить саме зараз. Увесь вміст вставляється лише як текст.
const el = (tag, className, text, ...kids) => { const n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; n.append(...kids.filter(Boolean)); return n; };
const VERB = { think: 'Думає', folder: 'Переглядає папку', count: 'Рахує файли', read: 'Читає файл', write: 'Записує файл', edit: 'Редагує файл', move: 'Переміщує файл', delete: 'Видалено', command: 'Виконує команду', web: 'У браузері', search: 'Шукає в інтернеті', ask: 'Чекає на ваш дозвіл', off: 'Екран вимкнено' };
export const ACTIVE = ['planning', 'working', 'reviewing'];

// Стан екрана для завдання: запит дозволу важливіший за останню дію
export function seen(t, s) {
  if (!t || !ACTIVE.includes(t.status)) return { kind: 'off', title: '', lines: [] };
  if (t.ask) return { kind: 'ask', title: t.ask.text, lines: String(t.ask.detail || '').split('\n') };
  if (!s) return { kind: 'think', title: '', lines: [] };
  if (s.kind !== 'think' || s.lines.length) return s;
  const p = t.plan;
  return { ...s, lines: t.status === 'planning' || !p ? [t.brief] : t.status === 'working' ? p.steps : p.criteria, list: Boolean(p) && t.status !== 'planning' };
}
export const verb = s => VERB[s.kind] || VERB.think;
export const shotOf = (t, s) => s.shot ? `/api/shot/${t.id}?${s.shot}` : '';

const row = l => {
  const [name, size, date] = l.split(' | '), dir = name.endsWith('/');
  return el('li', dir ? 'dir' : '', '', el('i'), el('span', '', dir ? name.slice(0, -1) : name), size && el('em', '', size), date && el('time', '', date));
};
const BODY = {
  folder: s => el('ul', 'tv-files', '', ...(s.lines.length ? s.lines.map(row) : [el('li', 'none', 'Папка порожня')]), s.more > 0 && el('li', 'none', `і ще ${s.more}`)),
  count: s => s.lines.length ? el('div', 'tv-text', '', ...s.lines.map(l => el('p', /:$/.test(l) ? 'cap' : '', l || ' '))) : el('div', 'tv-wait', 'Рахує…', el('i')),
  edit: s => el('div', 'tv-text code', '', ...s.lines.map(l => el('p', l[0] === '-' ? 'old' : l[0] === '+' ? 'new' : '', l))),
  command: s => el('div', 'tv-text term', '', ...s.lines.map((l, i) => el('p', i ? '' : 'cmd', l || ' '))),
  move: s => el('div', 'tv-move', '', el('code', '', s.lines[0]), el('b', '', '↓'), el('code', '', s.lines[1])),
  delete: s => el('div', 'tv-move', '', el('code', 'gone', s.lines[0]), s.lines[1] && el('small', '', s.lines[1])),
  search: s => el('div', 'tv-find', '', el('i'), el('span', '', s.title)),
  ask: s => el('div', 'tv-ask', '', el('b', '', s.title), ...s.lines.filter(Boolean).map(l => el('code', '', l))),
  off: () => el('div', 'tv-off', 'Агент зараз не працює над цим завданням'),
  think: s => el('div', 'tv-text think', '', ...s.lines.flatMap(l => String(l).split('\n')).slice(0, 10).map((l, i) => el('p', '', s.list ? `${i + 1}. ${l}` : l || ' ')), el('div', 'tv-dots', '', el('i'), el('i'), el('i'))),
};
const pics = {}; // та сама картинка не завантажується вдруге, тож екран не блимає
export function screen(t, s, place) {
  const shot = shotOf(t, s), text = () => el('div', 'tv-text', '', ...s.lines.map(l => el('p', '', l || ' ')));
  let body;
  if (shot) { const img = pics[place]?.getAttribute('src') === shot ? pics[place] : pics[place] = el('img'); if (!img.getAttribute('src')) img.src = shot; img.alt = s.kind === 'web' ? `Сторінка ${s.title}` : s.title; body = el('div', 'tv-shot', '', img); }
  else if (s.kind === 'web') body = el('div', 'tv-wait', s.lines[0] || 'Відкриває сторінку', el('i'));
  else body = (BODY[s.kind] || text)(s);
  const name = s.kind === 'ask' || s.kind === 'search' ? '' : s.title;
  return el('div', `tv is-${s.kind}${s.done || s.wait ? ' is-done' : ''}`, '',
    el('div', 'tv-bar', '', el('span', 'tv-lamps', '', el('i'), el('i'), el('i')), el('b', '', name ? `${verb(s)}: ${name}` : verb(s)), !['ask', 'off', 'think'].includes(s.kind) && el('small', '', s.wait ? 'Чекає на ваш дозвіл' : s.done ? 'Зроблено, думає далі' : 'Зараз')),
    el('div', 'tv-body', '', body, s.cut && el('small', 'tv-cut', 'Показано початок файлу')));
}
