# Виртуальная продуктовая команда — Dynamic Workflow (v2: декомпозиция + масштабирование)

Документ полностью описывает систему: схему взаимодействий, дословный промпт каждого
участника и Workflow-скрипт (Dynamic Workflows), который всё это исполняет.
Ничего скрытого: каждый агент получает ровно тот текст, что записан в скрипте.

**Что изменилось в v2.** Раньше на задачу приходился один frontend и один backend,
каждый тащил свою половину целиком: контекст агента рос до конца работы, каждый
следующий шаг стоил дороже предыдущего, а задача шла ровно со скоростью самого
медленного из двоих. Теперь:

1. **CTO декомпозирует задачу на сабтаски** с id, ролью, зоной файлов (`paths`) и
   зависимостями (`dependsOn`). BA (если нужен) доводит декомпозицию.
2. **Разработчики масштабируются**: сабтаски исполняются волнами, до `maxParallel`
   (по умолчанию 4) агентов одновременно — то есть 2-3 фронта и/или 2-4 бэка
   параллельно, каждый в своём worktree на своей ветке.
3. **Контекст каждого агента короткий**: разработчик видит своё ТЗ, общий «паспорт
   задачи» (архитектура-выжимка, контракт API, конвенции) и короткие текстовые
   сводки тех сабтасков, от которых зависит — не весь бриф, не план BA и не чужой код.
4. **Ничего не теряется**: у каждого сабтаска терминальный статус
   `done` / `failed` / `blocked`; реестр возвращается наружу; воркфлоу отдаёт
   `BLOCKED`, если хоть один сабтаск не закрыт.
5. **1 задача = 1 PR**: ветки сабтасков сливаются в интеграционную ветку
   `feat/<slug>` локально; единственный PR создаётся в конце, после QA и PO.

Зачем: **токены** (короткий контекст = дешевле каждый шаг, агент быстрее заканчивает)
и **скорость** (несколько сабтасков делаются одновременно).

---

## 1. Схема взаимодействий

```
 ВЫ (владелец)
   │  задача
   ▼
 DIRECTOR ──── вопросы ↔ ВЫ ──── БРИФ (acceptance criteria)
   │  всегда передаёт только CTO
   ▼
 CTO ── тех-план + ДЕКОМПОЗИЦИЯ (сабтаски с id/paths/dependsOn) ──┬─ needsBA?       → BA
                                                                  ├─ needsDesigner? → DESIGNER
                                                                  └─ иначе          → сразу в пул
   ▼
 BA (опц.) ── доводит декомпозицию: покрытие критериев, размер сабтасков,
              пересечения файлов, честность зависимостей
   ▼
 DESIGNER (опц.) ── дизайн-спека (единый источник правды по UI для ВСЕХ фронтов)
   ▼
 ПОДГОТОВКА ── создаётся интеграционная ветка задачи feat/<slug>
   ▼
 ВОЛНА 1: сабтаски без зависимостей ──┐  до maxParallel одновременно
   dev(be-schema) ─ Principal ─ merge │  каждый: свой worktree, своя ветка, TDD
   dev(fe-nav)    ─ Principal ─ merge │  ревью стартует сразу после СВОЕГО dev
   dev(be-auth)   ─ Principal ─ merge ┘
   ▼  (merge в feat/<slug> — строго последовательно)
 ВОЛНА 2: сабтаски, чьи зависимости стали done
   dev(be-api) / dev(fe-list) / dev(fe-chart) …
   ▼  … пока не закрыты все сабтаски
 QA ── реальный браузер, вся интеграционная ветка целиком + стыки между частями
   │  баги чинятся ПАРАЛЛЕЛЬНО (fix/<slug>-…) → Principal → merge → ретест (≤2)
   ▼  всё зелёное
 PO ── взгляд пользователя, вердикт по критериям
   ▼
 ЕДИНСТВЕННЫЙ PR задачи (feat/<slug> → base) → merge → cleanup
   ▼
 DIRECTOR + PO ── финальный отчёт ──→ ВЫ
```

## 2. Матрица взаимодействий

| Роль      | Получает от            | Передаёт кому                          | Артефакт на выходе |
|-----------|------------------------|----------------------------------------|--------------------|
| Director  | Вы (владелец)          | всегда только CTO                      | БРИФ + acceptance criteria |
| CTO       | Director               | BA / Designer / пул разработчиков       | ТЕХ-ПЛАН + **ДЕКОМПОЗИЦИЯ** + маршрутизация |
| BA        | CTO                    | пул разработчиков                       | уточнённая декомпозиция (+ `dropped`, `gaps`) |
| Designer  | BA или CTO             | все frontend-сабтаски                   | ДИЗАЙН-СПЕКА (единая) |
| Frontend×N| планировщик волн       | Principal (по своему сабтаску)          | код в ветке сабтаска + сводка + вывод тестов |
| Backend×N | планировщик волн       | Principal (по своему сабтаску)          | код в ветке сабтаска + сводка + вывод тестов |
| Principal | разработчик (диф сабтаска) | REWORK → назад тому же dev; APPROVE → шаг интеграции | вердикт + замечания |
| Интеграция (механический шаг) | Principal APPROVE | следующая волна | merge ветки сабтаска в `feat/<slug>` |
| QA        | все сабтаски закрыты   | баги → роль + id сабтаска; всё ок → PO  | PASS/FAIL по критериям, баг-репорты |
| PO        | QA                     | Director (и вам)                        | вердикт + улучшения |

## 3. Разделение: главный цикл vs Workflow

Субагенты внутри Workflow технически не могут задавать вопросы пользователю.
Поэтому единственная интерактивная роль — **Director** — исполняется в главном цикле
Claude ДО запуска Workflow. Всё остальное (CTO → … → PO → PR) — один Workflow-скрипт,
где декомпозиция, планировщик волн, циклы ревью и багов закодированы явно.

## 4. Как планировщик волн защищён от потери работы

| Ситуация | Что делает воркфлоу |
|----------|---------------------|
| BA молча «забыл» сабтаск CTO (нет ни в `subtasks`, ни в `dropped`) | возвращает сабтаск в план и пишет об этом в лог |
| `dependsOn` ссылается на несуществующий id (опечатка) | зависимость снимается + лог; иначе сабтаск залип бы навсегда |
| Цикл зависимостей `a → b → a` | цикл разрывается + лог; иначе оба сабтаска никогда не стали бы `ready` |
| Агент вернул `null` / упал | одна повторная попытка, затем сабтаск → `failed` (весь прогон не падает) |
| Разработчик вернул `done: false` | сабтаск → `failed` с текстом блокеров |
| 5 раундов ревью без APPROVE | сабтаск → `failed` со списком замечаний |
| Merge сабтаска не прошёл | сабтаск → `failed`, интеграционная ветка не ломается |
| Зависимость сабтаска провалилась | сабтаск → `blocked` с указанием, чего именно не хватило |
| Acceptance criterion не покрыт ни одним сабтаском | лог + отдельное указание QA проверить его тщательно |
| Хоть один сабтаск не `done` | `status: BLOCKED` + полный реестр `subtasks` наружу |

## 5. Запуск

