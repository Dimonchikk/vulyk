// Великий проєкт: координатор ділить його на частини, частини йдуть хвилями, кожну хвилю перевіряє архітектор.
import path from 'node:path';
import { COMMON, TaskError, accessText, bullets, list, obj, pause, runAgent, str } from './agents.js';
import { writeFile } from './files.js';

const SPLIT = obj({
  title: str('Коротка назва проєкту, до 7 слів'),
  parts: { type: 'array', description: 'Частини проєкту, від 2 до 12', items: obj({
    title: str('Назва частини, до 6 слів'),
    task: str('Що саме зробити. Виконавець бачить і весь проєкт, але робить лише це'),
    criteria: list('Критерії, за якими можна перевірити саме цю частину'),
    files: list('Файли або папки, які створює чи змінює лише ця частина. Відносні шляхи у спільній папці проєкту, повні шляхи в папках замовника'),
    wave: { type: 'integer', description: 'Номер хвилі, починаючи з 1' },
  }) },
});
const LEAD = obj({
  passed: { type: 'boolean', description: 'true, лише якщо частини узгоджені між собою й немає суттєвих проблем' },
  summary: str('Висновок для замовника, 1-3 речення'),
  issues: { type: 'array', description: 'Що виправити. Порожньо, якщо passed=true', items: obj({ part: { type: 'integer', description: 'Номер частини, яка має це виправити' }, text: str('Де проблема і як її виправити') }) },
});
const SPLIT_SYSTEM = `Ти координатор у команді агентів. Розділи проєкт замовника на частини, які різні виконавці зроблять окремо.
Частини однієї хвилі виконуються одночасно, тому не залежать одна від одної й не змінюють тих самих файлів. Наступна хвиля починається після перевірки попередньої та може спиратися на її файли.
Усі працюють у спільній папці проєкту. Спільні домовленості, наприклад структуру папок, назви, формати даних і стиль, винось у першу хвилю окремим файлом або однаково описуй у завданнях. Якщо результат треба зібрати докупи, зроби це останньою хвилею.
Не дроби без потреби й не розширюй проєкт. Плануй лише те, на що є доступ. Файли замовника лежать у папці «матеріали»: якщо вони є, спершу переглянь їх.
${COMMON}`;
const LEAD_SYSTEM = `Ти архітектор у команді агентів. Кожну частину вже перевірили окремо. Перевір, чи частини складаються в ціле: чи збігаються назви, шляхи, посилання, формати, стиль і чи нічого не випало з проєкту.
Відкрий самі файли, звіти не є доказом. Частини наступних хвиль ще не зроблені, це не проблема. Не повертай через смакові дрібниці.
Якщо є зауваження замовника, вирішальне слово за ним: розподіли його між частинами, які мають це виправити.
${COMMON}`;

const tidyPath = p => {
  const abs = path.isAbsolute(p);
  const s = (abs ? path.normalize(p) : path.posix.normalize(p.replace(/\\/g, '/'))).replace(/([\\/])\*+$/, '').replace(/[\\/]+$/, '').normalize('NFC');
  return !s || s === '.' || s === '*' || /^\.\.([\\/]|$)/.test(s) || /^матеріали(\/|$)/i.test(s) ? null : s;
};
const same = p => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();
export const covers = (owned, file) => owned.some(o => same(file) === same(o) || same(file).startsWith(`${same(o)}/`));
export const overlap = (a, b) => a.some(x => covers(b, x)) || b.some(x => covers(a, x));

export function tidyParts(parts) {
  if (!parts.length) throw new TaskError('Координатор не зміг розділити проєкт. Опишіть його докладніше.');
  if (parts.length > 24) throw new TaskError('Вийшло забагато частин. Розбийте проєкт на кілька менших.');
  const waves = [...new Set(parts.map(p => p.wave))].sort((a, b) => a - b);
  return parts.map(p => ({ ...p, wave: waves.indexOf(p.wave) + 1 })).sort((a, b) => a.wave - b.wave)
    .map((p, i) => { const files = [...new Set(p.files.map(tidyPath).filter(Boolean))]; return { ...p, files: files.length ? files : [`частина-${i + 1}`] }; });
}

const describe = parts => parts.map(p => `${p.part ?? p.n}. ${p.title} (хвиля ${p.wave}; файли: ${p.files.join(', ')})`).join('\n');
export const projectText = (epic, parts, mine) => `<проєкт>\n${epic.brief}\n</проєкт>\n\n<частини>\n${describe(parts)}\n</частини>\nТвоя частина: ${mine.part}. Роби лише її. Решту роблять інші агенти, іноді одночасно з тобою: їхні файли можна читати, але не змінювати. Змінювати можна тільки: ${mine.files.join(', ')}. Папка завдання спільна для всього проєкту.\n\n`;

export async function splitEpic(job) {
  const { task: epic, log } = job;
  log('lead', epic.comment ? 'Змінює план за вашим зауваженням' : 'Ділить проєкт на частини');
  if (epic.demo) { await pause(job.signal)(3500); return { title: epic.title, parts: tidyParts(DEMO) }; }
  const before = epic.comment && epic.parts?.length ? `\n\n<попередній_план>\n${epic.parts.map((p, i) => `${i + 1}. ${p.title} (хвиля ${p.wave}): ${p.task}`).join('\n')}\n</попередній_план>\n\n<зауваження_замовника>\n${epic.comment}\n</зауваження_замовника>` : '';
  const out = await runAgent({ ...job, role: 'read', system: SPLIT_SYSTEM, schema: SPLIT, box: job.makeBox(t => log('lead', t), 'lead'), log: t => log('lead', t), search: false,
    prompt: `<проєкт>\n${epic.brief}\n</проєкт>${accessText(epic.access)}${before}` });
  return { title: out.title || epic.title, parts: tidyParts(out.parts) };
}

