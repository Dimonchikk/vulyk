// Карта: координатор — планета, що крутиться. Навколо неї по орбітах літають завдання, а кожен великий проєкт має власну орбіту.
const W = 196, H = 92, R = 80, FIRST = 201, STEP = 122, TAU = Math.PI * 2, GLYPHS = 'вулик01+*#%=ВУЛИК';
const BUSY = ['planning', 'working', 'reviewing'];
const LABEL = { later: 'Чекає', queued: 'У черзі', planning: 'Планує', working: 'Виконує', reviewing: 'Перевіряє', checked: 'Перевірено', approval: 'Чекає на вас', failed: 'Зупинено', done: 'Готово', check: 'План готовий', running: 'В роботі', accept: 'Чекає на вас' };
const tone = t => t.ask || ['approval', 'check', 'accept'].includes(t.status) ? 'you' : t.status === 'failed' ? 'bad' : ['done', 'checked'].includes(t.status) ? 'ok' : BUSY.includes(t.status) || t.status === 'running' ? 'busy' : 'idle';

export function createMap({ view, onOpen }) {
  const canvas = view.querySelector('canvas'), world = view.querySelector('.world'), core = view.querySelector('.core'), g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)'), nodes = new Map();
  // Поверхня планети: суходіл із літер, океан із крапок. Обриси материків дає сума кількох хвиль.
  const land = (x, y, z) => Math.sin(x * 2.7 + 1.3) * Math.cos(y * 3.1 - .4) + Math.sin(z * 2.9 + x * 1.7) * .8 + Math.sin(y * 5.3 + z * 4.1) * .45 + Math.cos(x * 6.1 - z * 5.2) * .3 > .18;
  const ball = Array.from({ length: 1150 }, (_, i) => { const y = 1 - (i + .5) / 575, r = Math.sqrt(1 - y * y), a = i * 2.39996, x = Math.cos(a) * r, z = Math.sin(a) * r, dry = land(x, y, z) || Math.abs(y) > .93; return { x, y, z, dry, city: dry && i % 11 === 0, c: dry ? GLYPHS[Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1 * GLYPHS.length)] : '·' }; });
  const ring = Array.from({ length: 150 }, (_, i) => ({ a: i * 2.39996, r: 112 + (i * 37 % 100) / 100 * 28, c: '·:+*01'[i % 6] }));
  const stars = Array.from({ length: 110 }, (_, i) => ({ x: i * .61803 % 1, y: i * .75488 % 1, s: .5 + i % 5 * .22, p: i * 1.7 }));
  let orbits = [], box = [-150, -125, 150, 145], cam = { x: 0, y: 0, k: 1 }, goal = null, moved = false, shape = '', visible = false, frame = 0, busy = 0, before = 0, time = 0, pace = 1, focused = -1e9;

  function node(id, cls, orbit, slot, tone, build, key, click) {
    let n = nodes.get(id);
    if (!n) {
      // Нова картка вилітає з планети на свою орбіту
      n = { el: document.createElement('button'), a: slot, far: visible && !still.matches ? 0 : 1 }; nodes.set(id, n); world.append(n.el);
      n.el.dataset.id = id; n.el.onfocus = () => { if (n.el.matches(':focus-visible')) focused = performance.now(); reveal(n); };
    }
    if (n.orbit && n.orbit !== orbit) n.a = n.at - orbit.turn;
    n.el.onclick = click; Object.assign(n, { seen: true, orbit, slot, tone });
    if (n.el.className !== cls) n.el.className = cls;
    if (n.key !== key) { n.key = key; n.el.replaceChildren(...build()); }
  }
  const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
  function taskNode(t, orbit, slot) {
    const live = t.ask ? t.ask.text : BUSY.includes(t.status) ? t.log.at(-1)?.text ?? '' : t.status === 'failed' ? t.error : '';
    const label = t.ask ? 'Просить дозволу' : LABEL[t.status], head = `№${t.num}${t.wave ? `, хвиля ${t.wave}` : ''}`;
    node(t.id, `node ${tone(t)}`, orbit, slot, t.status === 'reviewing' ? 'back' : tone(t), () => [span('head', head), span('state', label), span('name', t.title), ...(live ? [span('live', live)] : [])], [head, label, t.title, live].join('|'), () => onOpen(t.id));
  }

  function update(state) {
    const alive = l => [...l.filter(t => t.status !== 'done'), ...l.filter(t => t.status === 'done').slice(-3)];
    const alone = alive(state.tasks.filter(t => !t.epic)), list = [];
    for (let i = 0; i < alone.length; i += 8) list.push(alone.slice(i, i + 8).map(t => (o, a) => taskNode(t, o, a)));
    for (const e of alive(state.epics)) {
      const parts = state.tasks.filter(t => t.epic === e.id), ready = parts.filter(p => ['checked', 'done'].includes(p.status)).length;
      const live = ['planning', 'reviewing'].includes(e.status) ? e.log.at(-1)?.text ?? '' : e.status === 'failed' ? e.error : e.waves ? `Готово частин: ${ready} з ${e.parts.length}` : '';
      list.push([(o, a) => node(e.id, `node epic ${tone(e)}`, o, a, tone(e), () => [span('head', `Проєкт №${e.num}`), span('state', LABEL[e.status]), span('name', e.title), ...(live ? [span('live', live)] : [])], [e.num, e.status, e.title, live].join('|'), () => onOpen(e.id)),
        ...(parts.length ? parts.map(t => (o, a) => taskNode(t, o, a)) : e.parts.map((p, i) => (o, a) => node(`${e.id}-${i}`, 'node idle', o, a, 'idle', () => [span('head', `№${e.num}.${i + 1}, хвиля ${p.wave}`), span('state', 'У плані'), span('name', p.title)], p.title, () => onOpen(e.id))))]);
    }
    for (const n of nodes.values()) n.seen = false;
    // Орбіти стоять так, щоб сусідні картки не торкалися одна одної
    let ry = FIRST - STEP;
    orbits = list.map((items, i) => {
      ry = Math.max(ry + STEP, 55 / Math.sin(Math.PI / Math.max(2, items.length)));
      const o = orbits[i] || { turn: .5 + i * 1.1, rx: 0, ry: 0 }; o.high = ry; o.speed = 1 / (1 + i * .3);
      items.forEach((put, k) => put(o, k / items.length * TAU));
      return o;
    });
    for (const [id, n] of nodes) if (!n.seen) { n.el.remove(); nodes.delete(id); }
    busy = [...state.tasks, ...state.epics].filter(t => BUSY.includes(t.status)).length;
    core.lastElementChild.textContent = busy ? `Працює агентів: ${busy}` : list.length ? 'Агенти чекають' : 'Дайте перше завдання';
    layout(); if (still.matches) step(0);
  }
  // Нахил орбіт залежить від вікна: у широкому вони розтягнуті, у вузькому кругліші
  function layout() {
    const w = view.clientWidth, h = view.clientHeight; if (!w) return;
    const last = orbits.at(-1)?.high || 0;
    if (last) {
      const q = Math.min(2.6, Math.max(orbits.length > 1 ? w > 700 ? 1.7 : 1.2 : 1.08, ((last + 48) * w / h - W / 2) / last));
      for (const o of orbits) { o.wide = o.high * q; if (!o.rx || still.matches) Object.assign(o, { rx: o.wide, ry: o.high }); }
      box = [-last * q - W / 2, -last - 42, last * q + W / 2, last + 48];
    } else box = [-150, -125, 150, 145];
    if (shape !== [box, w, h].join()) { shape = [box, w, h].join(); if (!moved) fit(); }
  }

  function fit() {
    const w = view.clientWidth, h = view.clientHeight, pad = w > 700 ? 22 : 10; if (!w) return;
    const k = Math.max(.5, Math.min(1.2, (w - pad * 2) / (box[2] - box[0]), (h - pad * 2) / (box[3] - box[1])));
    goal = { k, x: w / 2, y: h / 2 - (box[1] + box[3]) / 2 * k };
    if (!visible || still.matches || !cam.x) { cam = goal; goal = null; }
  }
  function place() { // zoom, а не scale: текст карток лишається чітким
    if (Math.abs((world.k || 0) - cam.k) > .0004) world.style.zoom = world.k = cam.k;
    world.style.transform = `translate(${cam.x / world.k}px,${cam.y / world.k}px)`; if (still.matches) draw(0); }
  const mine = () => { moved = true; goal = null; };
  function zoom(f, x = view.clientWidth / 2, y = view.clientHeight / 2) { const k = Math.max(.3, Math.min(1.8, cam.k * f)); cam = { k, x: x - (x - cam.x) * k / cam.k, y: y - (y - cam.y) * k / cam.k }; mine(); place(); }
  function reveal(n) {
    if (!n.el.matches(':focus-visible')) return;
    const x = cam.x + n.x * cam.k, y = cam.y + n.y * cam.k, dx = W / 2 * cam.k + 12, dy = H / 2 * cam.k + 12;
    const nx = Math.max(dx, Math.min(view.clientWidth - dx, x)), ny = Math.max(dy, Math.min(view.clientHeight - dy, y));
    if (nx !== x || ny !== y) { cam.x += nx - x; cam.y += ny - y; mine(); place(); }
    view.scrollLeft = view.scrollTop = 0;
  }

  const fingers = new Map(); let drag = false;
  view.addEventListener('pointerdown', e => { if (e.button || e.target.closest('.zoom')) return; fingers.set(e.pointerId, [e.clientX, e.clientY]); drag = fingers.size > 1; });
  addEventListener('pointermove', e => {
    const p = fingers.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (!drag && Math.hypot(dx, dy) < 5) return;
    drag = true; view.classList.add('drag');
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (other) { const r = view.getBoundingClientRect(); return zoom(Math.hypot(e.clientX - other[0], e.clientY - other[1]) / Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1])), (e.clientX + other[0]) / 2 - r.left, (e.clientY + other[1]) / 2 - r.top); }
    cam.x += dx; cam.y += dy; mine(); place();
  });
  const lift = e => { fingers.delete(e.pointerId); view.classList.remove('drag'); };
  addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  view.addEventListener('click', e => { if (drag && !e.target.closest('.zoom')) { e.stopPropagation(); e.preventDefault(); } drag = false; }, true);
  view.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = view.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .008), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const [minus, plus, all] = view.querySelectorAll('.zoom button');
  minus.onclick = () => zoom(1 / 1.25); plus.onclick = () => zoom(1.25); all.onclick = () => { moved = false; fit(); place(); };
  new ResizeObserver(() => { layout(); place(); }).observe(view);

  const near = (a, b, f) => Math.abs(b - a) < .001 ? b : a + (b - a) * f;
  function step(dt) {
    // Під курсором усе зупиняється, а після вибору з клавіатури завмирає на кілька секунд, щоб картку було легко прочитати й натиснути
    const keys = performance.now() - focused < 4000, stop = fingers.size || world.querySelector(keys ? '.node:hover,.node:focus-visible' : '.node:hover'), soft = still.matches ? 1 : 1 - Math.exp(-dt * 4);
    pace = near(pace, stop ? 0 : busy ? 1 : .6, soft); time += dt * (busy ? 1 : .55);
    for (const o of orbits) { o.turn = (o.turn + dt * pace * o.speed * TAU / 85) % TAU; o.rx = near(o.rx, o.wide, soft); o.ry = near(o.ry, o.high, soft); }
    if (goal) { cam = { k: near(cam.k, goal.k, soft), x: near(cam.x, goal.x, soft), y: near(cam.y, goal.y, soft) }; if (cam.k === goal.k && cam.x === goal.x && cam.y === goal.y) goal = null; }
    for (const n of nodes.values()) {
      let d = (n.slot - n.a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; n.a += d * soft; n.far = near(n.far, 1, soft * .7);
      n.at = n.a + n.orbit.turn; const z = Math.sin(n.at), flat = .95 + .05 * z; n.hot = near(n.hot || 0, n.el.matches(keys ? ':hover,:focus-visible' : ':hover') ? 1 : 0, Math.min(1, soft * 3));
      const size = (flat + (1 - flat) * n.hot) * (.25 + .75 * n.far), px = v => pace < .02 ? Math.round(v * cam.k) / cam.k : v;
      n.rx = near(n.rx ?? n.orbit.rx, n.orbit.rx, soft); n.ry = near(n.ry ?? n.orbit.ry, n.orbit.ry, soft);
      n.x = Math.cos(n.at) * n.rx * n.far; n.y = z * n.ry * n.far;
      n.el.style.transform = `translate(${px(n.x - W / 2).toFixed(3)}px,${px(n.y - H / 2).toFixed(3)}px) scale(${size.toFixed(4)})`;
      n.el.style.opacity = ((.94 + .06 * z) * n.far).toFixed(3); n.el.style.zIndex = n.hot > .5 ? 200 : Math.round(100 + z * 50);
    }
    place();
  }

  function draw() {
    const d = Math.min(2, devicePixelRatio || 1), w = view.clientWidth, h = view.clientHeight; if (!w) return;
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
    const css = getComputedStyle(view), color = Object.fromEntries([['busy', '--accent'], ['back', '--accent'], ['ok', '--accent'], ['you', '--you'], ['bad', '--bad'], ['idle', '--soft']].map(([k, v]) => [k, css.getPropertyValue(v)]));
    const dark = document.documentElement.dataset.theme === 'dark';
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    // Зорі трохи відстають від карти, коли її тягнуть
    g.fillStyle = color.idle;
    for (const s of stars) { g.globalAlpha = (dark ? .5 : .32) * (.55 + .45 * Math.sin(time * .9 + s.p)); g.beginPath(); g.arc((((s.x * w + (cam.x - w / 2) * .12) % w) + w) % w, (((s.y * h + (cam.y - h / 2) * .12) % h) + h) % h, s.s, 0, TAU); g.fill(); }
    g.setTransform(d * cam.k, 0, 0, d * cam.k, d * cam.x, d * cam.y); g.lineCap = 'round';
    for (const o of orbits) for (const [from, to, alpha] of [[Math.PI, TAU, .2], [0, Math.PI, .42]]) { g.globalAlpha = alpha; g.strokeStyle = color.busy; g.lineWidth = 1.2; g.beginPath(); g.ellipse(0, 0, o.rx, o.ry, 0, from, to); g.stroke(); }
    for (const n of nodes.values()) {
      const live = n.tone === 'busy' || n.tone === 'back';
      if (!live && n.tone !== 'you' && n.tone !== 'bad') continue;
      // Слід за карткою, яка працює або чекає на вас
      g.strokeStyle = color[n.tone]; g.lineWidth = 3;
      for (let i = 0; i < 14; i++) { g.globalAlpha = .75 * (1 - i / 14) ** 1.5 * n.far; g.beginPath(); g.ellipse(0, 0, n.rx * n.far, n.ry * n.far, 0, n.at - (i + 1) * .045, n.at - i * .045); g.stroke(); }
      if (!live) continue;
      // Зв'язок із планетою: сигнал іде до виконавця, а під час перевірки повертається
      const l = Math.hypot(n.x, n.y) || 1, under = n.y > 0 && Math.abs(n.x / n.y) * 116 < 78, from = under ? Math.min(l, 142 * l / n.y) : R + 8, ax = n.x / l * from, ay = n.y / l * from; // підпис під планетою не перекреслюємо
      g.globalAlpha = .3; g.lineWidth = 1.2; g.setLineDash([2, 7]); g.beginPath(); g.moveTo(ax, ay); g.lineTo(n.x, n.y); g.stroke(); g.setLineDash([]);
      g.fillStyle = color.busy; g.globalAlpha = 1;
      for (let k = 0; k < 2; k++) { let t = (time / 1.7 + k / 2 + n.slot) % 1; if (n.tone === 'back') t = 1 - t; g.beginPath(); g.arc(ax + (n.x - ax) * t, ay + (n.y - ay) * t, 3, 0, TAU); g.fill(); }
    }
    planet(dark); g.globalAlpha = 1;
  }

  function planet(dark) {
    const half = (g, front) => { // кільце: дальня половина за планетою, ближня перед нею
      g.save(); g.rotate(-.27); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = dark ? '#f2c46a' : '#b9791a'; g.font = '700 9px Consolas,Menlo,monospace';
      for (const p of ring) { const a = p.a + time * .5 * (130 / p.r); if (Math.sin(a) > 0 !== front) continue; g.globalAlpha = front ? .95 : .4; g.fillText(p.c, Math.cos(a) * p.r, Math.sin(a) * p.r * .25); }
      g.restore();
    };
    g.globalAlpha = 1;
    let f = g.createRadialGradient(0, 0, R * .92, 0, 0, R * 1.5); f.addColorStop(0, dark ? '#6fd0c166' : '#35b5a766'); f.addColorStop(1, dark ? '#6fd0c100' : '#35b5a700'); g.fillStyle = f; g.beginPath(); g.arc(0, 0, R * 1.5, 0, TAU); g.fill();
    half(g, false); g.globalAlpha = 1;
    f = g.createRadialGradient(-R * .4, -R * .45, R * .1, 0, 0, R); for (const [at, c] of dark ? [[0, '#1f7d86'], [.55, '#11505a'], [1, '#08262d']] : [[0, '#3aa3a6'], [.55, '#1b7480'], [1, '#0d4753']]) f.addColorStop(at, c);
    g.fillStyle = f; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill();
    const a = time * TAU / 16, cos = Math.cos(a), sin = Math.sin(a), tilt = .32, ct = Math.cos(tilt), st = Math.sin(tilt); let size = 0;
    g.save(); g.beginPath(); g.arc(0, 0, R, 0, TAU); g.clip(); g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const p of ball) {
      const x = p.x * cos + p.z * sin, z0 = p.z * cos - p.x * sin, y = p.y * ct - z0 * st, z = p.y * st + z0 * ct;
      if (z < .04) continue;
      const light = Math.max(.12, -.45 * x - .5 * y + .74 * z), s = z > .7 ? 10 : z > .38 ? 9 : 7.5;
      if (s !== size) { size = s; g.font = `700 ${s}px Consolas,Menlo,monospace`; }
      g.fillStyle = p.city ? '#ffd27a' : p.dry ? '#b9f5dc' : '#8fd6e0'; g.globalAlpha = Math.min(1, p.city ? .5 + light * .6 : p.dry ? .18 + light * .95 : light * .4);
      g.fillText(p.c, x * R, y * R);
    }
    g.globalAlpha = 1; f = g.createRadialGradient(-R * .38, -R * .42, R * .55, -R * .1, -R * .12, R * 1.18); f.addColorStop(0, '#02101400'); f.addColorStop(1, dark ? '#021014c0' : '#02222a90'); g.fillStyle = f; g.fillRect(-R, -R, R * 2, R * 2);
    g.restore(); g.strokeStyle = dark ? '#8fe6d6' : '#0c6b60'; g.globalAlpha = .55; g.lineWidth = 1.3; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.stroke();
    half(g, true);
  }
  // Час першого кадру буває трохи раніший за момент показу, тому від'ємний крок відкидаємо
  const loop = now => { const dt = Math.max(0, Math.min(.1, (now - before) / 1000)); before = now; step(dt); draw(); frame = visible && !still.matches ? requestAnimationFrame(loop) : 0; };
  return { update, show(on) { visible = on; cancelAnimationFrame(frame); if (!on) return; layout(); if (!moved) { fit(); if (goal) { cam = goal; goal = null; } } for (const n of nodes.values()) { n.far = 1; n.a = n.slot; } for (const o of orbits) Object.assign(o, { rx: o.wide, ry: o.high }); step(0); draw(); before = performance.now(); if (!still.matches) frame = requestAnimationFrame(loop); } };
}