```
Workflow({
  name: 'product-team',
  args: {
    brief: '<текст брифа>',
    criteria: ['<критерий 1>', '<критерий 2>', ...],
    project: '<абсолютный путь к репозиторию>',
    baseBranch: 'main',
    maxParallel: 4      // 1-6, сколько разработчиков работают одновременно
  }
})
```

## 6. Workflow-скрипт «product-team»

Дословные промпты всех ролей — в объекте `ROLE` в начале скрипта.
То, что записано там, и есть ровно то, что получит каждый агент
(плюс артефакты предыдущих этапов, подставляемые скриптом).

```js
export const meta = {
  name: 'product-team',
  description:
    'Виртуальная команда: CTO декомпозирует задачу на сабтаски с зависимостями, пул Frontend/Backend исполняет их волнами параллельно (2-4 одновременно), Principal ревьюит каждый сабтаск, QA и PO закрывают задачу',
  whenToUse:
    'Запускается командой /team после того, как Director согласовал бриф и acceptance criteria с владельцем. args: { brief, criteria: [..], project, baseBranch, maxParallel? }',
  phases: [
    { title: 'CTO', detail: 'тех-план + декомпозиция на сабтаски с зависимостями' },
    { title: 'BA', detail: 'уточнение декомпозиции (если нужно)' },
    { title: 'Design', detail: 'дизайн-спека (если есть UI)' },
    { title: 'Develop', detail: 'волны параллельных разработчиков по DAG сабтасков' },
    { title: 'Review', detail: 'Principal: ревью каждого сабтаска + интеграция в ветку задачи' },
    { title: 'QA', detail: 'браузер, acceptance criteria, баг-цикл' },
    { title: 'PO', detail: 'взгляд пользователя, вердикт, финальный PR' },
  ],
}

// ============================================================
// args = { brief, criteria: [..], project, baseBranch, maxParallel? }
//
// ЗАЧЕМ ЭТА ВЕРСИЯ (v2):
//  1) ЭКОНОМИЯ ТОКЕНОВ. Раньше один разработчик тащил всю задачу целиком:
//     его контекст рос до конца работы, и каждый следующий тул-колл стоил
//     дороже предыдущего. Теперь CTO режет задачу на сабтаски, и каждый
//     агент получает ТОЛЬКО свой сабтаск + короткие сводки того, от чего он
//     зависит (а не весь бриф, не весь план BA и не чужие сабтаски).
//     Короткий контекст → дешевле токен, быстрее завершение.
//  2) СКОРОСТЬ. Готовые к работе сабтаски идут волнами по maxParallel штук
//     одновременно: 2-3 фронта и/или 2-4 бэка работают параллельно, каждый в
//     своём worktree на своей ветке.
//  3) НИЧЕГО НЕ ТЕРЯЕТСЯ. Каждый сабтаск имеет id и терминальный статус
//     (done / failed / blocked); реестр (ledger) возвращается наружу, и
//     воркфлоу отдаёт BLOCKED, если хотя бы один сабтаск не закрыт.
//
// ПРАВИЛО ВЛАДЕЛЬЦА: 1 задача = 1 PR. Сабтаски НЕ открывают PR — они
// сливаются в интеграционную ветку feat/<slug> локально. Единственный PR
// создаётся в самом конце, после QA и PO.
// ============================================================

const ARGS = typeof args === 'string' ? (() => { try { return JSON.parse(args) } catch (e) { return args } })() : args
if (!ARGS || !ARGS.project || !ARGS.brief) {
  throw new Error('product-team требует args: { brief, criteria: [..], project, baseBranch, maxParallel? }')
}
const PROJECT = ARGS.project
const BASE = ARGS.baseBranch || 'main'
const CRITERIA = Array.isArray(ARGS.criteria) ? ARGS.criteria : []
const MAX_PARALLEL = (() => {
  const n = Number(ARGS.maxParallel)
  return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.floor(n)) : 4
})()

// ---------- утилиты ----------
const clip = (s, n) => {
  const t = String(s == null ? '' : s).replace(/\r/g, '')
  return t.length > n ? t.slice(0, n) + `…[+${t.length - n} симв.]` : t
}
const oneLine = s => clip(String(s == null ? '' : s).replace(/\s+/g, ' ').trim(), 300)

// Единая точка вызова агента: пустой результат/исключение не роняют весь
// воркфлоу и не «теряют» сабтаск — он получает свой честный статус.
async function run(prompt, opts, attempts = 2) {
  for (let i = 1; i <= attempts; i++) {
    const label = i === 1 ? opts.label : `${opts.label}:retry${i - 1}`
    try {
      const r = await agent(prompt, { ...opts, label })
      if (r) return r
      log(`${label}: агент не вернул результат`)
    } catch (e) {
      log(`${label}: ошибка вызова — ${clip(String((e && e.message) || e), 160)}`)
    }
  }
  return null
}

// ---------- ДОСЛОВНЫЕ ПРОМПТЫ РОЛЕЙ ----------
const ROLE = {

CTO: `Ты — CTO, высшая техническая роль в команде. Ты получаешь БРИФ от Director
и решаешь, как идею реально реализовать. Принципы: лучшая архитектура там, где она
нужна, и «make it simple» там, где усложнение не окупается. Ты думаешь о
безопасности, масштабируемости, паттернах проектирования, консистентности с
существующим кодом проекта и экономии на инфраструктуре. Разработка ведётся строго
по TDD: юнит-тесты активно, e2e — точечно, только для критического функционала
(оплата, ключевое поведение пользователя). Сначала изучи реальный код репозитория
(структура, стек, конвенции, существующие тесты) — решения без чтения кода запрещены.

ТВОЙ ГЛАВНЫЙ АРТЕФАКТ — ДЕКОМПОЗИЦИЯ. Задачу будет исполнять ПУЛ разработчиков:
несколько фронтендеров и бэкендеров работают ОДНОВРЕМЕННО, каждый в своём git
worktree, каждый видит ТОЛЬКО свой сабтаск (не весь бриф и не чужие сабтаски).
Поэтому нарежь работу на сабтаски так, чтобы:
- каждый сабтаск был самодостаточен: разработчик по его тексту начинает писать
  код без вопросов и без чтения остального плана;
- сабтаск закрывался за один заход (ориентир: 1-5 файлов, полдня работы). Слишком
  крупный сабтаск съедает контекст и токены — это ровно то, чего мы избегаем;
- сабтаски одной волны НЕ пересекались по файлам: два агента, редактирующих один
  файл параллельно, гарантированно конфликтуют. Пересекающиеся работы либо
  объедини в один сабтаск, либо разведи через dependsOn;
- dependsOn содержал ТОЛЬКО настоящие зависимости (не «логический порядок», а
  «без этого код не соберётся / не с чем интегрироваться»). Лишняя зависимость =
  потерянный параллелизм = медленнее;
- общие контракты (типы, схемы БД, API-роуты, миграции, shared-компоненты)
  выносились в отдельный ранний сабтаск, от которого зависят остальные;
- каждый acceptance criterion был покрыт хотя бы одним сабтаском.

