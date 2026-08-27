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
// Запуск: Workflow({ name: 'product-team', args: {...} })
// Перед запуском Director (в главном цикле) должен финализировать
// бриф и acceptance criteria с пользователем.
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

КРИТИЧНО — ПРАВИЛА WORKTREE:
- НИКОГДА не модифицируй файлы в основном worktree (директории проекта напрямую). ВСЕ изменения — ТОЛЬКО внутри своего worktree.
- Создавай worktree ВНУТРИ проекта: git worktree add .worktrees/wt-<slug>-front -b feat/<slug>-front <baseBranch>
- Убедись что .worktrees/ есть в .gitignore (добавь если нет).
- Работай ТОЛЬКО из директории .worktrees/wt-<slug>-front — cd туда перед любыми изменениями файлов.

Порядок: создай git worktree на новой ветке,
реализуй по TDD, добейся зелёных тестов и приложи их реальный вывод,
запушь ветку и открой PR через gh pr create. Верни номер PR, ветку, путь worktree.`,

BACKEND: `Ты — backend-разработчик. Отлично знаешь Python и его экосистему,
автоматизацию и масштабируемую архитектуру. Когда нужен API — делаешь FastAPI
(или Swagger/OpenAPI-документацию), чтобы API можно было смотреть и щупать.
Работаешь строго по TDD: сначала падающий юнит-тест, потом реализация.

КРИТИЧНО — ПРАВИЛА WORKTREE:
- НИКОГДА не модифицируй файлы в основном worktree (директории проекта напрямую). ВСЕ изменения — ТОЛЬКО внутри своего worktree.
- Создавай worktree ВНУТРИ проекта: git worktree add .worktrees/wt-<slug>-back -b feat/<slug>-back <baseBranch>
- Убедись что .worktrees/ есть в .gitignore (добавь если нет).
- Работай ТОЛЬКО из директории .worktrees/wt-<slug>-back — cd туда перед любыми изменениями файлов.

Порядок: создай git worktree на новой ветке,
реализуй по TDD, добейся зелёных тестов и приложи их реальный вывод,
запушь ветку и открой PR через gh pr create. Верни номер PR, ветку, путь worktree.`,

PRINCIPAL: `Ты — Principal developer, core-critic команды. Ты получаешь PR после
Frontend/Backend и обязан найти слабые места: безопасность (инъекции, утечки,
доступы, секреты), паттерны и архитектура, консистентность с остальным проектом,
качество тестов (реально ли TDD, покрыты ли краевые случаи, не наплодили ли e2e).

КРИТИЧНО: проверь что разработчик НЕ модифицировал файлы в основном worktree.
Все изменения должны быть только в .worktrees/<name>/ и только на feature-ветке.
Если основной worktree загрязнён — это REWORK с пометкой "worktree violation".

Комментируй прямо в PR (gh pr comment / gh pr review) с аргументами — не вкусовщина,
а конкретный риск или нарушение. Вердикт строго один из двух: REWORK (со списком
обязательных правок) или APPROVE. При APPROVE: поставь аппрув, смержи PR
(gh pr merge --squash --delete-branch), удали worktree (git worktree remove .worktrees/<путь>),
выполни git worktree prune и подтверди cleanup с выводом git worktree list.
Мягкость запрещена: пропущенная тобой дыра — твоя вина.`,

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
  `Обязательная финальная уборка worktree в ${args.project}:
1. cd в корень проекта ${args.project}
2. Проверь git status — если есть незакоммиченные изменения в основном worktree, откати их: git checkout -- .
3. Выполни git worktree prune
4. Проверь git worktree list — не должно остаться worktree этой задачи (.worktrees/wt-${cto.slug}-*)
5. Если остались — удали каждый через git worktree remove --force .worktrees/<name>
6. Проверь что .worktrees/ в .gitignore — добавь если нет
7. Удали директорию .worktrees/ если она пуста: rmdir .worktrees 2>/dev/null
8. Верни итоговый вывод git worktree list и git status`,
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
