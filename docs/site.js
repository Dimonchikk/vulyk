import { createHero, createFigure, createOfficeGlyphs } from './scenes.js';
import { createOffice } from './office.js';

const $ = id => document.getElementById(id), root = document.documentElement;
const hero = document.querySelector('.hero'), pitch = document.querySelector('.pitch'), bar = document.querySelector('header');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const progress = () => calm ? 0 : Math.max(0, Math.min(1, scrollY / (hero.offsetHeight - innerHeight)));
const isDark = () => root.dataset.theme === 'dark';
const figures = [...document.querySelectorAll('[data-figure]')].map(c => createFigure(c, isDark));
const scene = createHero($('hero'), { isDark, progress, edges: () => [bar.offsetHeight * .9, pitch.offsetTop + 24] });

function onScroll() {
  const p = progress(), k = Math.max(0, 1 - p * 4), after = $('access').getBoundingClientRect().top < 90;
  pitch.style.opacity = k; pitch.style.visibility = k ? '' : 'hidden';
  bar.classList.toggle('over', !after && (p > .6 || $('office').getBoundingClientRect().top < 90));
  bar.classList.toggle('solid', after);
}
addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll); onScroll();

// Показова робота офісу: ті самі кімнати й агенти, що в програмі, але кроки записано наперед.
const tasks = [];
let num = 0;
const office = createOffice({ canvas: $('canvas'), labels: $('labels'), folders: $('folders-map'), onOpen: () => $('now').scrollIntoView({ block: 'center' }) });
const SCRIPT = [
  ['queued', 'Завдання в черзі', 2],
  ['planning', 'Складає план', 7],
  ['working', 'Шукає приклади', 6],
  ['ask', 'Виконавець хоче відкрити сайт. Дозволити?', 'Дозволити'],
  ['working', 'Записує файл', 5],
  ['reviewing', 'Перевіряє файл', 8],
  ['working', 'Виправляє зауваження', 8],
  ['reviewing', 'Перевіряє ще раз', 8],
  ['approval', 'Робота готова. Приймаєте?', 'Прийняти'],
  ['done', 'Роботу прийнято', 0],
];
const WHO = { queued: '', planning: 'Планувальник', working: 'Виконавець', reviewing: 'Контролер' };
let shown = '';
function paint() {
  office.update(tasks, 2);
  const t = tasks.find(t => t.button) || tasks.findLast(t => t.status !== 'done') || tasks.at(-1);
  for (const li of $('steps').children) li.classList.toggle('on', t?.status === li.dataset.at);
  const key = t ? `${t.id}${t.step}` : '';
  if (!t || key === shown) return;
  shown = key;
  const title = document.createElement('b'), text = document.createElement('span');
  title.textContent = `№${t.num}. ${t.title}`; text.textContent = t.button || !WHO[t.status] ? t.text : `${WHO[t.status]}: ${t.text.toLowerCase()}`;
  $('now').replaceChildren(title, text);
  if (t.button) { const b = document.createElement('button'); b.className = 'primary'; b.textContent = t.button; b.onclick = () => next(t); $('now').append(b); }
}
function next(t) {
  const [status, text, after] = SCRIPT[++t.step];
  t.status = status === 'ask' ? 'working' : status; t.ask = status === 'ask' ? {} : null; t.text = text;
  t.button = typeof after === 'string' ? after : ''; t.log = [{ text }];
  paint();
  if (after > 0) setTimeout(next, after * 1000, t);
}
function give(title) {
  if (tasks.filter(t => t.status !== 'done').length >= 4) { $('now').textContent = 'Агенти вже мають чотири завдання. Спершу прийміть готове.'; shown = ''; return; }
  const t = { id: ++num, num, title, step: -1, status: 'queued', log: [] };
  tasks.push(t); next(t);
}
$('give').onsubmit = e => { e.preventDefault(); const v = $('brief').value.trim(); if (v) { give(v); $('brief').value = ''; $('brief').placeholder = 'Наступне завдання'; } else $('brief').focus(); };
new IntersectionObserver(([e]) => { office.show(e.isIntersecting); if (e.isIntersecting && !num) give('Перевір тексти на сайті'); }, { threshold: .15 }).observe($('stage'));

$('theme').onclick = () => { const d = root.dataset; d.theme = d.theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('theme', d.theme); } catch {} scene?.repaint(); figures.forEach(f => f.repaint()); office.repaint(); };

const glyphs = createOfficeGlyphs($('glyphs'), $('canvas'));
const look = on => { glyphs.show(on); $('as-glyphs').setAttribute('aria-pressed', on); $('as-pixels').setAttribute('aria-pressed', !on); };
$('as-glyphs').onclick = () => look(true); $('as-pixels').onclick = () => look(false);

// Заголовки складаються з випадкових символів, коли з'являються на екрані.
if (!calm) {
  const noise = '#$%&*+=?0123456789WвуликБДЖ';
  const seen = new IntersectionObserver(list => list.forEach(({ target: n, isIntersecting }) => {
    if (!isIntersecting) return;
    seen.unobserve(n);
    // Справжні літери одразу стоять на своїх місцях, лише прозорі, а випадкові малюються поверх. Тому рядки не переламуються.
    const words = n.textContent, start = performance.now();
    const letters = [...words].map(c => { if (/\s/.test(c)) return c; const s = document.createElement('span'); s.className = 'raw'; s.textContent = c; return s; });
    n.setAttribute('aria-label', words); n.replaceChildren(...letters);
    const draw = () => {
      const done = (performance.now() - start) / 34;
      letters.forEach((s, i) => { if (s.className !== 'raw') return; if (i < done - 7) { s.className = ''; delete s.dataset.c; } else if (i < done) s.dataset.c = noise[Math.random() * noise.length | 0]; });
      if (done - 7 < letters.length) setTimeout(draw, 40); else { n.textContent = words; n.removeAttribute('aria-label'); }
    };
    draw();
  }), { threshold: .4 });
  document.querySelectorAll('h2,h3').forEach(n => seen.observe(n));
}