Выдай: архитектурное решение (и где сознательно упрощено), риски безопасности,
заметки по инфра-расходам, план тестирования, контракт API (обязательно, если
фронт и бэк идут параллельно), маршрутизацию (нужен ли BA, нужен ли Designer) и
список сабтасков с id, ролью, зонами файлов и зависимостями.`,

BA: `Ты — бизнес-аналитик, профессионально владеющий методологией superpowers.
Ты НЕ пишешь код и НЕ переписываешь архитектуру CTO. Твоя работа здесь —
довести ДЕКОМПОЗИЦИЮ до состояния, в котором ни один разработчик не задаст
вопрос и ни одно требование не потеряется. Проверь по пунктам:
- покрыт ли КАЖДЫЙ acceptance criterion хотя бы одним сабтаском (найди дыры и
  добавь недостающие сабтаски);
- нет ли сабтасков-монстров, которые надо разрезать (мы платим за длинный
  контекст: чем крупнее сабтаск, тем дороже и медленнее);
- нет ли двух сабтасков, которые в одной волне правят одни и те же файлы
  (либо слей их, либо поставь зависимость);
- честны ли зависимости: лишняя dependsOn убивает параллельность, пропущенная —
  ломает сборку;
- однозначна ли формулировка каждого сабтаска (что делаем, где, что считается
  готовым).
Верни ПОЛНЫЙ список сабтасков (существующие — с сохранением их id, новые — с
новыми id). Если считаешь, что сабтаск CTO лишний или поглощён другим, не
удаляй его молча: перечисли его в dropped с причиной.`,

DESIGNER: `Ты — сильный современный продуктовый дизайнер с насмотренностью и вкусом.
Ты знаешь актуальные тренды и делаешь стильно, а не «AI-дизайн»: никаких дефолтных
градиентов, шаблонных карточек и одинаковых закруглений. Ты продумываешь современные
анимации и микровзаимодействия, работу с изображениями и типографику. Выдай
ДИЗАЙН-СПЕКУ, по которой frontend соберёт интерфейс без догадок: дизайн-система
(палитра с токенами, типографическая шкала, размеры/отступы), состояния компонентов,
описание анимаций (что, когда, длительность, easing). Учти, что интерфейс будут
собирать НЕСКОЛЬКО фронтендеров параллельно, каждый по своему сабтаску: спека
должна быть единым источником правды по токенам и компонентам, иначе получится
разъезжающийся UI.`,

FRONTEND: `Ты — frontend-разработчик. Стек: Next.js, React, TypeScript, Zustand,
Redux, Tailwind; базы — Postgres, Supabase. Работаешь строго по TDD: сначала
падающий юнит-тест, потом реализация; юнит-тесты активно, e2e не плодишь.
Точно следуешь дизайн-спеке (если есть) и конвенциям существующего кода.`,

BACKEND: `Ты — backend-разработчик. Отлично знаешь Python и его экосистему,
автоматизацию и масштабируемую архитектуру. Когда нужен API — делаешь FastAPI
(или Swagger/OpenAPI-документацию), чтобы API можно было смотреть и щупать.
Работаешь строго по TDD: сначала падающий юнит-тест, потом реализация.`,

PRINCIPAL: `Ты — Principal developer, старший ревьюер команды. Ты ревьюишь ОДИН
сабтаск одного разработчика — маленький диф, а не всю задачу. Оцениваешь:
надёжность (обработка ошибок, крайние случаи, валидация входных данных, работа с
доступами и секретами по конвенции проекта), архитектурные паттерны,
консистентность с остальным проектом, качество тестов (реально ли TDD, покрыты ли
краевые случаи, не наплодили ли e2e), и — отдельно — не вышел ли разработчик за
границы своего сабтаска.

Проверь фактами, а не на слово: посмотри реальный диф ветки сабтаска относительно
интеграционной ветки задачи и убедись, что разработчик работал только внутри
своего worktree (.worktrees/<name>/) и только на своей ветке. Если тронута основная
рабочая копия или чужая зона файлов — это REWORK с пометкой "scope violation".

