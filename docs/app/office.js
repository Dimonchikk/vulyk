import { seen, shotOf, verb } from './screen.js';

// Піксельний офіс: план із шести кімнат уздовж коридору. Агенти сидять за столами й носять теки-завдання.
const W = 480, H = 302, RW = 152, RH = 128, WALL = 24, HALL = 151, SPEED = 58;
const room = (id, name, col, row, floor, role) => {
  const x = 6 + col * 158, y = row ? 168 : 6;
  return { id, name, x, y, row, floor, role, cx: x + RW / 2, fy: y + WALL, door: row ? y + WALL + 4 : y + RH - 6 };
};
const ROOMS = [
  room('queue', 'Черга', 0, 0, ['#9fb4c4', '#93a9ba', 'tile']),
  room('plan', 'Планування', 1, 0, ['#86b3a3', '#7ca999', 'carpet'], { shirt: '#177e89', shade: '#0f5f68' }),
  room('work', 'Майстерня', 2, 0, ['#c79a68', '#b88a59', 'wood'], { shirt: '#e2713a', shade: '#b9531f' }),
  room('done', 'Готово', 0, 1, ['#d3c08f', '#c7b381', 'wood']),
  room('you', 'Ваш кабінет', 1, 1, ['#b9775c', '#ab6a50', 'wood']),
  room('review', 'Перевірка', 2, 1, ['#a7a3c9', '#9a96be', 'tile'], { shirt: '#6a55b8', shade: '#4d3b93' }),
];
const BY = Object.fromEntries(ROOMS.map(r => [r.id, r]));
const AT = { later: 'queue', checked: 'review', queued: 'queue', planning: 'plan', working: 'work', reviewing: 'review', approval: 'you', failed: 'you', done: 'done' };

const FRONT = ['...KKKKKK...', '..KHHHHHHK..', '.KHHHHHHHHK.', '.KHHSSSSHHK.', '.KHSSSSSSHK.', '.KSSESSESSK.', '.KSSESSESSK.', '..KSSSSSSK..', '..KKTTTTKK..', '.KTTTTTTTTK.', '.KTTTTTTTTK.', '.KSTTTTTTSK.', '..KttttttK..', '..KPPPPPPK..'];
const BACK = ['...KKKKKK...', '..KHHHHHHK..', '.KHHHHHHHHK.', '.KHHHHHHHHK.', '.KHHHHHHHHK.', '.KHHHHHHHHK.', '.KSHHHHHHSK.', '..KHHHHHHK..', '..KKTTTTKK..', '.KTTTTTTTTK.', '.KTTTTTTTTK.', '.KSTTTTTTSK.', '..KttttttK..', '..KPPPPPPK..'];
const SIDE = ['...KKKKKK...', '..KHHHHHHK..', '.KHHHHHHHHK.', '.KHHHHSSSSK.', '.KHHHSSSSSK.', '.KHHHSSSESK.', '.KHHSSSSESK.', '..KHSSSSSK..', '...KTTTTK...', '..KTTTTTTK..', '..KTTtTTTK..', '..KTTtSTTK..', '..KttttttK..', '...KPPPPK...'];
const LEGS = {
  front: [['..KPPKKPPK..', '..KBBKKBBK..', '...KK..KK...'], ['..KPPKKBBK..', '..KBBK.KK...', '...KK.......'], ['..KBBKKPPK..', '...KK.KBBK..', '.......KK...']],
  side: [['...KPPPPK...', '...KBBBBK...', '....KKKK....'], ['..KPPKKPPK..', '..KBBKKBBK..', '...KK..KK...'], ['...KPPPPK...', '...KBBBBK...', '....KKKK....']],
};
const LOOKS = [['#4a2f22', '#f0c3a0'], ['#1f1d24', '#a56b46'], ['#c9803a', '#f5d0b0'], ['#6e6a72', '#dba47c'], ['#8a2f2a', '#f3c9a8'], ['#2c2a45', '#7d4c33'], ['#e0b65c', '#efc09a'], ['#35261d', '#c58a5f'], ['#5b3a5e', '#f1c7aa'], ['#23323a', '#b87c55'], ['#a9562b', '#eec3a2'], ['#141319', '#925a3b']];

