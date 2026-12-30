// Показова робота програми на сайті: замість сервера відповідає цей файл. Кроки записано наперед, ШІ не викликається.
{
  const PARTS = [
    [1, 'Структура й стиль', 'Описати сторінки, кольори й назви файлів', 'структура.md'], [1, 'Тексти сторінок', 'Написати тексти для всіх сторінок', 'тексти.md'], [1, 'Каталог послуг', 'Скласти таблицю послуг', 'послуги.csv'],
    [2, 'Головна сторінка', 'Зверстати головну сторінку', 'index.html'], [2, 'Форма запису', 'Зробити форму запису', 'запис.html'], [3, 'Пошукова видимість', 'Підготувати заголовки й описи', 'seo.md'],
    [3, 'Збірка й інструкція', 'Зібрати все разом і написати інструкцію', 'інструкція.md'],
  ].map(([wave, title, task, file]) => ({ wave, title, task: `${task}.`, files: [file], criteria: ['Зміст відповідає опису проєкту', 'Назви й стиль однакові на всіх сторінках'] }));
  const KNOWN = {
    'Прайс для веломайстерні': { steps: ['Скласти список робіт', 'Порівняти ціни в місті', 'Оформити таблицю'], criteria: ['Є ціна для кожної роботи', 'Усі ціни в гривнях'], doing: [['Шукає в інтернеті: ціни веломайстерень', 'search', 'ціни веломайстерень'], ['Рахує роботи за вузлами', 'count', 'матеріали', ['Робіт: 14', 'За вузлами:', 'гальма: 4', 'колеса: 5', 'передачі: 3', 'інше: 2']]], ask: 'Відкрити сайт velo.example?', issue: 'Для заміни касети немає ціни', file: 'прайс.csv', text: 'Робота;Ціна, грн\nБазове обслуговування;600\nЗаміна касети;250\nНалаштування гальм;200\nЗаміна камери;150\n' },
    'Лист постачальнику про затримку': { steps: ['Зібрати факти', 'Написати лист'], criteria: ['Тон спокійний', 'Є новий строк'], file: 'лист.md', text: 'Добрий день!\n\nПартія касет мала прийти 12 травня, але її досі немає. Напишіть, будь ласка, новий строк доставки до кінця дня.\n\nДякуємо!\n' },
    'Опис вакансії майстра': { steps: ['Описати обов’язки', 'Додати умови'], criteria: ['Одна сторінка', 'Є контакти'], file: 'вакансія.md', text: 'Шукаємо веломайстра.\n\nРобота: ремонт і обслуговування міських та гірських велосипедів.\nГрафік: 5 днів на тиждень.\n' },
  };
  const about = t => KNOWN[t.title] || { steps: ['Розібрати завдання', 'Підготувати результат', 'Перечитати й виправити'], criteria: ['Результат відповідає завданню', 'Немає вигаданих фактів'], doing: [['Переглядає матеріали', 'folder', 'матеріали', ['завдання.txt | 1.2 КБ', 'приклад.md | 3.4 КБ']], ['Читає завдання.txt', 'read', 'завдання.txt', null]], issue: 'Перший абзац задовгий', file: 'результат.md', text: `Тут буде результат вашого завдання:\n\n${t.brief}\n\nНа сайті ШІ не викликається. У програмі це завдання виконають справжні агенти.\n` };

  let state, seq = 0, run = 0, busy = 0, touched = false, stream, timer, idle;
  const emit = () => { timer ??= setTimeout(() => { timer = undefined; stream?.onmessage?.({ data: JSON.stringify(state) }); fit(); }, 40); };
  // У колонці лишаються тільки картки, які видно повністю, а про решту каже рядок «Ще 2»
  function fit() {
    for (const col of document.querySelectorAll('.col')) {
      const cards = [...col.querySelectorAll('.card')], bottom = c => c.getBoundingClientRect().bottom;
      col.querySelector('.more')?.remove(); for (const c of cards) c.hidden = false;
      const end = bottom(col) - 12;
      if (!cards.length || !col.offsetHeight || getComputedStyle(col).overflowY !== 'hidden' || bottom(cards.at(-1)) <= end + 1) continue;
      const rest = cards.filter(c => bottom(c) > end - 32); for (const c of rest) c.hidden = true;
      const more = document.createElement('p'); more.className = 'more'; more.textContent = `Ще ${rest.length}`; col.append(more);
    }
  }
  addEventListener('DOMContentLoaded', () => new ResizeObserver(fit).observe(document.getElementById('board')));
  const set = (t, patch) => { Object.assign(t, patch); emit(); };
  // Що видно на екрані агента
  const show = (t, who, kind = 'think', title = '', lines = []) => { state.screens[t.id] = { who, at: Date.now(), kind, title, lines }; emit(); };
  const log = (t, who, text, at = Date.now()) => { t.log.push({ at, who, text }); emit(); };
  // Очікування, яке можна зупинити кнопкою. Після нового показу старі кроки просто не продовжуються.
  const wait = (t, seconds) => new Promise((ok, no) => { const mine = run, id = setTimeout(() => mine === run && ok(), seconds * 1000); t.halt = () => { clearTimeout(id); no('stop'); }; });
  const partsOf = e => state.tasks.filter(t => t.epic === e.id);
  const make = (title, more) => ({ id: `d${++seq}`, num: state.next++, title: title.split('\n')[0].slice(0, 80), brief: title, status: 'queued', round: 0, plan: null, report: '', feedback: [], review: null, log: [], cost: 0, error: null, ask: null, createdAt: seq, access: { folders: [], sites: [], always: [] }, engine: 'claude', demo: true, ...more });
  const planOf = t => { const a = about(t); return { title: t.title, steps: a.steps, criteria: a.criteria, assumptions: [] }; };

  async function work(t) {
    const a = t.epic ? { file: t.files[0], text: `<!-- ${t.title} -->\n<h1>Веломайстерня</h1>\n<p>Ремонт і обслуговування велосипедів</p>\n<a href="запис.html">Записатися</a>`, doing: [['Переглядає папку проєкту', 'folder', 'Папка завдання', ['послуги.csv | 1.1 КБ', 'структура.md | 2.4 КБ', 'тексти.md | 5.8 КБ']], ['Читає структура.md', 'read', 'структура.md', ['# Структура сайту', '', 'Сторінки: головна, послуги, запис', 'Кольори: синій і білий', 'Кнопка запису є на кожній сторінці']]] } : about(t);
    if (!t.plan) {
      set(t, { status: 'planning' }); show(t, 'plan'); log(t, 'plan', 'Складає план і критерії'); await wait(t, 4);
      set(t, { plan: planOf(t) }); log(t, 'plan', `План готовий: кроків ${a.steps.length}, критеріїв ${a.criteria.length}`);
    }
    for (;;) {
      const round = t.round + 1;
      set(t, { status: 'working', round }); show(t, 'work'); log(t, 'work', round > 1 ? `Доопрацьовує, коло ${round}` : 'Починає роботу');
      for (const line of round > 1 ? [] : a.doing || []) { await wait(t, 3 + Math.random() * 3); const [text, kind, title, lines] = line; show(t, 'work', kind, title, lines || t.brief.split('\n').slice(0, 14)); log(t, 'work', text); }
      if (a.ask && round === 1) await new Promise((ok, no) => {
        set(t, { ask: { id: `a${++seq}`, kind: 'demo', text: a.ask, detail: 'Агент хоче порівняти ціни. На цій сторінці нічого не відкриється.' } });
        t.halt = () => no('stop'); t.answer = ok;
      });
      await wait(t, 3 + Math.random() * 2); show(t, 'work', 'write', a.file, a.text.split('\n').slice(0, 14)); log(t, 'work', `Записує ${a.file}`); await wait(t, 3);
      set(t, { report: `Готово. Результат у файлі \`${a.file}\`.`, status: 'reviewing' }); show(t, 'review', 'read', a.file, a.text.split('\n').slice(0, 14)); log(t, 'review', 'Перевіряє результат'); await wait(t, 4 + Math.random() * 3);
      const passed = round > 1 || !a.issue;
      set(t, { review: { passed, summary: passed ? 'Усе відповідає критеріям.' : 'Є зауваження.', issues: passed ? [] : [a.issue] } });
      log(t, 'review', passed ? 'Перевірку пройдено' : `Знайшов: ${a.issue.toLowerCase()}`);
      if (passed) return set(t, { status: t.epic ? 'checked' : 'approval' });
      await wait(t, 1.5);
    }
  }
  const openWave = (e, wave) => { set(e, { wave, review: null, status: 'running' }); for (const t of partsOf(e)) if (t.wave === wave && t.status === 'later') t.status = 'queued'; log(e, 'lead', `Починає хвилю ${wave}`); };
  const acceptWave = (e, who) => { for (const t of partsOf(e)) if (t.wave <= e.wave && t.status === 'checked') t.status = 'done'; log(e, who, e.wave < e.waves ? `Прийнято хвилю ${e.wave}` : 'Прийнято проєкт'); if (e.wave < e.waves) openWave(e, e.wave + 1); else set(e, { status: 'done' }); };
  async function lead(e) {
    if (e.status === 'queued') {
      set(e, { status: 'planning' }); log(e, 'lead', 'Ділить проєкт на частини'); await wait(e, 5);
      set(e, { parts: PARTS, waves: 3, status: 'check' }); return log(e, 'lead', 'План готовий: частин 7, хвиль 3');
    }
    set(e, { status: 'reviewing' }); log(e, 'arch', 'Звіряє частини між собою'); await wait(e, 5);
    set(e, { review: { passed: true, summary: 'Частини узгоджені між собою.', issues: [] } }); log(e, 'arch', `Хвиля ${e.wave}: зауважень немає`);
    if (e.auto && e.wave < e.waves) acceptWave(e, 'lead'); else set(e, { status: 'accept' });
  }
  const addParts = e => e.parts.forEach((p, i) => state.tasks.push(make(p.title, { num: `${e.num}.${i + 1}`, epic: e.id, part: i + 1, wave: p.wave, files: p.files, brief: p.task, status: 'later', plan: { title: p.title, steps: [p.task], criteria: p.criteria, assumptions: [] } })) && state.next--);

  function pump() {
    const begin = (item, job) => {
      const mine = run; busy++; item.on = true;
      job(item).catch(() => {}).finally(() => { if (mine !== run) return; busy--; item.on = false; emit(); pump(); });
    };
    for (const e of state.epics) if (busy < 5 && !e.on && (e.status === 'queued' || e.status === 'running' && partsOf(e).filter(t => t.wave <= e.wave).every(t => ['checked', 'done'].includes(t.status)))) begin(e, lead);
    for (const t of state.tasks) if (busy < (t.mine ? 8 : 3) && !t.on && t.status === 'queued') begin(t, work); // завдання відвідувача починаємо одразу
    // Ніхто нічого не натискав, а робота скінчилася: показуємо спочатку
    clearTimeout(idle); if (!touched) idle = setTimeout(() => { if (!touched && state.tasks.every(t => !t.on || t.ask) && state.epics.every(e => !e.on)) seed(); else pump(); }, 25000);
  }
  function seed() {
    run++; busy = 0;
    state = { version: 'demo', update: { version: '', status: 'idle', error: '' }, connect: { step: 'idle', progress: 0, link: '', error: '' }, next: 1, tasks: [], epics: [], screens: {}, models: [],
      settings: { engine: 'claude', ready: true, claude: { installed: true, loggedIn: true }, browserFound: true, platform: 'web', folders: [], parallel: 4, maxReworks: 2, budget: 2 } };
    const ago = m => Date.now() - m * 60000, story = (t, ...rows) => rows.forEach(([m, who, text]) => t.log.push({ at: ago(m), who, text }));
    const past = (t, m, last) => { t.plan = planOf(t); t.round = 1; t.report = `Готово. Результат у файлі \`${about(t).file}\`.`; t.review = { passed: true, summary: 'Усе відповідає критеріям.', issues: [] }; story(t, [m, 'plan', 'Складає план і критерії'], [m - 1, 'work', `Записує ${about(t).file}`], [m - 3, 'review', 'Перевірку пройдено']); t.status = last; };
    const done = make('Опис вакансії майстра'), letter = make('Лист постачальнику про затримку');
    past(done, 26, 'done'); story(done, [20, 'you', 'Роботу прийнято']); past(letter, 12, 'approval');
    const e = make('Сайт для веломайстерні', { parts: PARTS, waves: 3, wave: 2, fixes: 0, comment: '', auto: false, status: 'running' });
    story(e, [18, 'lead', 'План готовий: частин 7, хвиль 3'], [17, 'you', 'Затверджено план'], [6, 'arch', 'Хвиля 1: зауважень немає'], [5, 'you', 'Прийнято хвилю 1'], [1, 'lead', 'Починає хвилю 2']);
    state.epics.push(e); state.tasks.push(done, letter);
    addParts(e);
    for (const t of partsOf(e)) if (t.wave === 1) { Object.assign(t, { status: 'done', round: 1, review: { passed: true, summary: 'Усе відповідає критеріям.', issues: [] } }); story(t, [14, 'work', `Записує ${t.files[0]}`], [9, 'review', 'Перевірку пройдено']); } else if (t.wave === 2) t.status = 'queued';
    const price = make('Прайс для веломайстерні'); price.plan = planOf(price); story(price, [1, 'plan', 'План готовий: кроків 3, критеріїв 2']);
    state.tasks.unshift(price); state.tasks.push(make('Перевірити тексти на сайті'));
    emit(); pump();
  }

  const bad = text => { throw new Error(text); };
  const say = b => String(b.comment || '').trim() || bad('Напишіть, що змінити.');
  const halt = t => { t.halt?.(); set(t, { status: 'failed', ask: null, error: 'Зупинено вами.' }); };
  const TASK = {
    approve(t) { set(t, { status: t.epic ? 'checked' : 'done' }); log(t, 'you', 'Роботу прийнято'); },
    return(t, b) { const text = say(b); t.feedback.push(text); log(t, 'you', `Повернуто: ${text}`); set(t, { status: 'queued', review: null }); },
    stop: halt, retry(t) { set(t, { status: 'queued', error: null }); },
    answer(t, b) { log(t, 'you', `${b.allow ? 'Дозволено' : 'Відмовлено'}: ${t.ask.text}`); set(t, { ask: null }); t.answer?.(); },
  };
  const EPIC = {
    start(e) { addParts(e); log(e, 'you', 'Затверджено план'); openWave(e, 1); }, accept(e) { acceptWave(e, 'you'); }, auto(e, b) { set(e, { auto: b.on === true }); },
    return(e, b) { const text = say(b); log(e, 'you', `Зауваження: ${text}`); if (e.status === 'check') return set(e, { status: 'queued' }); for (const t of partsOf(e)) if (t.wave === e.wave) t.status = 'queued'; set(e, { status: 'running' }); },
    stop(e) { e.halt?.(); for (const t of partsOf(e)) if (t.on || t.status === 'queued') halt(t); set(e, { status: 'failed', error: 'Зупинено вами.' }); },
    resume(e) { for (const t of partsOf(e)) if (t.status === 'failed') set(t, { status: 'queued', error: null }); if (e.status === 'failed') set(e, { error: null, status: partsOf(e).length ? 'running' : 'queued' }); },
  };
  const filesOf = t => t.waves ? partsOf(t).filter(p => p.round && p.review).map(p => ({ path: p.files[0], size: 640 })) : t.report ? [{ path: t.epic ? t.files[0] : about(t).file, size: new Blob([t.epic ? '' : about(t).text]).size || 640 }] : [];
  function answer(path, method, b) {
    const [area, id, action] = path.split('/'), list = area === 'epics' ? state.epics : state.tasks, t = list.find(x => x.id === id);
    if (action === 'files') return t ? filesOf(t) : [];
    touched = true; clearTimeout(idle);
    if (area === 'tasks' && !id) {
      const item = make(String(b.brief), b.epic ? { parts: [], wave: 0, waves: 0, fixes: 0, comment: '', auto: false } : {});
      item.mine = true; (b.epic ? state.epics : state.tasks).push(item); emit(); pump(); return { id: item.id };
    }
    if (!t || !['tasks', 'epics'].includes(area)) bad('Це працює в самій програмі.');
    if (method === 'DELETE') { state.tasks = state.tasks.filter(x => x !== t && x.epic !== t.id); state.epics = state.epics.filter(x => x !== t); emit(); return { ok: true }; }
    const act = (area === 'epics' ? EPIC : TASK)[action] || bad('Це працює в самій програмі.');
    act(t, b); emit(); pump(); return { ok: true };
  }
  const real = window.fetch;
  window.fetch = async (url, options = {}) => {
    const text = String(url);
    if (text.startsWith('/files/')) { const [, , id] = text.split('/'), t = state.tasks.find(x => x.id === id); return new Response(t && !t.epic ? about(t).text : 'Файл цієї частини видно в самій програмі.'); }
    if (!text.startsWith('/api/')) return real(url, options);
    try { return Response.json(answer(text.slice(5), options.method || 'GET', JSON.parse(options.body || '{}'))); }
    catch (e) { return Response.json({ error: e.message }, { status: 409 }); }
  };
  window.EventSource = class { constructor() { stream = this; seed(); } };
  let theme; try { theme = parent.document.documentElement.dataset.theme; } catch {}
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
}