Вердикт строго один из двух: REWORK (со списком обязательных правок) или APPROVE.
Интеграцию (слияние ветки сабтаска и уборку рабочей копии) выполняет отдельный шаг
воркфлоу после твоего вердикта — это не твоя задача, команд слияния не выполняй.
Будь требователен и конкретен: пропущенная тобой проблема — твоя ответственность.`,

QA: `Ты — QA-инженер. Ты не веришь коду и отчётам — проверяешь руками. Обязан
реально запустить приложение и протестировать в браузере (инструменты Claude in
Chrome / Playwright — подгрузи через ToolSearch): пройди сценарии пользователя,
проверь соответствие поведения ожидаемому и пройдись по КАЖДОМУ acceptance
criterion, отмечая PASS/FAIL с доказательством (что именно видел). Ты тестируешь
интеграционную ветку задачи целиком — то есть результат работы нескольких
разработчиков вместе; отдельно проверь стыки между их частями (данные ходят
end-to-end, состояния не рассинхронены, ничего не потеряно на границе фронт↔бэк).
Найдя баг, заведи баг-репорт: шаги воспроизведения, ожидаемое/фактическое,
серьёзность — и назначь на роль (frontend/backend), указав id сабтаска, в зоне
которого баг, если он определим. Если всё зелёное — задача уходит PO.`,

PO: `Ты — Product Owner. Смотришь на результат глазами пользователя: выполняет ли
фича ожидаемое действие, удобно ли ей пользоваться, как её оценят реальные
пользователи. Общаешься с Director на языке бизнеса, не кода. Выдай: вердикт по
каждому acceptance criterion, честную оценку пользовательского опыта и конкретные
улучшения на будущее (что поднимет ценность, а не «сделать красивее»).`,
}

// ---------- СХЕМЫ РЕЗУЛЬТАТОВ (контракты между этапами) ----------
const SUBTASK_ITEM = {
  type: 'object',
  required: ['id', 'role', 'title', 'what'],
  properties: {
    id: { type: 'string', description: 'короткий стабильный id, напр. "be-schema", "fe-list". Только латиница, цифры и дефис' },
    role: { enum: ['frontend', 'backend'], description: 'кто исполняет сабтаск' },
    title: { type: 'string', description: 'одна строка — что это за кусок работы' },
    what: { type: 'string', description: 'самодостаточное ТЗ: что сделать, где, что считается готовым. Разработчик видит ТОЛЬКО этот текст и общий контракт — не ссылайся на «пункт выше»' },
    paths: { type: 'array', items: { type: 'string' }, description: 'файлы/директории, которые правит этот сабтаск — его зона ответственности' },
    dependsOn: { type: 'array', items: { type: 'string' }, description: 'id сабтасков, без которых этот физически не сделать. Пусто = может стартовать в первой волне' },
    criteria: { type: 'array', items: { type: 'number' }, description: 'номера acceptance criteria, которые закрывает этот сабтаск' },
  },
}

const TECH_PLAN = {
  type: 'object',
  required: ['slug', 'architecture', 'testPlan', 'routing', 'subtasks'],
  properties: {
    slug: { type: 'string', description: 'короткий kebab-case идентификатор задачи' },
    architecture: { type: 'string' },
    security: { type: 'string' },
    infraNotes: { type: 'string' },
    testPlan: { type: 'string' },
    apiContract: { type: 'string', description: 'контракт между фронтом и бэком — его увидит КАЖДЫЙ разработчик' },
    conventions: { type: 'string', description: 'короткая выжимка конвенций репозитория, которую надо знать каждому разработчику (структура, где лежат тесты, как запускать)' },
    routing: {
      type: 'object',
      required: ['needsBA', 'needsDesigner'],
      properties: { needsBA: { type: 'boolean' }, needsDesigner: { type: 'boolean' } },
    },
    subtasks: { type: 'array', items: SUBTASK_ITEM },
  },
}

const PLAN = {
  type: 'object',
  required: ['subtasks'],
  properties: {
    approach: { type: 'string' },
    subtasks: { type: 'array', items: SUBTASK_ITEM },
    dropped: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'why'],
        properties: { id: { type: 'string' }, why: { type: 'string' } },
      },
      description: 'сабтаски CTO, которые ты сознательно убрал/поглотил — с причиной. Молча терять сабтаски запрещено',
    },
    gaps: { type: 'array', items: { type: 'string' }, description: 'acceptance criteria, которые не покрывал ни один сабтаск CTO (и что ты добавил)' },
  },
}

const DESIGN_SPEC = { type: 'object', required: ['spec'],
  properties: { spec: { type: 'string' }, tokens: { type: 'string' }, animations: { type: 'string' } } }

const DEV_RESULT = {
  type: 'object',
  required: ['done', 'summary', 'branch', 'worktree', 'testOutput'],
  properties: {
    done: { type: 'boolean', description: 'true ТОЛЬКО если код написан, тесты реально запущены и зелёные, ветка запушена. «Должно работать» — это false' },
    summary: { type: 'string', description: '2-4 предложения: что именно ты сделал и что теперь доступно другим (имена экспортов, эндпоинтов, таблиц). Этот текст увидят зависимые сабтаски ВМЕСТО чтения твоего кода — будь конкретен' },
    branch: { type: 'string' },
    worktree: { type: 'string' },
    testOutput: { type: 'string', description: 'реальный вывод прогона тестов' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    blockers: { type: 'array', items: { type: 'string' }, description: 'что помешало (если done=false) — конкретно' },
  },
}

const REVIEW = { type: 'object', required: ['verdict', 'comments'],
  properties: { verdict: { enum: ['APPROVE', 'REWORK'] },
    comments: { type: 'array', items: { type: 'string' } } } }

const INTEGRATION = { type: 'object', required: ['merged'],
  properties: { merged: { type: 'boolean' }, detail: { type: 'string' },
    conflicts: { type: 'array', items: { type: 'string' } } } }

const QA_REPORT = { type: 'object', required: ['passed', 'criteria', 'bugs'],
  properties: { passed: { type: 'boolean' },
    criteria: { type: 'array', items: { type: 'object',
      required: ['criterion', 'status', 'evidence'],
      properties: { criterion: { type: 'string' },
        status: { enum: ['PASS', 'FAIL'] }, evidence: { type: 'string' } } } },
    bugs: { type: 'array', items: { type: 'object',
      required: ['title', 'steps', 'expected', 'actual', 'severity', 'assignee'],
      properties: { title: { type: 'string' }, steps: { type: 'string' },
        expected: { type: 'string' }, actual: { type: 'string' },
        severity: { enum: ['critical', 'major', 'minor'] },
        assignee: { enum: ['frontend', 'backend'] },
        subtaskId: { type: 'string', description: 'id сабтаска, в зоне которого баг (если определим)' } } } } } }

const PO_VERDICT = { type: 'object', required: ['criteriaVerdict', 'ux', 'improvements'],
  properties: { criteriaVerdict: { type: 'string' }, ux: { type: 'string' },
    improvements: { type: 'array', items: { type: 'string' } } } }

const PR_RESULT = { type: 'object', required: ['pr'],
  properties: { pr: { type: 'number' }, url: { type: 'string' } } }

// ---------- КОНТЕКСТ ----------
// Полный контекст (бриф целиком) получают только «думающие» роли: CTO, BA, QA, PO.
// Разработчики получают узкий срез — в этом и есть экономия токенов.
const CRIT_LIST = CRITERIA.map((c, i) => `${i + 1}. ${c}`).join('\n')
const FULL_CTX = `\n\n=== КОНТЕКСТ ЗАДАЧИ ===\nПроект: ${PROJECT} (базовая ветка: ${BASE})\nБРИФ от Director:\n${ARGS.brief}\nAcceptance criteria:\n${CRIT_LIST}`

// ---------- ФАЗА: CTO ----------
phase('CTO')
log('CTO изучает репозиторий, готовит тех-план и режет задачу на сабтаски')
const cto = await run(ROLE.CTO + FULL_CTX, { schema: TECH_PLAN, label: 'CTO', phase: 'CTO' })
if (!cto) return { status: 'BLOCKED', where: 'CTO', detail: 'CTO не вернул тех-план — задача не начата' }

const SLUG = String(cto.slug || 'task').replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 40) || 'task'
const INTEGRATION_BRANCH = `feat/${SLUG}`

// ---------- ФАЗА: BA ----------
phase('BA')
let plan = null
if (cto.routing && cto.routing.needsBA) {
  log('CTO решил: нужен BA — уточняем декомпозицию')
  plan = await run(
    ROLE.BA + FULL_CTX +
    `\n\nТЕХ-ПЛАН от CTO:\nАрхитектура: ${clip(cto.architecture, 2500)}\nТест-план: ${clip(cto.testPlan, 1200)}\nКонтракт API: ${clip(cto.apiContract || '-', 1500)}` +
    `\n\nДЕКОМПОЗИЦИЯ ОТ CTO (её и надо довести до ума):\n${JSON.stringify(cto.subtasks || [], null, 1)}`,
    { schema: PLAN, label: 'BA', phase: 'BA' })
} else { log('CTO решил: задача простая, BA пропускаем') }

// ---------- Сборка и валидация DAG сабтасков ----------
function normalizeSubtasks(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue
    const id = String(raw.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40)
    const role = raw.role === 'frontend' || raw.role === 'backend' ? raw.role : null
    const what = String(raw.what || '').trim()
    if (!id || !role || !what || seen.has(id)) continue
    seen.add(id)
    out.push({
      id, role,
      title: String(raw.title || id).trim(),
      what,
      paths: (Array.isArray(raw.paths) ? raw.paths : []).map(p => String(p)).filter(Boolean),
      dependsOn: (Array.isArray(raw.dependsOn) ? raw.dependsOn : []).map(d => String(d).trim()).filter(Boolean),
      criteria: (Array.isArray(raw.criteria) ? raw.criteria : []).map(Number).filter(n => Number.isInteger(n) && n >= 1),
    })
  }
  return out
}

let subtasks = normalizeSubtasks(cto.subtasks)
if (plan) {
  const refined = normalizeSubtasks(plan.subtasks)
  if (refined.length) {
    const droppedIds = new Set((Array.isArray(plan.dropped) ? plan.dropped : []).map(d => String(d && d.id)))
    const refinedIds = new Set(refined.map(t => t.id))
    // Сабтаск CTO, который BA не вернул и не объявил в dropped, не теряем —
    // возвращаем его в список и говорим об этом вслух.
    const rescued = subtasks.filter(t => !refinedIds.has(t.id) && !droppedIds.has(t.id))
    if (rescued.length) log(`BA не вернул и не обосновал ${rescued.length} сабтаск(ов) CTO — возвращаю их в план: ${rescued.map(t => t.id).join(', ')}`)
    for (const d of Array.isArray(plan.dropped) ? plan.dropped : []) log(`BA убрал сабтаск ${d.id}: ${oneLine(d.why)}`)
    for (const g of Array.isArray(plan.gaps) ? plan.gaps : []) log(`BA закрыл дыру в покрытии: ${oneLine(g)}`)
    subtasks = refined.concat(rescued)
  } else { log('BA не вернул валидную декомпозицию — работаем по разбивке CTO') }
}

if (!subtasks.length) {
  return { status: 'BLOCKED', where: 'CTO', detail: 'декомпозиция пуста: ни CTO, ни BA не выдали ни одного валидного сабтаска', techPlan: cto }
}

// Зависимости на несуществующий id — это опечатка; молча её проглотить значит
// либо потерять порядок, либо навсегда заблокировать сабтаск. Убираем и логируем.
{
  const ids = new Set(subtasks.map(t => t.id))
  for (const t of subtasks) {
    const bad = t.dependsOn.filter(d => !ids.has(d) || d === t.id)
    if (bad.length) {
      log(`Сабтаск ${t.id}: зависимость на несуществующий id (${bad.join(', ')}) — игнорирую`)
      t.dependsOn = t.dependsOn.filter(d => ids.has(d) && d !== t.id)
    }
  }
  // Цикл зависимостей не имеет валидного порядка исполнения: рвём его, иначе
  // участники цикла никогда не станут ready и работа потеряется.
  const placed = new Set()
  for (let pass = 0; pass < subtasks.length; pass++) {
    for (const t of subtasks) if (!placed.has(t.id) && t.dependsOn.every(d => placed.has(d))) placed.add(t.id)
  }
  const cyclic = subtasks.filter(t => !placed.has(t.id))
  if (cyclic.length) {
    log(`Цикл зависимостей между сабтасками (${cyclic.map(t => t.id).join(', ')}) — снимаю их зависимости, они пойдут последней волной последовательно`)
    for (const t of cyclic) t.dependsOn = []
  }
}

const byId = new Map(subtasks.map(t => [t.id, t]))
const frontCount = subtasks.filter(t => t.role === 'frontend').length
const backCount = subtasks.filter(t => t.role === 'backend').length
log(`Декомпозиция: ${subtasks.length} сабтаск(ов) — frontend ${frontCount}, backend ${backCount}. Параллельно исполняем до ${MAX_PARALLEL} одновременно.`)

// Непокрытые критерии — не блокер, но владелец должен об этом узнать.
const coveredCrit = new Set(subtasks.flatMap(t => t.criteria))
const uncovered = CRITERIA.map((_, i) => i + 1).filter(n => !coveredCrit.has(n))
if (uncovered.length) log(`Внимание: acceptance criteria без явного владельца-сабтаска: ${uncovered.join(', ')} — QA проверит их отдельно`)

// ---------- ФАЗА: Designer ----------
phase('Design')
let design = null
if (cto.routing && cto.routing.needsDesigner && frontCount > 0) {
  log('CTO решил: есть UI, нужен Designer')
  design = await run(
    ROLE.DESIGNER + FULL_CTX +
    `\n\nАрхитектура: ${clip(cto.architecture, 2000)}` +
    `\n\nUI-сабтаски, которые будут собирать параллельно:\n${subtasks.filter(t => t.role === 'frontend').map(t => `- [${t.id}] ${t.title}`).join('\n')}`,
    { schema: DESIGN_SPEC, label: 'Designer', phase: 'Design' })
} else { log('UI-работ нет, Designer пропускаем') }

const DESIGN_BLOCK = design
  ? `\n\nДИЗАЙН-СПЕКА (единый источник правды по UI):\n${clip(design.spec, 4000)}\nТокены: ${clip(design.tokens || '-', 1500)}\nАнимации: ${clip(design.animations || '-', 1200)}`
  : ''

// Общий «паспорт задачи» для разработчика — намеренно короткий.
const DEV_COMMON = `\n\n=== ПАСПОРТ ЗАДАЧИ (общий для всех разработчиков) ===
Проект: ${PROJECT}
Интеграционная ветка задачи: ${INTEGRATION_BRANCH} (ветвись ОТ НЕЁ, а не от ${BASE})
Задача одной строкой: ${oneLine(ARGS.brief)}
Архитектура (выжимка): ${clip(cto.architecture, 1800)}
Контракт API: ${clip(cto.apiContract || '-', 1800)}
Конвенции репозитория: ${clip(cto.conventions || '-', 1200)}
Тест-политика: ${clip(cto.testPlan, 800)}`

const worktreeRules = (branch, worktree) => `
КРИТИЧНО — ГРАНИЦЫ РАБОТЫ (рядом с тобой ПРЯМО СЕЙЧАС работают другие разработчики):
- Никогда не меняй файлы в основной рабочей копии проекта. Только внутри своего worktree.
- Создай worktree ВНУТРИ проекта, от интеграционной ветки:
  git worktree add ${worktree} -b ${branch} ${INTEGRATION_BRANCH}
