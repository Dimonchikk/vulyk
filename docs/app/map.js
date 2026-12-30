// Карта: координатор у центрі, від нього гілками розходяться завдання й великі проєкти з хвилями.
const W = 196, H = 92, GAP = 14, COL = 78, CORE = 78, GLYPHS = 'вулик01+*#%=ВУЛИК';
const BUSY = ['planning', 'working', 'reviewing'];
const LABEL = { later: 'Чекає на хвилю', queued: 'У черзі', planning: 'Планує', working: 'Виконує', reviewing: 'Перевіряє', checked: 'Перевірено', approval: 'Чекає на вас', failed: 'Зупинено', done: 'Готово', check: 'План готовий', running: 'В роботі', accept: 'Чекає на вас' };
const tone = t => t.ask || ['approval', 'check', 'accept'].includes(t.status) ? 'you' : t.status === 'failed' ? 'bad' : ['done', 'checked'].includes(t.status) ? 'ok' : BUSY.includes(t.status) || t.status === 'running' ? 'busy' : 'idle';

export function createMap({ view, onOpen }) {
  const canvas = view.querySelector('canvas'), world = view.querySelector('.world'), core = view.querySelector('.core'), g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)'), nodes = new Map();
  const ball = Array.from({ length: 210 }, (_, i) => { const y = 1 - (i + .5) / 105, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r, GLYPHS[i * 7 % GLYPHS.length]]; });
  let links = [], box = [-CORE, -CORE, CORE, CORE], cam = { x: 0, y: 0, k: 1 }, moved = false, shape = '', visible = false, frame = 0, busy = 0;

  function node(id, cls, x, y, build, key, click) {
    let n = nodes.get(id);
    if (!n) {
      n = { el: document.createElement(click ? 'button' : 'span') }; nodes.set(id, n); world.append(n.el);
      if (click) { n.el.dataset.id = id; n.el.onclick = click; n.el.onfocus = () => reveal(n); }
    }
    n.seen = true; n.x = x; n.y = y;
    n.el.className = cls; n.el.style.left = `${x}px`; n.el.style.top = `${y}px`;
    if (n.key !== key) { n.key = key; n.el.replaceChildren(...build()); }
  }
  const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
  function taskNode(t, x, y) {
    const live = t.ask ? t.ask.text : BUSY.includes(t.status) ? t.log.at(-1)?.text ?? '' : t.status === 'failed' ? t.error : '';
    const label = t.ask ? 'Просить дозволу' : LABEL[t.status];
    node(t.id, `node ${tone(t)}`, x, y, () => [span('head', `№${t.num}`), span('state', label), span('name', t.title), ...(live ? [span('live', live)] : [])], [t.num, label, t.title, live].join('|'), () => onOpen(t.id));
  }

  function update(state) {
    const alive = l => [...l.filter(t => t.status !== 'done'), ...l.filter(t => t.status === 'done').slice(-3)];
    const roots = [...alive(state.epics).map(e => ({ e, parts: state.tasks.filter(t => t.epic === e.id) })), ...alive(state.tasks.filter(t => !t.epic)).map(t => ({ t }))];
    for (const r of roots) {
      const plan = r.e && !r.parts.length ? r.e.parts.map((p, i) => ({ id: `${r.e.id}-${i}`, num: `${r.e.num}.${i + 1}`, title: p.title, wave: p.wave, status: 'later', log: [] })) : r.parts;
      r.waves = r.e ? Array.from({ length: r.e.waves }, (_, i) => plan.filter(p => p.wave === i + 1)) : [];
      r.high = Math.max(1, ...r.waves.map(w => w.length)) * (H + GAP) - GAP;
    }
    // Одна гілка йде праворуч, кілька розкладаються порівну на два боки. На вузькому екрані все з одного боку.
    const sides = [[], []], sum = s => s.reduce((n, r) => n + r.high + 34, 0);
    for (const r of [...roots].sort((a, b) => b.high * (b.waves.length + 1) - a.high * (a.waves.length + 1))) sides[view.clientWidth > 700 && sum(sides[1]) < sum(sides[0]) ? 1 : 0].push(r);
    for (const n of nodes.values()) n.seen = false;
    links = [];
    sides.forEach((side, i) => {
      const s = i ? -1 : 1; let y = -(sum(side) - 34) / 2;
      const link = (a, ay, b, by, t, on) => links.push({ a, ay, b, by, on, tone: tone(t), back: t.status === 'reviewing' });
      for (const r of side) {
        const cy = y + r.high / 2, x = s * (CORE + 40 + W / 2); y += r.high + 34;
        const item = r.e || r.t;
        link(s * CORE * .9, cy * .12, x - s * W / 2, cy, item, true);
        if (r.t) { taskNode(r.t, x, cy); continue; }
        const e = r.e, ready = r.parts.filter(p => ['checked', 'done'].includes(p.status)).length;
        const live = ['planning', 'reviewing'].includes(e.status) ? e.log.at(-1)?.text ?? '' : e.status === 'failed' ? e.error : e.waves ? `Готово частин: ${ready} з ${e.parts.length}` : '';
        node(e.id, `node epic ${tone(e)}`, x, cy, () => [span('head', `Проєкт №${e.num}`), span('state', LABEL[e.status]), span('name', e.title), ...(live ? [span('live', live)] : [])], [e.num, e.status, e.title, live].join('|'), () => onOpen(e.id));
        let from = [{ x, cy }], prev = null;
        r.waves.forEach((wave, w) => {
          const mid = from[0].x + s * (W + COL) / 2, on = e.status !== 'check' && w < e.wave, passed = e.status === 'done' || w + 1 < e.wave;
          for (const f of from) link(f.x + s * W / 2, f.cy, mid - s * 20, cy, prev ?? { status: on ? 'done' : 'later' }, on);
          node(`${e.id}-w${w}`, `gate ${passed ? 'ok' : on ? 'busy' : 'idle'}`, mid, cy, () => [span('', `W${w + 1}`)], `W${w + 1}`);
          nodes.get(`${e.id}-w${w}`).el.title = `Хвиля ${w + 1}: ${passed ? 'прийнято' : on ? 'в роботі' : 'очікує'}`;
          const nx = mid + s * (W + COL) / 2, top = cy - (wave.length * (H + GAP) - GAP) / 2 + H / 2;
          from = wave.map((p, k) => {
            const py = top + k * (H + GAP);
            link(mid + s * 20, cy, nx - s * W / 2, py, p, on);
            if (r.parts.length) taskNode(p, nx, py);
            else node(p.id, 'node idle', nx, py, () => [span('head', `№${p.num}`), span('state', 'У плані'), span('name', p.title)], p.title, () => onOpen(e.id));
            return { x: nx, cy: py };
          });
          prev = { status: passed ? 'done' : 'later' };
        });
      }
    });
    for (const [id, n] of nodes) if (!n.seen) { n.el.remove(); nodes.delete(id); }
    const all = [...nodes.values()];
    box = [Math.min(-CORE, ...all.map(n => n.x - W / 2)), Math.min(-CORE - 6, ...all.map(n => n.y - H / 2)), Math.max(CORE, ...all.map(n => n.x + W / 2)), Math.max(CORE + 44, ...all.map(n => n.y + H / 2))];
    busy = [...state.tasks, ...state.epics].filter(t => BUSY.includes(t.status)).length;
    core.lastElementChild.textContent = busy ? `Працює агентів: ${busy}` : roots.length ? 'Агенти чекають' : 'Дайте перше завдання';
    if (shape !== box.join()) { shape = box.join(); if (!moved) fit(); }
    place(); if (still.matches) draw(0);
  }

  function fit() {
    const w = view.clientWidth, h = view.clientHeight, pad = 26; if (!w) return;
    const k = Math.min(1.1, (w - pad * 2) / (box[2] - box[0]), (h - pad * 2) / (box[3] - box[1]));
    cam.k = Math.max(.56, k);
    // Якщо все не вміщується, починаємо від координатора, решту видно після перетягування.
    cam.x = k < .56 ? pad - box[0] * cam.k : w / 2 - (box[0] + box[2]) / 2 * cam.k;
    cam.y = h / 2 - (k < .56 && (box[3] - box[1]) * cam.k > h ? 0 : (box[1] + box[3]) / 2 * cam.k);
  }
  function place() { world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.k})`; if (still.matches) draw(0); }
  function zoom(f, x = view.clientWidth / 2, y = view.clientHeight / 2) { const k = Math.max(.3, Math.min(1.8, cam.k * f)); cam = { k, x: x - (x - cam.x) * k / cam.k, y: y - (y - cam.y) * k / cam.k }; moved = true; place(); }
  function reveal(n) {
    if (!n.el.matches(':focus-visible')) return;
    const x = cam.x + n.x * cam.k, y = cam.y + n.y * cam.k, dx = W / 2 * cam.k + 12, dy = H / 2 * cam.k + 12;
    const nx = Math.max(dx, Math.min(view.clientWidth - dx, x)), ny = Math.max(dy, Math.min(view.clientHeight - dy, y));
    if (nx !== x || ny !== y) { cam.x += nx - x; cam.y += ny - y; moved = true; place(); }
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
    cam.x += dx; cam.y += dy; moved = true; place();
  });
  const lift = e => { fingers.delete(e.pointerId); view.classList.remove('drag'); };
  addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  view.addEventListener('click', e => { if (drag && !e.target.closest('.zoom')) { e.stopPropagation(); e.preventDefault(); } drag = false; }, true);
  view.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = view.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .008), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const [minus, plus, all] = view.querySelectorAll('.zoom button');
  minus.onclick = () => zoom(1 / 1.25); plus.onclick = () => zoom(1.25); all.onclick = () => { moved = false; fit(); place(); };
  new ResizeObserver(() => { if (!moved) fit(); place(); }).observe(view);

  function draw(now) {
    const d = Math.min(2, devicePixelRatio || 1), w = view.clientWidth, h = view.clientHeight; if (!w) return;
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
    const css = getComputedStyle(view), color = { busy: css.getPropertyValue('--accent'), ok: css.getPropertyValue('--accent'), you: css.getPropertyValue('--you'), bad: css.getPropertyValue('--bad'), idle: css.getPropertyValue('--soft') };
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    g.setTransform(d * cam.k, 0, 0, d * cam.k, d * cam.x, d * cam.y);
    g.lineCap = 'round';
    links.forEach((l, i) => {
      const m = (l.a + l.b) / 2;
      g.strokeStyle = color[l.tone]; g.globalAlpha = !l.on || l.tone === 'idle' ? .3 : l.tone === 'ok' ? .5 : .85; g.lineWidth = l.on && l.tone !== 'idle' ? 1.8 : 1.3;
      g.setLineDash(l.on ? [] : [3, 6]); g.beginPath(); g.moveTo(l.a, l.ay); g.bezierCurveTo(m, l.ay, m, l.by, l.b, l.by); g.stroke();
      if (l.tone !== 'busy') return;
      g.setLineDash([]); g.globalAlpha = 1; g.fillStyle = color.busy;
      for (let k = 0; k < 2; k++) {
        let t = (now / 1500 + k / 2 + i * .17) % 1; if (l.back) t = 1 - t; const u = 1 - t;
        g.beginPath(); g.arc(u ** 3 * l.a + 3 * u * u * t * m + 3 * u * t * t * m + t ** 3 * l.b, (u ** 3 + 3 * u * u * t) * l.ay + (3 * u * t * t + t ** 3) * l.by, 3, 0, 7); g.fill();
      }
    });
    // Координатор: куля з літер, яка обертається швидше, коли агенти працюють.
    g.setLineDash([]); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color.busy;
    const a = now / (busy ? 2600 : 7000), R = 60;
    for (const [x, y, z, c] of ball) {
      const px = x * Math.cos(a) - z * Math.sin(a), pz = x * Math.sin(a) + z * Math.cos(a);
      g.globalAlpha = .16 + .42 * (pz + 1); g.font = `600 ${7.5 + 2.6 * (pz + 1)}px Consolas,Menlo,monospace`; g.fillText(c, px * R, y * R);
    }
    g.globalAlpha = 1;
  }
  const loop = now => { draw(now); frame = visible && !still.matches ? requestAnimationFrame(loop) : 0; };
  return { update, show(on) { visible = on; cancelAnimationFrame(frame); if (on) { if (!moved) fit(); place(); draw(performance.now()); if (!still.matches) frame = requestAnimationFrame(loop); } } };
}
