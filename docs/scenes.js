import { createEngine, SCENE } from './ascii.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const dpr = () => Math.min(2, devicePixelRatio || 1);
const pointer = { x: 0, y: 0, on: false };
addEventListener('pointermove', e => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.on = true; }, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { pointer.on = false; });
// Викликає draw(час) лише тоді, коли елемент на екрані.
function whileVisible(node, draw) {
  let frame = 0, on = false;
  const loop = now => { draw(now); if (on && !calm) frame = requestAnimationFrame(loop); };
  new IntersectionObserver(([e]) => { on = e.isIntersecting; cancelAnimationFrame(frame); if (on) frame = requestAnimationFrame(loop); }).observe(node);
  new ResizeObserver(() => draw(performance.now())).observe(node);
}

// Головний екран: око, рій і стільники перетворюються одне на одне, а гортання веде в зіницю.
export function createHero(canvas, { isDark, progress, edges }) {
  const engine = createEngine(canvas); if (!engine) return null;
  const show = [[SCENE.eye, 8], [SCENE.bee, 7], [SCENE.comb, 6]], start = performance.now();
  let at = 0, to = null, morph = 0, since = start, last = start, gaze = [0, 0], dive = 0, blink = 3.4;
  function render(now) {
    const k = dpr(), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const t = (now - start) / 1000, dt = Math.min(.5, (now - last) / 1000), narrow = canvas.clientWidth < 700; last = now;
    const [top, bottom] = edges().map(v => v * k), room = bottom - top, b = canvas.getBoundingClientRect();
    const eyeC = [w / 2, top + room * .57], eyeS = Math.min(w / (narrow ? 2.25 : 2.75), room / 1.22);
    let aim = [Math.sin(t * .43) * .1, Math.sin(t * .31) * .04];
    if (pointer.on) aim = [((pointer.x - b.left) * k - eyeC[0]) / eyeS * .3, -((pointer.y - b.top) * k - eyeC[1]) / eyeS * .26];
    aim = [Math.max(-.42, Math.min(.42, aim[0])), Math.max(-.15, Math.min(.14, aim[1]))];
    gaze = calm ? [0, 0] : gaze.map((g, i) => g + (aim[i] - g) * .09);
    dive += (progress() - dive) * (calm ? 1 : .16);
    if (!calm) {
      if (to === null && (progress() > .02 ? at !== 0 : now - since > show[at][1] * 1000)) { to = progress() > .02 ? 0 : (at + 1) % show.length; morph = 0; }
      if (to !== null) { morph += dt / (progress() > .02 ? .5 : 1.5); if (morph >= 1) { at = to; to = null; morph = 0; since = now; } }
    }
    if (t > blink + .32) blink = t + 2.6 + Math.random() * 4;
    const open = calm || t < blink || dive > .1 ? 1 : Math.max(0, Math.abs((t - blink) / .16 - 1));
    const eye = show[at][0] === SCENE.eye, smooth = Math.min(1, Math.max(0, (dive - .42) / .3));
    const common = { w, h, cw: Math.round(Math.max(4.6, Math.min(8, canvas.clientWidth / 190)) * k), uGaze: gaze, uEdge: [top, bottom], uOpen: open, uPupil: .37 + Math.sin(t * .8) * .02 + dive * .15, uT: calm ? 1 : t % 600, uIn: calm ? 2 : Math.min(2, Math.max(0, t - .35) / 1.7), uDive: dive, uDark: isDark() ? 1 : 0, uHero: 1, uWide: narrow ? 0 : 1, bg: smooth * smooth * (3 - 2 * smooth) };
    // Око й фігури мають різний масштаб, тому він береться від тієї сцени, що зараз переважає.
    const lead = to !== null && morph > .5 ? show[to][0] : show[at][0], isEye = lead === SCENE.eye;
    engine.draw({ ...common, uC: isEye ? eyeC : [w / 2, top + room * .5], uS: isEye ? eyeS : Math.min(room / (lead === SCENE.comb ? 1.9 : 2.05), w / 2.7), uA: show[at][0], uB: to === null ? 0 : show[to][0], uMorph: to === null ? 0 : Math.max(.001, morph) });
  }
  whileVisible(canvas, render);
  return { repaint: () => render(performance.now()) };
}

// Менші фігури ділять один спільний WebGL-контекст і копіюються у свої полотна.
let shared, sheet;
function copy(canvas, options) {
  shared ??= createEngine(sheet = document.createElement('canvas')); if (!shared) return;
  const { w, h } = options;
  if (sheet.width < w || sheet.height < h) { sheet.width = Math.max(sheet.width, w); sheet.height = Math.max(sheet.height, h); }
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  shared.draw(options);
  const x = canvas.getContext('2d'); x.clearRect(0, 0, w, h); x.drawImage(sheet, 0, sheet.height - h, w, h, 0, 0, w, h);
}
export function createFigure(canvas, isDark) {
  let gaze = [0, 0];
  const draw = now => {
    const k = dpr(), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k); if (!w || !h) return;
    const b = canvas.getBoundingClientRect();
    const aim = pointer.on ? [(pointer.x - b.left - b.width / 2) / innerWidth * 1.4, -(pointer.y - b.top - b.height / 2) / innerHeight * .8] : [0, 0];
    gaze = calm ? [0, 0] : gaze.map((g, i) => g + (Math.max(-.7, Math.min(.7, aim[i])) - g) * .08);
    copy(canvas, { w, h, cw: Math.round(Math.max(3.6, Math.min(6.4, canvas.clientWidth / 60)) * k), uA: SCENE[canvas.dataset.figure], uGaze: gaze, uT: calm ? 2.4 : now / 1000 % 600, uDark: isDark() ? 1 : 0, uS: Math.min(h / (canvas.dataset.figure === 'rocket' ? 2.5 : 2), w / (canvas.dataset.figure === 'globe' ? 2.4 : 2.1)) });
  };
  whileVisible(canvas, draw);
  return { repaint: () => draw(performance.now()) };
}
// Живий офіс, перемальований символами.
export function createOfficeGlyphs(canvas, source) {
  const small = document.createElement('canvas'), x = small.getContext('2d');
  let on = true;
  const draw = now => {
    const k = dpr(), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k); if (!on || !w || !h) return;
    const cw = Math.round(Math.max(3.4, Math.min(5, canvas.clientWidth / 240)) * k);
    small.width = Math.ceil(w / cw); small.height = Math.ceil(h / Math.round(cw * 1.6));
    x.drawImage(source, 0, 0, small.width, small.height);
    copy(canvas, { w, h, cw, uA: SCENE.image, image: small, tint: 1, uT: calm ? 1 : now / 1000 % 600 });
  };
  whileVisible(canvas, draw);
  return { show(v) { on = v; canvas.hidden = !v; if (v) draw(performance.now()); } };
}