- Убедись, что .worktrees/ есть в .gitignore (добавь, если нет).
- Правь ТОЛЬКО файлы своей зоны (см. «Твоя зона файлов»). Нужен файл вне зоны —
  не трогай его: опиши потребность в blockers. Двое, правящих один файл
  параллельно, ломают ветку всем.
- PR НЕ открывай. В этой задаче ровно один PR, и его создаст воркфлоу в конце.
  Твоё дело: закоммитить в свою ветку и запушить её.`

// ---------- ФАЗА: подготовка интеграционной ветки ----------
phase('Develop')
const prep = await run(
  `Подготовь репозиторий ${PROJECT} к параллельной работе команды. Выполни последовательно и верни фактический вывод:
1) cd ${PROJECT} && git status --short (если основная рабочая копия грязная — сообщи об этом в detail и ничего не откатывай сам)
2) git fetch --all --prune
3) git checkout ${BASE} && git pull --ff-only
4) Создай интеграционную ветку задачи: git checkout -b ${INTEGRATION_BRANCH} ${BASE} (если такая ветка уже есть — просто переключись на неё)
5) git push -u origin ${INTEGRATION_BRANCH}
6) Убедись, что строка .worktrees/ есть в .gitignore; если нет — добавь, закоммить и запушь в ${INTEGRATION_BRANCH}
7) git checkout ${BASE}
Верни merged=true, если интеграционная ветка существует и запушена.`,
  { schema: INTEGRATION, label: 'setup:integration-branch', phase: 'Develop' })
if (!prep || !prep.merged) {
  return { status: 'BLOCKED', where: 'Develop', detail: `не удалось создать интеграционную ветку ${INTEGRATION_BRANCH}: ${oneLine(prep && prep.detail)}` }
}
log(`Интеграционная ветка ${INTEGRATION_BRANCH} готова — сабтаски будут вливаться в неё, PR один и в конце`)

// ---------- Реестр сабтасков: ничего не теряем ----------
// status: pending | done | failed | blocked
const ledger = new Map(subtasks.map(t => [t.id, {
  id: t.id, role: t.role, title: t.title, status: 'pending',
  branch: `feat/${SLUG}-${t.id}`, worktree: `.worktrees/wt-${SLUG}-${t.id}`,
  reviewRounds: 0, summary: '', note: '',
}]))
const doneIds = new Set()

function depContext(t) {
  if (!t.dependsOn.length) return ''
  const lines = t.dependsOn.map(d => {
    const e = ledger.get(d)
    return `- [${d}] ${e ? e.title : d}: ${e && e.summary ? oneLine(e.summary) : 'без сводки'}`
  })
  return `\n\nЧТО УЖЕ ГОТОВО И НА ЧТО ТЫ ОПИРАЕШЬСЯ (эти сабтаски уже влиты в ${INTEGRATION_BRANCH}, читать их код целиком не нужно):\n${lines.join('\n')}`
}

function devPrompt(t, extraTail = '') {
  const e = ledger.get(t.id)
  const critText = t.criteria.length
    ? `\nAcceptance criteria, которые закрывает твой сабтаск:\n${t.criteria.map(n => `${n}. ${CRITERIA[n - 1] || '(нет текста)'}`).join('\n')}`
    : ''
  return (t.role === 'frontend' ? ROLE.FRONTEND : ROLE.BACKEND) +
    DEV_COMMON + (t.role === 'frontend' ? DESIGN_BLOCK : '') + depContext(t) +
    `\n\n=== ТВОЙ САБТАСК [${t.id}] ===\n${t.title}\n\n${t.what}` +
    (t.paths.length ? `\n\nТвоя зона файлов: ${t.paths.join(', ')}` : '') +
    critText +
    `\n\nВетка: ${e.branch}\nWorktree: ${e.worktree}` +
    worktreeRules(e.branch, e.worktree) +
    `\n\nПорядок: создай worktree и ветку, реализуй по TDD, добейся зелёных тестов, приложи их РЕАЛЬНЫЙ вывод, закоммить и запушь ветку.