export async function reviewWave(job, parts) {
  const { task: epic, log } = job;
  log('arch', epic.comment ? 'Розподіляє ваше зауваження' : `Перевіряє хвилю ${epic.wave} разом`);
  const known = parts.filter(p => p.wave <= epic.wave);
  if (epic.demo) {
    await pause(job.signal)(4000);
    const again = Boolean(epic.comment);
    return { passed: !again, summary: again ? 'Приклад: зауваження передано останній частині.' : 'Демонстрація: частини узгоджені між собою. Справжньої перевірки не було.', issues: again ? [{ part: known.at(-1).part, text: epic.comment }] : [] };
  }
  const out = await runAgent({ ...job, role: 'read', system: LEAD_SYSTEM, schema: LEAD, box: job.makeBox(t => log('arch', t), 'arch'), log: t => log('arch', t), search: false,
    prompt: `<проєкт>\n${epic.brief}\n</проєкт>\n\n<частини>\n${describe(parts)}\n</частини>\nГотові хвилі: 1-${epic.wave} з ${epic.waves}.\n\n<звіти>\n${known.map(p => `Частина ${p.part}:\n${p.report}\nКритерії:\n${bullets(p.plan.criteria)}`).join('\n\n')}\n</звіти>`
      + (epic.comment ? `\n\n<зауваження_замовника>\n${epic.comment}\n</зауваження_замовника>` : '') });
  const issues = out.issues.filter(i => known.some(p => p.part === i.part));
  // Проблему без правильного номера частини не губимо: її отримує остання хвиля.
  for (const i of out.issues) if (!issues.includes(i)) for (const p of known.filter(p => p.wave === epic.wave)) issues.push({ part: p.part, text: i.text });
  if (!out.passed && !issues.length) for (const p of known.filter(p => p.wave === epic.wave)) issues.push({ part: p.part, text: epic.comment || out.summary });
  return { passed: out.passed && !issues.length, summary: out.summary, issues };
}

const D = (title, task, file, wave) => ({ title, task, criteria: ['Файл створено', 'Відповідає опису проєкту'], files: [file], wave });
const DEMO = [
  D('Структура й стиль', 'Описати сторінки, кольори й назви файлів.', 'структура.md', 1),
  D('Тексти сторінок', 'Написати тексти для всіх сторінок.', 'тексти', 1),
  D('Каталог послуг', 'Скласти таблицю послуг.', 'дані/послуги.csv', 1),
  D('Головна сторінка', 'Зверстати головну сторінку.', 'сайт/index.html', 2),
  D('Форма запису', 'Зробити форму запису.', 'сайт/запис.html', 2),
  D('Пошукова видимість', 'Підготувати заголовки й описи.', 'сайт/seo.md', 2),
  D('Збірка й інструкція', 'Зібрати все разом і написати інструкцію.', 'інструкція.md', 3),
];

export async function demoPart({ task, dir, signal, log, update, ask, show }) {
  const wait = pause(signal), k = task.part, slow = 0.7 + (k * 37 % 10) / 10, file = path.extname(task.files[0]) ? task.files[0] : `${task.files[0]}/демо.md`;
  for (const round of k === 2 ? [1, 2] : [1]) {
    update({ status: 'working', round }); log('work', round > 1 ? 'Доопрацьовує, коло 2' : 'Починає роботу'); await wait(1800 * slow);
    if (k > 1) { log('work', 'Читає структура.md'); show('work', { kind: 'read', title: 'структура.md', lines: ['Сторінки: головна, послуги, запис', 'Кольори: синій і білий', 'Назви файлів: латиницею'] }); await wait(2200 * slow); }
    if (k === 5) await ask({ kind: 'demo', text: 'Запустити перевірку форми?', detail: 'Це приклад запиту. У демо нічого не запускається.' });
    await writeFile(dir, file, `Демонстраційний файл частини ${k}: ${task.title}.\nШІ над ним не працював. Коло: ${round}.\n`);
    log('work', `Записує ${path.basename(file)}`); show('work', { kind: 'write', title: path.basename(file), lines: [`Демонстраційний файл частини ${k}: ${task.title}.`, 'ШІ над ним не працював.'] }); await wait(2600 * slow);
    update({ status: 'reviewing', report: 'Демонстрація. ШІ не викликався.' }); log('review', `Читає ${path.basename(file)}`); show('review', { kind: 'read', title: path.basename(file), lines: [`Демонстраційний файл частини ${k}: ${task.title}.`, 'ШІ над ним не працював.'] }); await wait(3000 * slow);
    const passed = k !== 2 || round === 2;
    update({ review: { passed, summary: passed ? 'Приклад успішної перевірки.' : 'Приклад повернення.', issues: passed ? [] : ['Приклад зауваження контролера'] } });
    log('review', passed ? 'Перевірку пройдено (демо)' : 'Знайдено проблем: 1 (демо)'); await wait(700);
  }
}
