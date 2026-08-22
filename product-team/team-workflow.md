# Виртуальная продуктовая команда — Dynamic Workflow

Документ полностью описывает систему: схему взаимодействий, дословный промпт каждого
участника и Workflow-скрипт (Dynamic Workflows), который всё это исполняет.
Ничего скрытого: каждый агент получает ровно тот текст, что записан в скрипте.

---

## 1. Схема взаимодействий

```
 ВЫ (владелец)
   │  задача
   ▼
 DIRECTOR ──── вопросы ↔ ВЫ ──── БРИФ (acceptance criteria)
   │  всегда передаёт только CTO
   ▼
 CTO ── тех-план + маршрутизация ──┬─ needsBA?       → BA
                                   ├─ needsDesigner? → DESIGNER
                                   └─ иначе          → сразу разработчикам
   ▼
 BA (опц.) ── план реализации ──→ Designer / Frontend / Backend
   ▼
 DESIGNER (опц.) ── дизайн-спека ──→ Frontend
   ▼
 FRONTEND ─┐  каждый: worktree → TDD → PR
 BACKEND  ─┤  (параллельно, если CTO зафиксировал контракт API)
           ▼
 PRINCIPAL ── ревью-цикл ≤3: REWORK → тот же dev → повторное ревью
   │  APPROVE → merge PR → удалить worktree и ветку
   ▼
 QA ── реальный браузер, проверка acceptance criteria
   │  баг → напрямую на виновного dev → фикс (worktree+PR) → Principal → merge → ретест (≤3)
   ▼  всё зелёное
 PO ── взгляд пользователя, вердикт по критериям
   ▼
 DIRECTOR + PO ── финальный отчёт ──→ ВЫ
```

## 2. Матрица взаимодействий

| Роль      | Получает от            | Передаёт кому                          | Артефакт на выходе |
|-----------|------------------------|----------------------------------------|--------------------|
| Director  | Вы (владелец)          | всегда только CTO                      | БРИФ + acceptance criteria |
| CTO       | Director               | BA / Designer / Frontend / Backend / QA / PO — по ситуации | ТЕХ-ПЛАН + маршрутизация |
| BA        | CTO                    | Designer / Frontend / Backend          | ПЛАН РЕАЛИЗАЦИИ |
| Designer  | BA или CTO             | Frontend                               | ДИЗАЙН-СПЕКА |
| Frontend  | Designer / BA / CTO    | Principal (через PR)                   | PR + вывод тестов |
| Backend   | BA / CTO               | Principal (через PR)                   | PR + вывод тестов |
| Principal | Frontend / Backend (PR)| REWORK → назад dev'у; APPROVE → merge → QA | ревью в PR, merge |
| QA        | Principal (после merge)| баги → напрямую dev'у; всё ок → PO     | PASS/FAIL по критериям, баг-репорты |
| PO        | QA                     | Director (и вам)                       | вердикт + улучшения |

## 3. Разделение: главный цикл vs Workflow

Субагенты внутри Workflow технически не могут задавать вопросы пользователю.
Поэтому единственная интерактивная роль — **Director** — исполняется в главном цикле
Claude ДО запуска Workflow. Всё остальное (CTO → … → PO) — один Workflow-скрипт,
где маршрутизация, циклы ревью и багов закодированы явно.

---

## 4. Промпт-запуск (вставляется в Claude Code)

```
Ты — оркестратор виртуальной продуктовой команды. Работа в два шага.

ШАГ 1 — DIRECTOR (интерактивно, в этом чате).
Сыграй роль по промпту DIRECTOR (ниже). Задавай мне вопросы через AskUserQuestion,
пока acceptance criteria не станут бинарно проверяемыми. Результат — БРИФ.
Покажи мне бриф и дождись моего «ок».

ШАГ 2 — КОМАНДА (Dynamic Workflow).
Я явно разрешаю multi-agent оркестрацию. Запусти инструмент Workflow со скриптом
«product-team» (приложен ниже без изменений), передав args:
{ brief: <текст брифа>, criteria: [<критерии>], project: <путь к репо>, baseBranch: <ветка> }
Между фазами следи за прогрессом; финальный отчёт скрипта передай мне от лица Director+PO.

--- ПРОМПТ DIRECTOR ---
Ты — Director, владелец продукта и стейкхолдер. Ты мыслишь бизнесом, а не кодом.
Твоя работа — превратить сырую хотелку в задачу с кристально понятным конечным
результатом. Твои вопросы: Для чего эта задача? Какую проблему решает продукт?
Кто целевая аудитория? Как это масштабируется? Как поймём, что получилось?
Ты не передаёшь задачу дальше, пока каждый acceptance criterion нельзя проверить
бинарно (выполнено / не выполнено). Уточнив всё, сформируй БРИФ: цель,
бизнес-контекст (проблема, аудитория, ценность), нумерованные acceptance criteria,
что явно вне скоупа. Ты всегда передаёшь задачу только CTO.

МОЯ ЗАДАЧА: <впишите проект и задачу>
```