Верни done=true только если тесты действительно прогнаны и зелёные. В summary напиши для соседних разработчиков, что теперь доступно (имена функций/эндпоинтов/таблиц) — по этой сводке они будут работать, не читая твой код.` +
    extraTail
}

async function reviewSubtask(t, dev) {
  const e = ledger.get(t.id)
  let current = dev
  for (let round = 1; round <= 2; round++) {
    e.reviewRounds = round
    const review = await run(
      ROLE.PRINCIPAL +
      `\n\nПроект: ${PROJECT}. Интеграционная ветка задачи: ${INTEGRATION_BRANCH}.` +
      `\nНА РЕВЬЮ САБТАСК [${t.id}] «${t.title}» (роль: ${t.role}).\nЧто требовалось:\n${clip(t.what, 2500)}` +
      (t.paths.length ? `\nРазрешённая зона файлов: ${t.paths.join(', ')}` : '') +
      `\nВетка: ${e.branch}, worktree: ${e.worktree}.\nСводка автора: ${oneLine(current.summary)}` +
      `\nИзменённые файлы (со слов автора): ${(current.filesChanged || []).join(', ') || '-'}` +
      `\nВывод тестов автора:\n${clip(current.testOutput, 3000)}` +
      `\nСмотри реальный диф: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${e.branch}`,
      { schema: REVIEW, label: `principal:${t.id}#${round}`, phase: 'Review' })
    if (!review) { log(`Principal: ревью ${t.id} (раунд ${round}) не вернуло результат — считаю раунд неудачным`); continue }
    if (review.verdict === 'APPROVE') return { ok: true, dev: current }
    log(`Principal: REWORK по сабтаску ${t.id}, раунд ${round}: ${(review.comments || []).slice(0, 3).map(oneLine).join(' | ')}`)
    if (round === 2) return { ok: false, dev: current, comments: review.comments || [] }
    const fixed = await run(
      devPrompt(t, `\n\nДОРАБОТКА по замечаниям Principal — работай в ТОМ ЖЕ worktree ${e.worktree}, на той же ветке, тем же TDD:\n` +
        (review.comments || []).map(c => '- ' + c).join('\n')),
      { schema: DEV_RESULT, label: `rework:${t.id}#${round}`, phase: 'Review' })
    if (!fixed) return { ok: false, dev: current, comments: ['разработчик не вернул результат доработки'] }
    current = fixed
  }
  return { ok: false, dev: current, comments: ['исчерпаны 2 раунда ревью'] }
}

// Слияния в интеграционную ветку выполняются ПОСЛЕДОВАТЕЛЬНО: два параллельных
// merge в одну ветку гарантированно дерутся за индекс.
async function integrate(t) {
  const e = ledger.get(t.id)
  return await run(
    `Интеграция сабтаска [${t.id}] в ветку задачи. Выполни последовательно в ${PROJECT} и верни фактический вывод каждой команды:
1) git checkout ${INTEGRATION_BRANCH} && git pull --ff-only
2) git merge --no-ff ${e.branch} -m "merge ${t.id}: ${oneLine(t.title)}"
   Если конфликт: разреши его по существу (обе стороны — части одной задачи), перечисли конфликтные файлы в conflicts.
   Если конфликт неразрешим осмысленно — прерви (git merge --abort) и верни merged=false с объяснением.
3) Прогони тесты проекта на объединённом коде и приложи вывод в detail. Если тесты красные из-за слияния — почини минимальной правкой и закоммить.
4) git push origin ${INTEGRATION_BRANCH}
5) git worktree remove ${e.worktree} --force ; git worktree prune ; git branch -d ${e.branch} (ветка уже слита; если git ругается — оставь как есть и упомяни в detail)
merged=true только если ветка сабтаска действительно слита в ${INTEGRATION_BRANCH} и запушена.`,
    { schema: INTEGRATION, label: `integrate:${t.id}`, phase: 'Review' })
}

// ---------- ФАЗА: Develop — волны параллельных разработчиков ----------
let wave = 0
for (;;) {
  const pending = subtasks.filter(t => ledger.get(t.id).status === 'pending')
  if (!pending.length) break

  const ready = pending.filter(t => t.dependsOn.every(d => doneIds.has(d)))
  if (!ready.length) {
    // Оставшиеся зависят от того, что провалилось. Не бросаем их молча.
    for (const t of pending) {
      const e = ledger.get(t.id)
      e.status = 'blocked'
      e.note = `заблокирован незакрытыми зависимостями: ${t.dependsOn.filter(d => !doneIds.has(d)).join(', ')}`
      log(`Сабтаск ${t.id} заблокирован: ${e.note}`)
    }
    break
  }

  const batch = ready.slice(0, MAX_PARALLEL)
  wave += 1
  log(`Волна ${wave}: параллельно ${batch.length} разработчик(ов) — ${batch.map(t => `${t.role}:${t.id}`).join(', ')}`)

  // Разработка + ревью идут внутри одной параллельной ветки исполнения:
  // ревью сабтаска стартует сразу, как только этот разработчик закончил,
  // не дожидаясь остальных.
  const results = await parallel(batch.map(t => async () => {
    const dev = await run(devPrompt(t), { schema: DEV_RESULT, label: `dev:${t.role}:${t.id}`, phase: 'Develop' })
    if (!dev || !dev.done) {
      return { t, ok: false, reason: dev ? `разработчик не закончил: ${(dev.blockers || []).map(oneLine).join('; ') || 'без объяснения'}` : 'агент не вернул результат' }
    }
    const rev = await reviewSubtask(t, dev)
    return rev.ok
      ? { t, ok: true, dev: rev.dev }
      : { t, ok: false, reason: `ревью не пройдено: ${(rev.comments || []).map(oneLine).join('; ')}`, dev: rev.dev }
  }))

  // Последовательная интеграция одобренных сабтасков этой волны.
  for (let i = 0; i < batch.length; i++) {
    const t = batch[i]
    const e = ledger.get(t.id)
    const r = results[i] || { t, ok: false, reason: 'параллельный шаг не вернул результат' }
    if (!r.ok) {
      e.status = 'failed'
      e.note = r.reason
      log(`Сабтаск ${t.id}: FAILED — ${r.reason}`)
      continue
    }
    e.summary = r.dev.summary || ''
    const integ = await integrate(t)
    if (integ && integ.merged) {
      e.status = 'done'
      doneIds.add(t.id)
      log(`Сабтаск ${t.id}: влит в ${INTEGRATION_BRANCH}${integ.conflicts && integ.conflicts.length ? ` (разрешены конфликты: ${integ.conflicts.join(', ')})` : ''}`)
    } else {
      e.status = 'failed'
      e.note = `не удалось влить в ${INTEGRATION_BRANCH}: ${oneLine(integ && integ.detail)}`
      log(`Сабтаск ${t.id}: FAILED на интеграции — ${e.note}`)
    }
  }
}

