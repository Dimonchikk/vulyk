import path from 'node:path';

const LOCAL = /^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[.*\]|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*)$/i;
export function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('Потрібна повна адреса, що починається з https://'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Дозволені лише адреси http і https.');
  if (LOCAL.test(u.hostname)) throw new Error('Локальні адреси цього комп’ютера й мережі закриті для агентів.');
  return u;
}

// Окреме вікно встановленого Edge або Chrome з власним профілем: ваш звичайний браузер агенти не бачать.
export function createBrowser(dataDir) {
  let context, starting;
  const pages = new Map();
  async function start() {
    const { chromium } = await import('playwright-core');
    let error;
    for (const channel of process.platform === 'win32' ? ['msedge', 'chrome'] : ['chrome', 'msedge']) {
      try {
        const c = await chromium.launchPersistentContext(path.join(dataDir, 'browser'), { channel, headless: process.env.VULYK_HEADLESS === '1', viewport: null, acceptDownloads: false });
        await c.route('**/*', r => {
          let bad = false;
          try { const u = new URL(r.request().url()); bad = /^https?:$/.test(u.protocol) && LOCAL.test(u.hostname) && process.env.VULYK_TEST_LOCAL !== '1'; } catch {}
          return bad ? r.abort() : r.continue();
        });
        c.on('close', () => { context = undefined; pages.clear(); });
        return c;
      } catch (e) { error = e; }
    }
    throw new Error(`Не вдалося відкрити Edge або Chrome. Встановіть один із них. ${String(error?.message).split('\n')[0]}`);
  }
  return {
    async page(taskId) {
      if (!context) { starting ??= start().finally(() => { starting = undefined; }); context = await starting; }
      let p = pages.get(taskId);
      if (!p || p.isClosed()) {
        p = await context.newPage();
        p.setDefaultTimeout(15000);
        p.on('popup', n => pages.set(taskId, n));
        pages.set(taskId, p);
      }
      return p;
    },
    current: taskId => pages.get(taskId),
    async done(taskId) { const p = pages.get(taskId); pages.delete(taskId); await p?.close().catch(() => {}); },
    async close() { await context?.close().catch(() => {}); },
  };
}

// Читає видимий текст і нумерує елементи, з якими можна взаємодіяти.
export const snapshot = page => page.evaluate(() => {
  document.querySelectorAll('[data-vulyk]').forEach(e => e.removeAttribute('data-vulyk'));
  const items = [];
  for (const e of document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[contenteditable=true]')) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === 'hidden' || e.disabled) continue;
    if (items.length >= 150) break;
    const n = items.length + 1;
    e.setAttribute('data-vulyk', n);
    const label = (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.innerText || e.placeholder || e.name || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 90);
    items.push(`[${n}] ${e.getAttribute('role') || e.tagName.toLowerCase()}${e.type ? `:${e.type}` : ''} «${label}»${e.type !== 'password' && e.value && /INPUT|TEXTAREA|SELECT/.test(e.tagName) ? ` = ${String(e.value).slice(0, 80)}` : ''}`);
  }
  return `Адреса: ${location.href}\nЗаголовок: ${document.title}\n\nТекст сторінки:\n${(document.body?.innerText || '').slice(0, 20000)}\n\nЕлементи:\n${items.join('\n')}`;
});