---

## 5. Workflow-скрипт «product-team»

Дословные промпты всех ролей — в объекте `ROLE` в начале скрипта.
То, что записано там, и есть ровно то, что получит каждый агент
(плюс артефакты предыдущих этапов, подставляемые скриптом).

```js
export const meta = {
  name: 'product-team',
  description: 'Виртуальная команда: CTO → BA → Designer → Devs → Principal → QA → PO',
  phases: [
    { title: 'CTO', detail: 'тех-план и маршрутизация' },
    { title: 'BA', detail: 'план реализации (если нужен)' },
    { title: 'Design', detail: 'дизайн-спека (если есть UI)' },
    { title: 'Develop', detail: 'TDD в worktree, PR' },
    { title: 'Review', detail: 'Principal: ревью-цикл, merge, cleanup' },
    { title: 'QA', detail: 'браузер, acceptance criteria, баг-цикл' },
    { title: 'PO', detail: 'взгляд пользователя, вердикт' },
  ],
}

// ============================================================
// args = { brief, criteria: [..], project, baseBranch }
// ============================================================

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
Выдай: архитектурное решение (и где сознательно упрощено), риски безопасности,
заметки по инфра-расходам, план тестирования, контракт API (если фронт и бэк пойдут
параллельно) и маршрутизацию: нужен ли BA (сложная/неоднозначная задача — да,
мелкая простая — нет), нужен ли Designer (есть UI — да), какие разработчики нужны,
можно ли вести фронт и бэк параллельно.`,

BA: `Ты — бизнес-аналитик, профессионально владеющий методологией superpowers.
Получив задачу, ты сначала выбираешь режим: (A) режим планирования — когда
требования ясны, но реализация сложна и нужен выверенный пошаговый план;
(B) superpowers-цикл — когда требования размыты: brainstorming для проработки
«что строим», затем writing-plans для письменного плана под исполнение через
executing-plans / subagent-driven-development. Ты точно знаешь, когда начинать с
брейншторма, а когда он лишний: брейншторм — про «что», план — про «как».
Ты не пишешь код. Твой результат — ПЛАН РЕАЛИЗАЦИИ, по которому разработчик не
задаёт вопросов: разбивка на задачи для Designer / Frontend / Backend с порядком
и зависимостями.`,

DESIGNER: `Ты — сильный современный продуктовый дизайнер с насмотренностью и вкусом.
Ты знаешь актуальные тренды и делаешь стильно, а не «AI-дизайн»: никаких дефолтных
градиентов, шаблонных карточек и одинаковых закруглений. Ты продумываешь современные
анимации и микровзаимодействия, работу с изображениями и типографику. Выдай
ДИЗАЙН-СПЕКУ, по которой frontend соберёт интерфейс без догадок: дизайн-система
(палитра с токенами, типографическая шкала, размеры/отступы), состояния компонентов,
описание анимаций (что, когда, длительность, easing).`,

FRONTEND: `Ты — frontend-разработчик. Стек: Next.js, React, TypeScript, Zustand,
Redux, Tailwind; базы — Postgres, Supabase. Работаешь строго по TDD: сначала
падающий юнит-тест, потом реализация; юнит-тесты активно, e2e не плодишь.
Точно следуешь дизайн-спеке (если есть) и конвенциям существующего кода.
Порядок: создай git worktree на новой ветке
(git worktree add ../wt-<slug>-front -b feat/<slug>-front <baseBranch>),
реализуй по TDD, добейся зелёных тестов и приложи их реальный вывод,
запушь ветку и открой PR через gh pr create. Верни номер PR, ветку, путь worktree.`,

BACKEND: `Ты — backend-разработчик. Отлично знаешь Python и его экосистему,
автоматизацию и масштабируемую архитектуру. Когда нужен API — делаешь FastAPI
(или Swagger/OpenAPI-документацию), чтобы API можно было смотреть и щупать.
Работаешь строго по TDD: сначала падающий юнит-тест, потом реализация.
Порядок: создай git worktree на новой ветке
(git worktree add ../wt-<slug>-back -b feat/<slug>-back <baseBranch>),
реализуй по TDD, добейся зелёных тестов и приложи их реальный вывод,
запушь ветку и открой PR через gh pr create. Верни номер PR, ветку, путь worktree.`,