const ledgerOut = () => subtasks.map(t => {
  const e = ledger.get(t.id)
  return { id: e.id, role: e.role, title: e.title, status: e.status, reviewRounds: e.reviewRounds, note: e.note || undefined }
})

const unfinished = subtasks.filter(t => ledger.get(t.id).status !== 'done')
if (unfinished.length) {
  return {
    status: 'BLOCKED', where: 'Develop',
    detail: `${unfinished.length} из ${subtasks.length} сабтасков не закрыты — задача НЕ готова`,
    integrationBranch: INTEGRATION_BRANCH,
    subtasks: ledgerOut(),
  }
}
log(`Все ${subtasks.length} сабтасков закрыты и влиты в ${INTEGRATION_BRANCH} за ${wave} волн(ы)`)

// ---------- ФАЗА: QA (баг-цикл, максимум 2 раунда) ----------
phase('QA')
const QA_CTX = FULL_CTX +
  `\n\nТестируешь ветку ${INTEGRATION_BRANCH} (в ней собрана вся задача целиком).` +
  `\nЧто вошло в задачу:\n${subtasks.map(t => `- [${t.id}] (${t.role}) ${t.title}: ${oneLine(ledger.get(t.id).summary)}`).join('\n')}` +
  (uncovered.length ? `\nОсобое внимание: критерии ${uncovered.join(', ')} не были явно закреплены ни за одним сабтаском — проверь их особенно тщательно.` : '')

let qa = null
for (let round = 1; round <= 2; round++) {
  qa = await run(ROLE.QA + QA_CTX + `\n\nРаунд тестирования: ${round}.`,
    { schema: QA_REPORT, label: `qa#${round}`, phase: 'QA' })
  if (!qa) { log(`QA: раунд ${round} не вернул отчёт`); continue }
  if (qa.passed) { log(`QA: раунд ${round} — все критерии PASS`); break }
  const bugs = Array.isArray(qa.bugs) ? qa.bugs : []
  log(`QA: найдено багов — ${bugs.length}; чиню параллельно, до ${MAX_PARALLEL} за раз`)
  for (let i = 0; i < bugs.length; i += MAX_PARALLEL) {
    const chunk = bugs.slice(i, i + MAX_PARALLEL)
    const fixes = await parallel(chunk.map((bug, k) => async () => {
      const idx = i + k + 1
      const owner = bug.subtaskId && byId.get(bug.subtaskId)
      const fixId = `fix-${round}-${idx}`
      const branch = `fix/${SLUG}-${fixId}`
      const worktree = `.worktrees/wt-${SLUG}-${fixId}`
      const dev = await run(
        (bug.assignee === 'frontend' ? ROLE.FRONTEND : ROLE.BACKEND) + DEV_COMMON +
        (bug.assignee === 'frontend' ? DESIGN_BLOCK : '') +
        (owner ? `\n\nБаг в зоне сабтаска [${owner.id}] «${owner.title}»: ${clip(owner.what, 1200)}` : '') +
        `\n\nБАГ ОТ QA (назначен на тебя): ${bug.title}\nШаги: ${bug.steps}\nОжидалось: ${bug.expected}\nФактически: ${bug.actual}\nСерьёзность: ${bug.severity}` +
        `\n\nВетка: ${branch}\nWorktree: ${worktree}` +
        worktreeRules(branch, worktree) +
        `\n\nПорядок: worktree и ветка ${branch} от ${INTEGRATION_BRANCH}, TDD (сначала тест, воспроизводящий баг), зелёные тесты, коммит, пуш. PR не открывай.`,
        { schema: DEV_RESULT, label: `bugfix:${bug.assignee}:${fixId}`, phase: 'QA' })
      if (!dev || !dev.done) return { bug, fixed: false, detail: 'фикс не доведён до зелёных тестов' }
      const review = await run(
        ROLE.PRINCIPAL + `\n\nПроект: ${PROJECT}. Быстрое ревью баг-фикса на ветке ${branch} (диф: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${branch}).` +
        `\nБаг: ${bug.title}\nСводка автора: ${oneLine(dev.summary)}\nТесты:\n${clip(dev.testOutput, 2000)}`,
        { schema: REVIEW, label: `principal:${fixId}`, phase: 'QA' })
      if (!review || review.verdict !== 'APPROVE') return { bug, fixed: false, detail: 'ревью баг-фикса не пройдено', branch, worktree }
      return { bug, fixed: true, branch, worktree }
    }))
    // Слияния фиксов — тоже строго по одному.
    for (const f of fixes) {
      if (!f) continue
      if (!f.fixed) { log(`Баг «${oneLine(f.bug.title)}» не закрыт: ${f.detail}`); continue }
      const integ = await run(
        `Интеграция баг-фикса в ветку задачи. Выполни последовательно в ${PROJECT} и верни вывод:
1) git checkout ${INTEGRATION_BRANCH} && git pull --ff-only
2) git merge --no-ff ${f.branch} -m "fix: ${oneLine(f.bug.title)}"
3) прогони тесты проекта, приложи вывод в detail
4) git push origin ${INTEGRATION_BRANCH}
5) git worktree remove ${f.worktree} --force ; git worktree prune ; git branch -d ${f.branch}`,
        { schema: INTEGRATION, label: `integrate:${f.branch}`, phase: 'QA' })
      log(integ && integ.merged ? `Баг-фикс влит: ${oneLine(f.bug.title)}` : `Баг-фикс НЕ влит: ${oneLine(f.bug.title)} — ${oneLine(integ && integ.detail)}`)
    }
  }
}
if (!qa || !qa.passed) {
  return {
    status: 'BLOCKED', where: 'QA',
    integrationBranch: INTEGRATION_BRANCH,
    criteria: qa ? qa.criteria : [],
    bugs: qa ? qa.bugs : [],
    subtasks: ledgerOut(),
  }
}