export function createOffice({ canvas, labels, folders, onOpen, onScreen }) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const sprites = new Map(), scenes = {}, recs = new Map(), names = {}, says = new Map();
  let agents = [], visible = false, frame = 0, last = 0, time = 0;
  const night = () => document.documentElement.dataset.theme === 'dark';
  const box = (c, x, y, w, h, fill) => { c.fillStyle = fill; c.fillRect(Math.round(x), Math.round(y), w, h); };
  const place = (n, x, y) => { n.style.left = `${x / W * 100}%`; n.style.top = `${y / H * 100}%`; };

  for (const r of ROOMS) {
    const n = names[r.id] = document.createElement('span');
    n.className = 'room'; n.textContent = r.name; labels.append(n);
    place(n, r.row ? r.cx : r.x + 36, r.row ? r.y + RH - 5 : r.y + RH + 1);
  }

  // Місця для тек, столи й шляхи
  const desk = (r, i) => ({ x: r.x + (i % 2 ? 94 : 8), y: r.fy + (i > 1 ? 51 : 0) });
  const seat = (r, i) => { const d = desk(r, i); return { x: d.x + 25, y: d.y + 32 }; };
  const spot = (id, i) => {
    const r = BY[id];
    if (r.role) { const d = desk(r, i); return { x: d.x + (i % 2 ? 43 : 7), y: d.y + 4 }; }
    if (id === 'you') return { x: r.x + 47 + (i % 4) * 19, y: r.fy + 50 + (i >> 2) * 14 };
    return { x: r.x + [23, 55, 93, 125][i % 4], y: r.fy + (i > 3 ? 76 : 42) };
  };
  const stand = (id, i) => {
    const r = BY[id];
    if (r.role) return { x: r.cx + (i % 2 ? 11 : -11), y: desk(r, i).y + 30 };
    return id === 'you' ? { x: r.cx, y: r.fy + 88 } : { x: spot(id, i).x + 5, y: r.fy + (i > 3 ? 98 : 64) };
  };
  const route = (from, a, to, b) => {
    const p = [{ x: from.cx, y: a.y }];
    if (from !== to) p.push({ x: from.cx, y: from.door }, { x: from.cx, y: HALL }, { x: to.cx, y: HALL }, { x: to.cx, y: to.door });
    p.push({ x: to.cx, y: b.y }, { ...b });
    return p;
  };
  function go(a, id, to, then) {
    if (still.matches) { a.x = to.x; a.y = to.y; a.room = id; a.path = []; return then?.(); }
    a.path = route(BY[a.room], a, BY[id], to); a.room = id; a.then = then;
  }
  const home = a => go(a, a.role, seat(BY[a.role], a.i), () => { a.dir = 'up'; a.home = true; });

  function freeSlot(id, me) {
    const used = new Set([...recs.values()].filter(r => r !== me).flatMap(r => [r.at === id ? r.slot : -1, r.to === id ? r.toSlot : -1]));
    for (let i = 0; i < (BY[id].role ? 4 : 8); i++) if (!used.has(i)) return i;
    return -1;
  }
  function deliver(rec) {
    const want = rec.want, slot = freeSlot(want, rec);
    if (slot < 0 || rec.slot < 0) { rec.at = want; rec.slot = slot; return; }
    const role = BY[rec.at].role ? rec.at : BY[want].role ? want : 'review';
    const team = agents.filter(a => a.role === role);
    const a = (team[rec.slot]?.job ? null : team[rec.slot]) || team.find(x => !x.job);
    if (!a) return;
    a.job = rec; a.home = false; rec.carrier = a; rec.to = want; rec.toSlot = slot;
    go(a, rec.at, stand(rec.at, rec.slot), () => {
      rec.held = true;
      go(a, want, stand(want, slot), () => {
        Object.assign(rec, { at: want, slot, to: null, toSlot: -1, held: false, carrier: null });
        a.job = null; home(a);
      });
    });
  }
  function snap() {
    for (const r of recs.values()) Object.assign(r, { at: null, to: null, toSlot: -1, held: false, carrier: null });
    for (const r of recs.values()) { r.slot = freeSlot(r.want, r); r.at = r.want; }
    for (const a of agents) { const s = seat(BY[a.role], a.i); Object.assign(a, { x: s.x, y: s.y, room: a.role, path: [], job: null, home: true, dir: 'up' }); }
  }

  const drop = r => { r.node.remove(); r.mon.remove(); };
  function update(list, parallel, screens = {}) {
    parallel = Math.min(4, parallel); // у кімнаті чотири столи
    const ids = new Set(list.map(t => t.id));
    for (const [id, r] of recs) if (!ids.has(id)) { drop(r); recs.delete(id); if (r.carrier) { r.carrier.job = null; home(r.carrier); } }
    const recent = new Set(list.filter(t => t.status === 'done').slice(-8).map(t => t.id));
    for (const t of list) {
      let r = recs.get(t.id);
      const want = AT[t.status];
      if (t.status === 'done' && !recent.has(t.id)) { if (r) { drop(r); recs.delete(t.id); if (r.carrier) { r.carrier.job = null; home(r.carrier); } } continue; }
      if (!r) {
        const node = document.createElement('button');
        node.onclick = () => onOpen(t.id); folders.append(node);
        const mon = document.createElement('button'); mon.className = 'mon'; mon.hidden = true; mon.onclick = () => onScreen(t.id); folders.append(mon);
        r = { node, mon, at: null, to: null, toSlot: -1 }; recs.set(t.id, r);
        r.slot = freeSlot(want, r); r.at = want;
      }
      r.want = want; r.task = t; r.view = seen(t, screens[t.id]);
      const src = shotOf(t, r.view);
      if (src !== r.src) { r.src = src; if (!src) r.shot = null; else { const img = new Image(); img.onload = () => { if (r.src === src) r.shot = img; }; img.src = src; } }
      const what = `Екран агента: ${verb(r.view).toLowerCase()}${r.view.title ? ` ${r.view.title}` : ''}`;
      if (r.mon.title !== what) { r.mon.title = what; r.mon.setAttribute('aria-label', `Завдання ${t.num}. ${what}`); }
      r.node.textContent = t.num; r.node.title = t.title;
      r.node.setAttribute('aria-label', `Завдання ${t.num}: ${t.title}. ${BY[want].name}`);
      r.node.className = t.status === 'failed' ? 'bad' : t.status === 'approval' || t.ask ? 'you' : t.status === 'done' ? 'ok' : '';
    }
    for (const r of ROOMS) { const n = list.filter(t => AT[t.status] === r.id).length; names[r.id].textContent = n ? `${r.name}: ${n}` : r.name; }
    let k = 0;
    agents = ROOMS.filter(r => r.role).flatMap((r, ri) => Array.from({ length: parallel }, (_, i) => {
      const old = agents.find(a => a.role === r.id && a.i === i); k++;
      const s = seat(r, i);
      return old || { role: r.id, i, look: (ri * 4 + i) % 12, x: s.x, y: s.y, room: r.id, path: [], dir: 'up', home: true, job: null, seed: k * 1.7 };
    }));
    for (const r of recs.values()) if (r.carrier && !agents.includes(r.carrier)) Object.assign(r, { at: r.want, slot: freeSlot(r.want, r), to: null, toSlot: -1, held: false, carrier: null });
    if (!visible || still.matches) snap();
    if (visible && still.matches) draw();
  }

  // Малювання
  function sprite(a, face, step) {
    const role = BY[a.role].role, key = `${a.role}${a.look}${face}${step}`;
    let c = sprites.get(key); if (c) return c;
    c = document.createElement('canvas'); c.width = 12; c.height = 17;
    const x = c.getContext('2d'), [hair, skin] = LOOKS[a.look], flip = face === 'left';
    const body = face === 'down' ? FRONT : face === 'up' ? BACK : SIDE;
    const legs = LEGS[face === 'down' || face === 'up' ? 'front' : 'side'][step];
    const col = { K: '#1d1a26', H: hair, S: skin, E: '#1d1a26', T: role.shirt, t: role.shade, P: '#39435a', B: '#201c26' };
    [...body, ...legs].forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') box(x, flip ? 11 - i : i, j, 1, 1, col[ch]); }));
    if (a.look % 3 === 1 && face !== 'down') box(x, flip ? 8 : 2, 7, 2, 3, hair);
    if (a.look % 4 === 2) { box(x, 3, 1, 6, 1, role.shade); box(x, 2, 2, 8, 1, role.shirt); }
    sprites.set(key, c); return c;
  }
  function plant(c, x, y, big) {
    box(c, x + 1, y - 7, 9, 7, '#8d4f35'); box(c, x + 1, y - 7, 9, 2, '#b26a49');
    for (const [dx, dy, w, h, f] of [[3, -17, 4, 10, '#2f7a4c'], [0, -14, 4, 5, '#3f9660'], [7, -15, 4, 5, '#3f9660'], [2, -20, 3, 5, '#56b277'], [6, -20, 3, 6, '#2f7a4c'], ...(big ? [[-2, -20, 4, 5, '#2f7a4c'], [9, -22, 4, 6, '#56b277'], [4, -25, 4, 6, '#3f9660']] : [])]) box(c, x + dx, y + dy, w, h, f);
  }
  function wood(c, x, y, w, d, front, top = '#a8703f') { box(c, x - 1, y - 1, w + 2, d + front + 2, '#2b2024'); box(c, x, y, w, d, top); box(c, x, y, w, 1, '#c98f58'); box(c, x, y + d, w, front, '#744826'); }
  function shelf(c, x, y, w, seed) {
    box(c, x - 1, y - 1, w + 2, 24, '#2b2024'); box(c, x, y, w, 22, '#744826');
    for (let k = 0; k < 2; k++) { box(c, x + 2, y + 2 + k * 10, w - 4, 8, '#3b2720'); let i = x + 3, n = seed; while (i < x + w - 5) { n = (n * 7 + 5) % 31; const bw = 2 + n % 2, bh = 5 + n % 3; box(c, i, y + 10 + k * 10 - bh, bw, bh, ['#c4524a', '#3d8c84', '#e0b04a', '#6a6fb5', '#d9d3c3'][n % 5]); i += bw + (n % 6 === 0 ? 2 : 0); } }
  }
  function floor(c, x, y, w, h, [a, b, kind]) {
    box(c, x, y, w, h, a);
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    if (kind === 'tile') for (let j = 0; j < h; j += 10) for (let i = (j / 10) % 2 * 10; i < w; i += 20) box(c, x + i, y + j, 10, 10, b);
    if (kind === 'wood') for (let j = 0; j < h; j += 7) { box(c, x, y + j, w, 1, b); for (let i = (j * 5) % 37; i < w; i += 37) box(c, x + i, y + j, 1, 7, b); }
    if (kind === 'carpet') for (let j = 0; j < h; j += 4) for (let i = (j / 4) % 2 * 4; i < w; i += 8) box(c, x + i, y + j, 2, 1, b);
    c.restore();
  }
  function windowAt(c, x, y, dark) {
    box(c, x - 2, y - 2, 34, 18, '#f2efe6'); box(c, x, y, 30, 14, dark ? '#1c2748' : '#8fd0ee');
    if (dark) { for (const [i, j] of [[4, 3], [12, 6], [22, 2], [26, 8]]) box(c, x + i, y + j, 1, 1, '#fff'); box(c, x + 17, y + 3, 4, 4, '#f5eec4'); }
    else { box(c, x + 4, y + 5, 9, 3, '#fff'); box(c, x + 6, y + 4, 5, 1, '#fff'); box(c, x + 19, y + 8, 7, 2, '#fff'); }
    box(c, x + 14, y, 2, 14, '#f2efe6'); box(c, x - 2, y + 15, 34, 2, '#c9c2b0');
  }
  function scene(dark) {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    box(x, 0, 0, W, H, '#26303b');
    floor(x, 6, 138, W - 12, 28, ['#b8b4a8', '#aeaa9d', 'tile']); box(x, 14, 148, W - 28, 8, '#7a4a52'); box(x, 14, 149, W - 28, 1, '#96616a'); box(x, 14, 154, W - 28, 1, '#96616a');
    for (const r of ROOMS) {
      floor(x, r.x, r.fy, RW, RH - WALL - (r.row ? 0 : 4), r.floor);
      box(x, r.x, r.y, RW, WALL, '#e9e2d2'); box(x, r.x, r.y, RW, 2, '#fff8e8'); box(x, r.x, r.y + WALL - 4, RW, 4, '#a39a86'); box(x, r.x, r.fy, RW, 2, '#00000026');
      if (r.row) { box(x, r.cx - 12, r.y - 4, 24, WALL + 6, '#5b4033'); floor(x, r.cx - 10, r.y - 4, 20, WALL + 8, r.floor); }
      else { box(x, r.cx - 12, r.y + RH - 5, 24, 9, '#5b4033'); floor(x, r.cx - 10, r.y + RH - 6, 20, 11, r.floor); }
    }
    const q = BY.queue, p = BY.plan, w = BY.work, y = BY.you, d = BY.done;
    windowAt(x, q.x + 16, q.y + 5, dark); windowAt(x, q.x + 104, q.y + 5, dark);
    box(x, q.cx - 6, q.y + 9, 12, 11, '#2b2024'); box(x, q.cx - 5, q.y + 10, 10, 9, '#fff'); box(x, q.cx, q.y + 11, 1, 4, '#2b2024'); box(x, q.cx, q.y + 14, 3, 1, '#c4524a');
    box(x, p.cx - 15, p.y + 12, 30, 12, '#6b7480'); box(x, p.cx - 14, p.y + 13, 28, 9, '#fff');
    for (const [i, j, k] of [[-12, 14, '#e0b04a'], [-6, 14, '#e2713a'], [0, 14, '#177e89'], [-12, 18, '#177e89'], [-6, 18, '#e0b04a']]) box(x, p.cx + i, p.y + j, 4, 3, k); box(x, p.cx + 6, p.y + 15, 7, 1, '#586762'); box(x, p.cx + 6, p.y + 18, 5, 1, '#586762');
    box(x, w.cx - 15, w.y + 12, 30, 12, '#8d6a42'); for (const [i, h, k] of [[-12, 7, '#c4524a'], [-7, 8, '#d9d3c3'], [-2, 6, '#3d8c84'], [4, 8, '#e0b04a'], [9, 7, '#d9d3c3']]) { box(x, w.cx + i, w.y + 14, 2, h, '#4b3a2a'); box(x, w.cx + i - 1, w.y + 14, 4, 3, k); }
    box(x, y.x + 30, y.fy + 26, 92, 68, '#7d2f3c'); box(x, y.x + 33, y.fy + 29, 86, 62, '#a64a55'); box(x, y.x + 36, y.fy + 32, 80, 56, '#96404b');
    return c;
  }
  // Меблі, які можуть затуляти агентів: сортуються за нижнім краєм
  function furniture() {
    const out = [], add = (y, draw) => out.push({ y, draw });
    const { queue: q, plan: p, work: w, you: u, done: d, review: v } = BY;
    for (const r of [q, d]) for (const k of [0, 1]) add(r.fy + (k ? 88 : 54), () => wood(g, r.x + 12, r.fy + (k ? 68 : 34), 60, 14, 5));
    for (const r of [q, d]) for (const k of [0, 1]) add(r.fy + (k ? 88 : 54), () => wood(g, r.x + 80, r.fy + (k ? 68 : 34), 60, 14, 5));
    const trays = (r, k) => { for (const [i, c] of [[8, '#f3f0e6'], [38, '#d9d3c3'], [76, '#f3f0e6'], [106, '#d9d3c3']]) { box(g, r.x + i + 22, r.fy + (k ? 71 : 37), 11, 8, '#5b3a26'); box(g, r.x + i + 23, r.fy + (k ? 70 : 36), 9, 7, c); box(g, r.x + i + 24, r.fy + (k ? 72 : 38), 6, 1, '#8b98a0'); box(g, r.x + i + 24, r.fy + (k ? 74 : 40), 4, 1, '#8b98a0'); } };
    for (const r of [q, d]) for (const k of [0, 1]) add(r.fy + (k ? 88.1 : 54.1), () => trays(r, k));
    add(q.fy + 19, () => { box(g, q.x + 50, q.fy - 1, 52, 19, '#2b2024'); box(g, q.x + 51, q.fy, 50, 8, '#d98c3f'); box(g, q.x + 51, q.fy + 8, 50, 9, '#c27530'); box(g, q.x + 51, q.fy + 4, 5, 13, '#a9622a'); box(g, q.x + 96, q.fy + 4, 5, 13, '#a9622a'); box(g, q.x + 75, q.fy + 8, 1, 8, '#a9622a'); });
    add(q.fy + 17, () => { box(g, q.x + 5, q.fy - 6, 11, 22, '#2b2024'); box(g, q.x + 6, q.fy - 5, 9, 9, '#7cc4e4'); box(g, q.x + 6, q.fy + 4, 9, 11, '#e8ecec'); });
    add(q.fy + 18, () => plant(g, q.x + 136, q.fy + 18));
    add(d.fy + 6, () => { shelf(g, d.x + 6, d.y + 6, 52, 3); shelf(g, d.x + 94, d.y + 6, 52, 11); });
    add(u.fy + 6, () => { shelf(g, u.x + 6, u.y + 6, 40, 7); });
    add(u.fy + 16, () => plant(g, u.x + 134, u.fy + 16, true));
    add(u.fy + 14, () => { box(g, u.x + 98, u.fy - 5, 28, 17, '#2b2024'); box(g, u.x + 99, u.fy - 4, 26, 6, '#4f8a80'); box(g, u.x + 99, u.fy + 2, 26, 9, '#3d736a'); box(g, u.x + 111, u.fy + 2, 1, 7, '#2f5c55'); });
    add(u.fy + 74, () => { box(g, u.cx - 8, u.fy + 24, 16, 14, '#2b2024'); box(g, u.cx - 7, u.fy + 25, 14, 12, '#3a4a5c'); wood(g, u.x + 34, u.fy + 38, 84, 28, 8, '#8d5530'); box(g, u.x + 109, u.fy + 32, 6, 4, '#e0b04a'); box(g, u.x + 111, u.fy + 36, 2, 7, '#2b2024'); });
    for (const [r, big] of [[p, 1], [w, 0], [v, 1]]) { add(r.fy + 98, () => plant(g, r.x + 3, r.fy + 98, big)); add(r.fy + 97, () => plant(g, r.x + 138, r.fy + 97, !big)); }
    for (const r of ROOMS.filter(r => r.role)) for (let i = 0; i < 4; i++) {
      const t = desk(r, i), m = t.x + 12;
      add(t.y + 16, () => {
        wood(g, t.x, t.y - 2, 50, 12, 6);
        const on = working(r.id, i);
        box(g, m, t.y - 16, 26, 16, '#1d1a26'); box(g, m + 10, t.y, 6, 2, '#1d1a26');
        if (on) monitor(m + 1, t.y - 15, on, i); else { box(g, m + 1, t.y - 15, 24, 13, '#39424d'); box(g, m + 3, t.y - 13, 6, 1, '#5b6673'); }
        box(g, m + 2, t.y + 5, 13, 3, '#dfe3e3'); box(g, t.x + (i % 2 ? 4 : 42), t.y + 2, 4, 4, '#f3f0e6');
      });
      add(t.y + 32.500, () => { box(g, t.x + 19, t.y + 27, 12, 6, '#1d1a26'); box(g, t.x + 20, t.y + 28, 10, 3, '#5a6880'); box(g, t.x + 24, t.y + 33, 2, 2, '#1d1a26'); box(g, t.x + 21, t.y + 35, 8, 1, '#1d1a26'); });
    }
    return out;
  }
  // Маленький екран 24×13: малює те, що агент робить насправді
  const LINES = [17, 12, 19, 8, 15, 18, 10, 14];
  function monitor(x, y, rec, i) {
    const s = rec.view, k = Math.floor(time * 4) + i * 3, run = !s.done, fill = c => box(g, x, y, 24, 13, c), bar = c => box(g, x, y, 24, 2, c);
    if (rec.shot) {
      g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      const h = Math.min(rec.shot.height, rec.shot.width * 13 / 24); g.drawImage(rec.shot, 0, 0, rec.shot.width, h, x, y, 24, 13); g.restore();
    } else if (s.kind === 'folder' || s.kind === 'count') {
      fill('#f6f1e2'); bar('#e0a83c');
      if (s.kind === 'count') for (let n = 0; n < 6; n++) { const h = 2 + (n * 5 + (run ? k : 0)) % 7; box(g, x + 2 + n * 4 - (n > 3 ? 1 : 0), y + 12 - h, 2, h, n % 2 ? '#177e89' : '#e2713a'); }
      else for (let n = 0; n < 4; n++) { const l = (n + (run ? k >> 1 : 0)) % 8; box(g, x + 2, y + 3 + n * 2.5, 3, 2, l % 3 ? '#8fb7c9' : '#e0a83c'); box(g, x + 7, y + 4 + n * 2.5, LINES[l] * .8, 1, '#7d7a70'); }
    } else if (s.kind === 'read') {
      fill('#fbfbf6'); for (let n = 0; n < 5; n++) { if (run && k % 5 === n) box(g, x + 1, y + 1 + n * 2.4, 22, 2, '#ffe38a'); box(g, x + 2, y + 2 + n * 2.4, LINES[n], 1, '#6c7880'); }
    } else if (s.kind === 'write') {
      fill('#fbfbf6'); const n = run ? k % 16 : 15; for (let j = 0; j < 5; j++) { const w = Math.min(LINES[j], Math.max(0, (n - j * 3) * 7)); if (w) box(g, x + 2, y + 2 + j * 2.4, w, 1, j ? '#6c7880' : '#0c6b60'); }
      if (k % 2) box(g, x + 20, y + 10, 1, 2, '#0c6b60');
    } else if (s.kind === 'edit') {
      fill('#1b2430'); for (let n = 0; n < 5; n++) box(g, x + 2, y + 2 + n * 2.2, LINES[n + 1], 1, n < 2 ? '#e8667a' : '#6fd08c');
    } else if (s.kind === 'command') {
      fill('#0b0f0d'); box(g, x + 2, y + 2, 2, 1, '#ffd27a'); box(g, x + 5, y + 2, 11, 1, '#fff'); for (let n = 0; n < Math.min(4, s.lines.length - 1 || k % 4); n++) box(g, x + 2, y + 4 + n * 2, LINES[(n + (run ? k : 0)) % 8], 1, '#56d68a');
      if (k % 2) box(g, x + 20, y + 10, 2, 1, '#56d68a');
    } else if (s.kind === 'web') {
      fill('#eef4fb'); bar('#8b98a8'); box(g, x + 1, y, 1, 1, '#e8667a'); box(g, x + 3, y, 1, 1, '#ffd27a'); box(g, x + 4, y + 7, 16, 1, '#c6d3e2'); box(g, x + 4, y + 7, 2 + k * 2 % 15, 1, '#2f7fd0');
    } else if (s.kind === 'search') {
      fill('#eef4fb'); box(g, x + 3, y + 4, 18, 4, '#fff'); const d = run ? k % 12 : 5; box(g, x + 4 + d, y + 3, 5, 5, '#2f7fd0'); box(g, x + 5 + d, y + 4, 3, 3, '#dff0ff'); box(g, x + 9 + d, y + 8, 2, 2, '#2f7fd0');
    } else if (s.kind === 'move') {
      fill('#173f47'); box(g, x + 2, y + 4, 6, 5, '#e0a83c'); box(g, x + 16, y + 4, 6, 5, '#e0a83c'); box(g, x + 8 + (run ? k % 7 : 6), y + 5, 2, 3, '#fff');
    } else if (s.kind === 'delete') {
      fill('#3a1a20'); for (let n = 0; n < 7; n++) { box(g, x + 9 + n, y + 3 + n, 1, 1, '#ff8a98'); box(g, x + 15 - n, y + 3 + n, 1, 1, '#ff8a98'); }
    } else if (s.kind === 'ask') {
      fill(k % 4 < 2 ? '#d9532c' : '#a83c1c'); box(g, x + 11, y + 2, 2, 6, '#fff'); box(g, x + 11, y + 9, 2, 2, '#fff');
    } else {
      fill('#173f47'); for (let n = 0; n < 3; n++) box(g, x + 6 + n * 5, y + (k % 3 === n ? 4 : 5), 3, 3, k % 3 === n ? '#7fe0cf' : '#3d7e85');
    }
    if (s.done && s.kind !== 'ask') { box(g, x + 17, y + 11, 7, 2, '#1d1a26'); for (let n = 0; n < 3; n++) box(g, x + 18 + n * 2, y + 11.5, 1, 1, k % 3 === n ? '#7fe0cf' : '#51606b'); }
  }
  function working(id, i) {
    const a = agents.find(a => a.role === id && a.i === i);
    return a?.home && !a.job && [...recs.values()].find(r => r.at === id && r.want === id && r.slot === i && !r.carrier);
  }
  const FURNITURE = furniture();
  function draw() {
    const dark = night();
    g.drawImage(scenes[dark] ??= scene(dark), 0, 0);
    const people = agents.map(a => ({
      y: a.y, draw() {
        const moving = a.path.length > 0, busy = a.home && working(a.role, a.i);
        const step = moving ? [0, 1, 0, 2][Math.floor(time * 8 + a.seed) % 4] : 0;
        const bob = busy && Math.floor(time * 5 + a.seed) % 2 ? 1 : 0;
        if (!a.home) box(g, a.x - 5, a.y - 1, 10, 2, '#00000033');
        g.drawImage(sprite(a, a.dir, step), Math.round(a.x) - 6, Math.round(a.y) - 17 + bob - (moving && step ? 1 : 0));
      },
    }));
    for (const it of [...FURNITURE, ...people].sort((a, b) => a.y - b.y)) it.draw();
    if (dark) {
      box(g, 0, 0, W, H, '#0d144a66');
      g.globalCompositeOperation = 'lighter';
      const glow = (x, y, r, c) => { const f = g.createRadialGradient(x, y, 1, x, y, r); f.addColorStop(0, c); f.addColorStop(1, '#0000'); g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2); };
      glow(BY.you.x + 112, BY.you.fy + 36, 44, '#7a5a2288');
      for (const r of ROOMS) glow(r.cx, r.fy + 40, 66, '#5a472240');
      for (const r of ROOMS.filter(r => r.role)) for (let i = 0; i < 4; i++) if (working(r.id, i)) { const t = desk(r, i); glow(t.x + 25, t.y - 2, 30, '#2f7f8a99'); }
      g.globalCompositeOperation = 'source-over';
    }
    overlay();
  }
  function overlay() {
    const used = new Set();
    for (const [id, r] of recs) {
      r.node.hidden = r.slot < 0;
      const sits = r.slot >= 0 && !r.held && !r.carrier && BY[r.at].role && r.want === r.at;
      r.mon.hidden = !sits;
      if (sits) { const d = desk(BY[r.at], r.slot); place(r.mon, d.x + 25, d.y - 8); }
      if (r.slot < 0) continue;
      const p = r.held ? { x: r.carrier.x, y: r.carrier.y - 23 } : spot(r.at, r.slot);
      place(r.node, p.x, p.y);
      if (r.held || !BY[r.at].role || r.want !== r.at) continue;
      let n = says.get(id);
      if (!n) { n = document.createElement('span'); says.set(id, n); labels.append(n); }
      used.add(id);
      const text = r.task.ask ? 'Потрібен ваш дозвіл' : r.task.log.at(-1)?.text ?? '', t = desk(BY[r.at], r.slot);
      if (n.textContent !== text) n.textContent = text;
      n.className = `say${r.task.ask ? ' need' : ''}`;
      place(n, t.x + 25, t.y - 17);
    }
    for (const [id, n] of says) if (!used.has(id)) { n.remove(); says.delete(id); }
  }
  function step(dt) {
    for (const r of recs.values()) if (!r.carrier && r.at !== r.want) deliver(r);
    for (const a of agents) {
      let left = SPEED * dt;
      while (left > 0 && a.path.length) {
        const to = a.path[0], dx = to.x - a.x, dy = to.y - a.y, d = Math.abs(dx) + Math.abs(dy);
        if (d > .5) a.dir = Math.abs(dx) > Math.abs(dy) ? dx > 0 ? 'right' : 'left' : dy > 0 ? 'down' : 'up';
        if (d <= left) { a.x = to.x; a.y = to.y; a.path.shift(); left -= d; if (!a.path.length) { const f = a.then; a.then = null; f?.(); } }
        else { a.x += dx / d * left; a.y += dy / d * left; left = 0; }
      }
    }
  }
  function loop(now) {
    if (!visible) return;
    if (now - last > 30) { const dt = Math.min(1, (now - last) / 1000); last = now; time += dt; step(dt); draw(); }
    frame = requestAnimationFrame(loop);
  }
  return {
    update,
    repaint() { if (visible) draw(); },
    show(on) { cancelAnimationFrame(frame); visible = on; if (!on) return; snap(); draw(); last = performance.now(); if (!still.matches) frame = requestAnimationFrame(loop); },
  };
}