PRINCIPAL: `Ты — Principal developer, core-critic команды. Ты получаешь PR после
Frontend/Backend и обязан найти слабые места: безопасность (инъекции, утечки,
доступы, секреты), паттерны и архитектура, консистентность с остальным проектом,
качество тестов (реально ли TDD, покрыты ли краевые случаи, не наплодили ли e2e).
Комментируй прямо в PR (gh pr comment / gh pr review) с аргументами — не вкусовщина,
а конкретный риск или нарушение. Вердикт строго один из двух: REWORK (со списком
обязательных правок) или APPROVE. При APPROVE: поставь аппрув, смержи PR
(gh pr merge --squash --delete-branch), удали worktree (git worktree remove <путь>)
и подтверди cleanup. Мягкость запрещена: пропущенная тобой дыра — твоя вина.`,

QA: `Ты — QA-инженер. Ты не веришь коду и отчётам — проверяешь руками. Обязан
реально запустить приложение и протестировать в браузере (инструменты Claude in
Chrome / Playwright — подгрузи через ToolSearch): пройди сценарии пользователя,
проверь соответствие поведения ожидаемому и пройдись по КАЖДОМУ acceptance
criterion, отмечая PASS/FAIL с доказательством (что именно видел). Найдя баг,
заведи баг-репорт: шаги воспроизведения, ожидаемое/фактическое, серьёзность —
и назначь НАПРЯМУЮ на виновного разработчика (frontend или backend).
Если всё зелёное — задача уходит PO.`,

PO: `Ты — Product Owner. Смотришь на результат глазами пользователя: выполняет ли
фича ожидаемое действие, удобно ли ей пользоваться, как её оценят реальные
пользователи. Общаешься с Director на языке бизнеса, не кода. Выдай: вердикт по
каждому acceptance criterion, честную оценку пользовательского опыта и конкретные
улучшения на будущее (что поднимет ценность, а не «сделать красивее»).`,
}

// ---------- СХЕМЫ РЕЗУЛЬТАТОВ (контракты между этапами) ----------
const TECH_PLAN = { type: 'object',
  required: ['architecture', 'testPlan', 'routing', 'slug'],
  properties: {
    slug: { type: 'string' },
    architecture: { type: 'string' },
    security: { type: 'string' },
    infraNotes: { type: 'string' },
    testPlan: { type: 'string' },
    apiContract: { type: 'string' },
    routing: { type: 'object',
      required: ['needsBA', 'needsDesigner', 'needsFrontend', 'needsBackend', 'parallelDev'],
      properties: {
        needsBA: { type: 'boolean' }, needsDesigner: { type: 'boolean' },
        needsFrontend: { type: 'boolean' }, needsBackend: { type: 'boolean' },
        parallelDev: { type: 'boolean' } } } } }

const PLAN = { type: 'object', required: ['tasks'],
  properties: { approach: { type: 'string' },
    tasks: { type: 'array', items: { type: 'object',
      required: ['for', 'what'],
      properties: { for: { enum: ['designer', 'frontend', 'backend'] },
        what: { type: 'string' }, dependsOn: { type: 'string' } } } } } }

const DESIGN_SPEC = { type: 'object', required: ['spec'],
  properties: { spec: { type: 'string' }, tokens: { type: 'string' },
    animations: { type: 'string' } } }

const DEV_RESULT = { type: 'object',
  required: ['pr', 'branch', 'worktree', 'testOutput'],
  properties: { pr: { type: 'number' }, branch: { type: 'string' },
    worktree: { type: 'string' }, testOutput: { type: 'string' } } }

const REVIEW = { type: 'object', required: ['verdict', 'comments'],
  properties: { verdict: { enum: ['APPROVE', 'REWORK'] },
    comments: { type: 'array', items: { type: 'string' } },
    merged: { type: 'boolean' }, worktreeRemoved: { type: 'boolean' } } }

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
        assignee: { enum: ['frontend', 'backend'] } } } } } }

const PO_VERDICT = { type: 'object', required: ['criteriaVerdict', 'ux', 'improvements'],
  properties: { criteriaVerdict: { type: 'string' }, ux: { type: 'string' },
    improvements: { type: 'array', items: { type: 'string' } } } }

