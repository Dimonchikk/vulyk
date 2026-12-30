import { createHero, createFigure } from './scenes.js';

const $ = id => document.getElementById(id), root = document.documentElement, pitch = document.querySelector('.pitch');
const isDark = () => root.dataset.theme === 'dark';
const figures = [...document.querySelectorAll('[data-figure]')].map(c => createFigure(c, isDark));
const scene = createHero($('hero'), { isDark, edges: () => [pitch.offsetTop + pitch.offsetHeight + 10, $('hero').clientHeight - 24] });

// Програма у вікні справжня, тому вигляд і тему перемикають її власні кнопки.
const ABOUT = {
  board: 'Дошка: усі завдання за станом. Одразу видно, що чекає на вас.',
  map: 'Карта: планета координатора, а навколо по орбітах літають завдання й проєкти.',
  office: 'Офіс: ті самі агенти за столами планують, працюють і перевіряють.',
};
const app = $('app'), buttons = [...document.querySelectorAll('[data-view]')];
const inside = id => app.contentDocument?.getElementById(id);
let view = 'board';
function sync() {
  inside(`to-${view}`)?.click();
  const theme = app.contentDocument?.documentElement.dataset.theme;
  if (theme && theme !== root.dataset.theme) inside('theme')?.click();
}
for (const b of buttons) b.onclick = () => { view = b.dataset.view; for (const x of buttons) x.setAttribute('aria-pressed', x === b); $('about').textContent = ABOUT[view]; sync(); };
app.addEventListener('load', sync); sync();

$('theme').onclick = () => { root.dataset.theme = isDark() ? 'light' : 'dark'; try { localStorage.setItem('site-theme', root.dataset.theme); } catch {} scene?.repaint(); figures.forEach(f => f.repaint()); sync(); };