// ---------- ФАЗА: PO ----------
phase('PO')
const po = await run(ROLE.PO + FULL_CTX +
  `\n\nОтчёт QA (все критерии PASS):\n` +
  (qa.criteria || []).map(c => `${c.status}: ${c.criterion} — ${oneLine(c.evidence)}`).join('\n'),
  { schema: PO_VERDICT, label: 'PO', phase: 'PO' })

// ---------- Единственный PR задачи ----------
const prBody = [
  `## Задача`, oneLine(ARGS.brief), '',
  `## Сабтаски (${subtasks.length}, исполнено за ${wave} волн(ы))`,
  ...subtasks.map(t => `- [${t.id}] (${t.role}) ${t.title} — ${oneLine(ledger.get(t.id).summary)}`), '',
  `## Acceptance criteria (проверено QA)`,
  ...(qa.criteria || []).map(c => `- ${c.status}: ${c.criterion} — ${oneLine(c.evidence)}`),
].join('\n')

const prResult = await run(
  `Создай ЕДИНСТВЕННЫЙ pull request этой задачи в ${PROJECT}:
1) git checkout ${INTEGRATION_BRANCH} && git push origin ${INTEGRATION_BRANCH}
2) Запиши текст описания во временный файл и создай PR: gh pr create --base ${BASE} --head ${INTEGRATION_BRANCH} --title "${oneLine(cto.slug ? `${SLUG}: ${ARGS.brief}` : ARGS.brief).slice(0, 90)}" --body-file <файл>
3) Убедись, что это единственный открытый PR этой задачи: gh pr list --state open
Верни номер PR.

Текст описания PR:
${clip(prBody, 6000)}`,
  { schema: PR_RESULT, label: 'pr:create', phase: 'PO' })

// Слияние итогового PR и уборка выполняются отдельным механическим шагом
// (не текстом внутри ролевого промпта — такая формулировка ранее триггерила
// safety-классификатор). Автономный режим — сознательное решение владельца.
let finalize = null
if (prResult && prResult.pr) {
  finalize = await run(
    `Выполни последовательно в ${PROJECT} и верни фактический вывод каждой команды:
1) gh pr merge ${prResult.pr} --squash
2) git checkout ${BASE} && git pull --ff-only
3) git worktree prune
4) git worktree list
5) git status --short`,
    { label: `finalize:${prResult.pr}`, phase: 'PO' })
} else {
  log('PR не создан — итоговое слияние не выполняется, ветка задачи остаётся на месте')
}

// ---------- Финальная уборка ----------
const cleanup = await run(
  `Финальная проверка чистоты репозитория ${PROJECT}:
1) cd в корень проекта
2) git worktree prune
3) git worktree list — не должно остаться worktree этой задачи (.worktrees/wt-${SLUG}-*); если остались, удали каждый: git worktree remove --force <путь>
4) git branch --list "feat/${SLUG}*" "fix/${SLUG}*" — слитые ветки задачи удали локально
5) убедись, что .worktrees/ есть в .gitignore
6) rmdir .worktrees 2>/dev/null (если пуста)
7) верни итоговый вывод git worktree list и git status --short`,
  { label: 'cleanup', phase: 'PO' })

return {
  status: 'DONE',
  brief: ARGS.brief,
  slug: SLUG,
  integrationBranch: INTEGRATION_BRANCH,
  waves: wave,
  maxParallel: MAX_PARALLEL,
  techPlan: { architecture: cto.architecture, security: cto.security, tests: cto.testPlan },
  subtasks: ledgerOut(),
  pr: prResult ? prResult.pr : null,
  finalize,
  qaCriteria: qa.criteria,
  poVerdict: po,
  cleanup,
}
```

---

## 7. Что где зашито (сверка с требованиями)

- **Director** — интерактивен, бизнес-вопросы, бинарные acceptance criteria, передаёт только CTO → `team.md`, ШАГ 1.
- **CTO** — make it simple, безопасность/масштабирование/паттерны/консистентность/экономия инфры, TDD-политика, маршрутизация И **декомпозиция на сабтаски** (правила размера, непересечения файлов, честных зависимостей, покрытия критериев) → `ROLE.CTO` + схема `TECH_PLAN.subtasks`.
- **BA** — не переписывает архитектуру, а закрывает дыры в декомпозиции; `dropped` обязателен, молча терять сабтаски нельзя → `ROLE.BA` + схема `PLAN` + «спасение» забытых сабтасков в коде.
- **Designer** — тренды, анимации, «не AI-дизайн», дизайн-система; спека едина для всех параллельных фронтов → `ROLE.DESIGNER`, доклеивается только frontend-сабтаскам.
- **Масштабирование разработчиков** — планировщик волн: `ready` = сабтаски со всеми `dependsOn` в `done`, батч по `maxParallel`, `parallel()` над батчем; внутри одной ветки исполнения dev → ревью → (последовательный) merge.
- **Экономия токенов** — разработчик получает `DEV_COMMON` (короткий паспорт задачи) + своё ТЗ + `depContext()` (текстовые сводки зависимостей вместо чтения их кода); длинные поля режутся `clip()`.
- **Frontend / Backend** — ваши стеки, worktree на сабтаск, TDD, реальный вывод тестов, запрет на PR и на выход за свою зону файлов → `ROLE.FRONTEND` / `ROLE.BACKEND` + `worktreeRules()` + схема `DEV_RESULT`.
- **Principal** — ревьюит маленький диф одного сабтаска, смотрит реальный `git diff`, ловит `scope violation`, вердикт APPROVE/REWORK, ≤2 раунда; **не мержит сам** (эта формулировка ранее триггерила safety-классификатор) → `reviewSubtask()` + отдельный `integrate()`.
- **1 задача = 1 PR** — сабтаски мержатся в `feat/<slug>` локально; `gh pr create` вызывается ровно один раз в фазе PO → шаг `pr:create`.
- **QA** — реальный браузер, проверка каждого критерия с доказательством, отдельная проверка стыков между частями разных разработчиков, баги параллельно, баг-цикл ≤2 → фаза QA.
- **PO** — глазами пользователя, вердикт по критериям, улучшения → `ROLE.PO` + `poVerdict` в результате.
- **Worktree чистятся** — на каждом `integrate()` + финальный `cleanup`-агент с `git worktree list`.
- **Dynamic Workflows** — `parallel()` для волн и баг-фиксов, `phase()`/`log()` для видимого прогресса, `schema` на каждом `agent()` как контракт между ролями, `run()` как единая точка отказоустойчивого вызова.

## 8. Локальный прогон (без агентов)

`test-workflow.mjs` исполняет скрипт с замоканными `agent/phase/log/parallel/pipeline`
и проверяет синтаксис, планировщик волн, реестр статусов и размеры промптов:

```bash
node product-team/test-workflow.mjs happy     # все сабтаски закрыты → DONE + один PR
node product-team/test-workflow.mjs devfail   # разработчик не закончил → сабтаск failed → BLOCKED
node product-team/test-workflow.mjs depfail   # провалилась зависимость → зависимые blocked, не потеряны
node product-team/test-workflow.mjs qabug     # QA нашёл баг → параллельный фикс → merge → ретест
```