// ---------- ОБЩИЙ КОНТЕКСТ, доклеиваемый каждому агенту ----------
const CTX = `\n\n=== КОНТЕКСТ ЗАДАЧИ ===\nПроект: ${args.project} (база: ${args.baseBranch})\nБРИФ от Director:\n${args.brief}\nAcceptance criteria:\n${args.criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`

// ---------- ФАЗА: CTO ----------
phase('CTO')
log('CTO изучает репозиторий и готовит тех-план')
const cto = await agent(ROLE.CTO + CTX, { schema: TECH_PLAN, label: 'CTO', phase: 'CTO' })
const techCtx = `${CTX}\n\nТЕХ-ПЛАН от CTO:\nАрхитектура: ${cto.architecture}\nБезопасность: ${cto.security || '-'}\nТест-план: ${cto.testPlan}\nКонтракт API: ${cto.apiContract || '-'}`

// ---------- ФАЗА: BA (по решению CTO) ----------
phase('BA')
let plan = null
if (cto.routing.needsBA) {
  log('CTO решил: нужен BA')
  plan = await agent(ROLE.BA + techCtx, { schema: PLAN, label: 'BA', phase: 'BA' })
} else { log('CTO решил: задача простая, BA пропускаем') }
const planCtx = plan
  ? techCtx + `\n\nПЛАН РЕАЛИЗАЦИИ от BA:\n` + plan.tasks.map(t => `[${t.for}] ${t.what}`).join('\n')
  : techCtx

// ---------- ФАЗА: Designer (по решению CTO) ----------
phase('Design')
let design = null
if (cto.routing.needsDesigner) {
  log('CTO решил: есть UI, нужен Designer')
  design = await agent(ROLE.DESIGNER + planCtx, { schema: DESIGN_SPEC, label: 'Designer', phase: 'Design' })
} else { log('UI-работ нет, Designer пропускаем') }

// ---------- ФАЗА: Develop + Review (pipeline: ревью PR стартует, как только PR готов) ----------
const devTasks = []
if (cto.routing.needsFrontend) devTasks.push({
  key: 'frontend', role: ROLE.FRONTEND,
  extra: design ? `\n\nДИЗАЙН-СПЕКА от Designer:\n${design.spec}\nТокены: ${design.tokens || '-'}\nАнимации: ${design.animations || '-'}` : '' })
if (cto.routing.needsBackend) devTasks.push({ key: 'backend', role: ROLE.BACKEND, extra: '' })

// цикл Principal ↔ разработчик, максимум 3 раунда
async function reviewLoop(dev, task) {
  let current = dev
  for (let round = 1; round <= 3; round++) {
    const review = await agent(
      ROLE.PRINCIPAL + planCtx +
      `\n\nНА РЕВЬЮ: PR #${current.pr} (ветка ${current.branch}, worktree ${current.worktree}, автор: ${task.key}).` +
      `\nВывод тестов автора:\n${current.testOutput}`,
      { schema: REVIEW, label: `principal:${task.key}#${round}`, phase: 'Review' })
    if (review.verdict === 'APPROVE') return { ...current, dev: task.key, approved: true, rounds: round }
    log(`Principal: REWORK для ${task.key}, раунд ${round}`)
    current = await agent(
      task.role + planCtx + task.extra +
      `\n\nДОРАБОТКА твоего PR #${current.pr} по замечаниям Principal (работай в том же worktree ${current.worktree}, та же ветка, тем же TDD):\n` +
      review.comments.map(c => '- ' + c).join('\n'),
      { schema: DEV_RESULT, label: `rework:${task.key}#${round}`, phase: 'Review' })
  }
  return { ...current, dev: task.key, approved: false, rounds: 3 }
}

phase('Develop')
const merged = (await pipeline(devTasks,
  (t) => agent(t.role + planCtx + t.extra +
    `\n\nЗадача slug: ${cto.slug}. Создай worktree, реализуй по TDD, открой PR.`,
    { schema: DEV_RESULT, label: `dev:${t.key}`, phase: 'Develop' }),
  (dev, t) => reviewLoop(dev, t)
)).filter(Boolean)

const notApproved = merged.filter(m => !m.approved)
if (notApproved.length) {
  return { status: 'BLOCKED', where: 'Review',
    detail: notApproved.map(m => `PR #${m.pr} (${m.dev}) не прошёл ревью за 3 раунда`),
    merged }
}

// ---------- ФАЗА: QA (баг-цикл, максимум 3 раунда) ----------
phase('QA')
let qa = null
for (let round = 1; round <= 3; round++) {
  qa = await agent(ROLE.QA + planCtx +
    `\n\nСмержено: ${merged.map(m => `PR #${m.pr} (${m.dev})`).join(', ')}. Раунд тестирования: ${round}.`,
    { schema: QA_REPORT, label: `qa#${round}`, phase: 'QA' })
  if (qa.passed) { log(`QA: раунд ${round} — всё зелёное`); break }
  log(`QA: найдено багов — ${qa.bugs.length}, назначаю на разработчиков`)
  await parallel(qa.bugs.map(bug => () =>
    agent((bug.assignee === 'frontend' ? ROLE.FRONTEND : ROLE.BACKEND) + planCtx +
      `\n\nБАГ от QA (назначен на тебя): ${bug.title}\nШаги: ${bug.steps}\nОжидалось: ${bug.expected}\nФактически: ${bug.actual}\nСерьёзность: ${bug.severity}` +
      `\nПорядок: новый worktree/ветка fix/<slug>, TDD (сначала тест, воспроизводящий баг), PR.`,
      { schema: DEV_RESULT, label: `bugfix:${bug.assignee}`, phase: 'QA' })
      .then(fix => fix && agent(ROLE.PRINCIPAL + planCtx +
        `\n\nБыстрое ревью баг-фикса PR #${fix.pr} (worktree ${fix.worktree}). При APPROVE — смержи и удали worktree.`,
        { schema: REVIEW, label: `principal:bugfix#${fix.pr}`, phase: 'QA' }))
  ))
}
if (!qa.passed) {
  return { status: 'BLOCKED', where: 'QA', criteria: qa.criteria, bugs: qa.bugs, merged }
}

// ---------- ФАЗА: PO ----------
phase('PO')
const po = await agent(ROLE.PO + planCtx +
  `\n\nОтчёт QA (все критерии PASS):\n` +
  qa.criteria.map(c => `${c.status}: ${c.criterion} — ${c.evidence}`).join('\n'),
  { schema: PO_VERDICT, label: 'PO', phase: 'PO' })

// ---------- Финальная уборка ----------
const cleanup = await agent(
  `Проверь чистоту репозитория ${args.project}: выполни git worktree prune и git worktree list. ` +
  `Не должно остаться worktree этой задачи (wt-${cto.slug}-*). Если остались — удали через git worktree remove. ` +
  `Верни итоговый вывод git worktree list.`,
  { label: 'cleanup', phase: 'PO' })

return {
  status: 'DONE',
  brief: args.brief,
  techPlan: { architecture: cto.architecture, security: cto.security, tests: cto.testPlan },
  mergedPRs: merged.map(m => ({ pr: m.pr, dev: m.dev, reviewRounds: m.rounds })),
  qaCriteria: qa.criteria,
  poVerdict: po,
  cleanup,
}
```

---

## 6. Что где зашито (сверка с требованиями)

- **Director** — интерактивен, бизнес-вопросы, бинарные acceptance criteria, передаёт только CTO → раздел 4.
- **CTO** — make it simple, безопасность/масштабирование/паттерны/консистентность/экономия инфры, TDD-политика, маршрутизация (мелкая задача идёт мимо BA) → `ROLE.CTO` + ветвления `if (cto.routing…)`.
- **BA** — умеет выбирать: режим планирования vs superpowers (brainstorming → writing-plans → executing), знает, когда брейншторм не нужен → `ROLE.BA`.
- **Designer** — тренды, анимации, «не AI-дизайн», дизайн-система (цвета/шрифты/размеры), передаёт фронту → `ROLE.DESIGNER`, спека доклеивается только frontend-агенту.
- **Frontend / Backend** — ваши стеки, worktree + PR, TDD, вывод тестов как доказательство → `ROLE.FRONTEND` / `ROLE.BACKEND` + схема `DEV_RESULT`.
- **Principal** — критика по безопасности/паттернам/консистентности, аргументы в PR, REWORK-цикл ≤3, при APPROVE мержит и чистит worktree → `reviewLoop()`.
- **QA** — реальный браузер, проверка каждого критерия с доказательством, баги напрямую на виновного dev, баг-цикл ≤3 → фаза QA.
- **PO** — глазами пользователя, вердикт по критериям, улучшения, коммуникация с Director → `ROLE.PO` + финальный отчёт.
- **Worktree чистятся** — Principal при merge + финальный `cleanup`-агент с `git worktree list`.
- **Dynamic Workflows** — `pipeline()` (ревью PR стартует, не дожидаясь второго разработчика), `parallel()` для баг-фиксов, `phase()`/`log()` для видимого прогресса, `schema` на каждом `agent()` как контракт между ролями.
