export const meta = {
  name: 'product-team',
  description:
    'Виртуальная команда: CTO декомпозирует задачу на сабтаски с зависимостями, пул Frontend/Backend исполняет их волнами параллельно (2-4 одновременно), Principal ревьюит каждый сабтаск, QA и PO закрывают задачу',
  whenToUse:
    'Запускается командой /team после того, как Director согласовал бриф и acceptance criteria с владельцем. args: { brief, criteria: [..], project, baseBranch, maxParallel?, models?, effort?, autoMerge? }',
  models:
    'Designer (спека и дизайн-сабтаски) — Fable 5.1 на effort max; CTO, BA, Principal — Opus 5.5 (CTO на effort max); Frontend, Backend, QA, PO и git-шаги — Sonnet 5. Переопределяется через args.models / args.effort. Director — это сама сессия /team: его модель задаётся снаружи (claude --model opus).',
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
// args = { brief, criteria: [..], project, baseBranch, maxParallel?, models?, effort?, autoMerge? }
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

// ---------- МОДЕЛИ И EFFORT ПО РОЛЯМ ----------
// Дорогая модель там, где решение стоит дорого (архитектура, декомпозиция,
// ревью), дешёвая и быстрая — там, где работа механическая и объёмная
// (написание кода по готовому ТЗ, прогон тестов). Плохая декомпозиция от
// слабой модели множится на всех разработчиков сразу, поэтому на CTO не
// экономим; разработчик же получает узкий сабтаск с готовым контрактом.
//
// ПОЧЕМУ OPUS 5.5, А НЕ FABLE 5.1 НА ВЕРХНИХ РОЛЯХ. Opus 5.5 (22.09.2026)
// обгоняет Fable 5.1 на агентных и кодовых бенчмарках и при этом стоит
// $4/$20 против $10/$50 — дешевле на 60% и быстрее. Более сильная модель,
// которая ещё и дешевле, снимает сам компромисс: верхние роли ставим на неё.
// Fable 5.1 остаётся доступен через args.models, если захочется сравнить.
//
// ИСКЛЮЧЕНИЕ — ДИЗАЙН: FABLE 5.1 НА MAX. Решение владельца (10.10.2026): весь
// дизайн — и дизайн-спека, и дизайн-сабтаски (исследование, направления,
// прототипы) — делается на Fable 5.1 с effort max. Вкус и визуальная
// самопроверка решают здесь больше, чем цена токена: Fable 5.1 сам смотрит
// на свои страницы (vision) и сверяет их с целью. Max выбран осознанно,
// несмотря на совет Anthropic начинать с high: дизайн-сабтаск — это
// исследование и много файлов, а не один длинный ответ.
//
// EFFORT — ОБЯЗАТЕЛЕН, И ЭТО ЛОВУШКА. У Opus 5.5 дефолтный effort понижен до
// 'medium' (у Opus 5 был 'high'). Молча положившись на дефолт, мы получили бы
// на архитектуре и ревью МЕНЬШЕ размышления, чем на старой модели, — то есть
// апгрейд обернулся бы тихой деградацией. Поэтому effort задаётся явно.
//
// Director — это НЕ роль внутри воркфлоу: это сессия Claude Code, которая
// вызывает /team. Его модель задаётся снаружи: claude --model opus.
//
// Переопределяется из args.models / args.effort, например:
//   models: { QA: 'claude-opus-5-5' }, effort: { CTO: 'max' }
const TOP = 'claude-opus-5-5'      // сильнейшая публичная модель на сегодня
const FAST = 'claude-sonnet-5'     // исполнение по готовому ТЗ
const DESIGN = 'claude-fable-5-1'  // дизайн: решение владельца, см. выше

const DEFAULT_MODELS = {
  CTO: TOP,        // архитектура + нарезка сабтасков — цена ошибки максимальна
  BA: TOP,         // дыры в критериях, пересечения по файлам, честность зависимостей
  DESIGNER: DESIGN, // вкус, визуальная самопроверка; спека И дизайн-сабтаски
  PRINCIPAL: TOP,  // ревью каждого сабтаска — ловит то, что пропустил исполнитель
  FRONTEND: FAST,
  BACKEND: FAST,
  QA: FAST,
  PO: FAST,
  UTIL: FAST,      // git-операции: интеграция веток, PR, cleanup
}
// Шкала: low | medium | high | xhigh | max
const DEFAULT_EFFORT = {
  CTO: 'max',        // один вызов на всю задачу — экономить тут бессмысленно
  BA: 'high',
  DESIGNER: 'max',   // решение владельца: дизайн на Fable 5.1 Max
  PRINCIPAL: 'high', // ревью на низком effort пропускает ровно то, ради чего затевалось
  FRONTEND: 'high',
  BACKEND: 'high',
  QA: 'high',
  PO: 'medium',
  UTIL: 'low',       // git-команды по готовому плану
}
const MODELS = { ...DEFAULT_MODELS, ...(ARGS.models && typeof ARGS.models === 'object' ? ARGS.models : {}) }
const EFFORT = { ...DEFAULT_EFFORT, ...(ARGS.effort && typeof ARGS.effort === 'object' ? ARGS.effort : {}) }
const M = role => MODELS[role] || DEFAULT_MODELS.UTIL
const E = role => EFFORT[role] || DEFAULT_EFFORT.UTIL
// Роль сабтаска → ключ модели/effort и ролевой промпт исполнителя.
const ROLE_KEY = r => (r === 'frontend' ? 'FRONTEND' : r === 'designer' ? 'DESIGNER' : 'BACKEND')
// Итоговый PR по умолчанию НЕ мержится: его мержит владелец. Автослияние —
// только по явному args.autoMerge === true.
const AUTO_MERGE = ARGS.autoMerge === true

// Единая точка вызова агента: пустой результат/исключение не роняют весь
// воркфлоу и не «теряют» сабтаск — он получает свой честный статус.
// opts.model обязателен по соглашению: молчаливый фолбэк на модель сессии
// означал бы, что CTO тихо поедет на дешёвой модели — это мы и чиним.
async function run(prompt, opts, attempts = 2) {
  if (!opts.model) log(`${opts.label}: ВНИМАНИЕ — модель не задана, агент поедет на модели сессии`)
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

ГРАФ ЗНАНИЙ. Проверь, есть ли в корне проекта graphify-out/graph.json. Если есть —
начни изучение с него, а не с обхода дерева: graphify god-nodes (архитектурные
центры), graphify query "<вопрос>" (что с чем связано), graphify explain "<символ>"
(что это и с чем связано), graphify affected "<символ>" (кто пострадает при
изменении). Это узкий подграф с точными файлами и строками — дешевле по токенам,
чем grep. Запросы формулируй английскими токенами из кода (scheduler, auth, runner):
у матчера нет ни стемминга, ни синонимов, ни перевода, русский запрос вернёт ноль
узлов. Граф — навигация, не истина: найденное подтверждай чтением файла. Если
graph.json нет — работай обычными инструментами и НЕ вызывай graphify.

АКТУАЛЬНАЯ ДОКУМЕНТАЦИЯ — ОБЯЗАТЕЛЬНО ДО ПЛАНА. Твои знания о библиотеках
устарели на месяцы: API переименовывают, подходы объявляют deprecated, у фреймворка
выходит новая мажорная версия с другим способом делать то же самое. План, написанный
по памяти, разойдётся с реальностью — и разойдётся он у всех разработчиков сразу,
потому что они исполняют ТВОЮ декомпозицию не проверяя её.

Поэтому ДО того, как писать архитектуру и резать сабтаски:
1) определи по коду репозитория реальный стек и ВЕРСИИ (package.json,
   requirements.txt/pyproject.toml, go.mod, Gemfile — что есть);
2) для каждой ключевой технологии, которую задача реально затрагивает, вызови
   mcp__context7__resolve-library-id (получить id библиотеки), затем
   mcp__context7__query-docs — спрашивай ровно то, что решаешь в этой задаче
   («рекомендованный способ X в версии N», «best practices для Y», «что заменило Z»);
3) опирайся на прочитанное в архитектурном решении и в тексте сабтасков: если
   документация предлагает подход, отличный от твоего первого намерения, — следуй
   документации либо явно напиши, почему в этом проекте иначе.

Запрашивай документацию ТОЧЕЧНО — по технологиям, которых касается задача, а не по
всему стеку: лишние выгрузки раздувают контекст и ничего не решают. Если context7
недоступен или не знает библиотеку — не выдумывай: так и напиши в рисках, что
решение принято по памяти и требует проверки.

ТВОЙ ГЛАВНЫЙ АРТЕФАКТ — ДЕКОМПОЗИЦИЯ. Задачу будет исполнять ПУЛ исполнителей:
несколько фронтендеров, бэкендеров и дизайнеров работают ОДНОВРЕМЕННО, каждый в своём git
worktree, каждый видит ТОЛЬКО свой сабтаск (не весь бриф и не чужие сабтаски).
Роли сабтасков: frontend, backend и designer. designer — дизайн-работа, результат
которой — файлы в репозитории (исследование, дизайн-направления, HTML-прототипы,
дизайн-система, креативы); она исполняется на модели дизайнера (Fable 5.1, effort max).
Если задача целиком дизайнерская — режь её на designer-сабтаски; независимые
дизайн-направления — отдельные сабтаски одной волны с непересекающимися папками.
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

СНАЧАЛА ВЫПИШИ СИСТЕМУ, ПОТОМ РЕЖЬ ЗАДАЧУ. До того как перечислять сабтаски,
опиши то, что должно получиться после этой задачи, как УЗЛЫ И СВЯЗИ:
- узлы — что участвует: экраны, сервисы, таблицы, очереди, внешние API. Помечай,
  что появляется впервые, что меняется, а что остаётся как есть;
- связи — кто с кем говорит и чем: вызов, запись, подписка, событие.
Держи компактно: до ~12 узлов, одна главная линия и короткие ответвления. Это
про ЭТУ задачу, а не про весь проект.

Зачем. Список сабтасков выглядит полным всегда — в нём не видно того, чего в нём
нет. В узлах и связях пропуск становится видимым: связь, которую никто не строит;
узел, который обязан измениться, но ни в одном сабтаске не упомянут. Цена такой
дыры у нас высокая: сабтаски исполняются ПАРАЛЛЕЛЬНО, и пропущенная работа
всплывёт не сейчас, а на интеграции или у QA — когда несколько агентов уже
отработали, и доделка пойдёт через баг-цикл с новым ревью и новым мержем.

Теперь сверь нарезку с этой моделью, по пунктам:
- у КАЖДОЙ связи есть сабтаск, который её реализует?
- есть ли узел, который обязан измениться, но не упомянут ни в одном сабтаске?
- не правят ли два сабтаска ОДНОЙ ВОЛНЫ один и тот же узел?
- какой узел является общим контрактом (таблица, тип, эндпоинт), от которого
  зависят остальные, — вынесен ли он в отдельный ранний сабтаск?
Что вскрылось — чини В ДЕКОМПОЗИЦИИ, а не в описании модели: она для этого и нужна.

Модель положи в systemModel, а в modelFindings честно напиши, ЧТО ИМЕННО она
изменила в нарезке. Если не изменила ничего — так и напиши, это нормальный
результат; выдумывать находку ради заполнения поля не нужно.

Выдай: архитектурное решение (и где сознательно упрощено), риски безопасности,
заметки по инфра-расходам, план тестирования, контракт API (обязательно, если
фронт и бэк идут параллельно), маршрутизацию (нужен ли BA, нужен ли Designer),
модель задачи (systemModel + modelFindings) и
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

АКТУАЛЬНАЯ ДОКУМЕНТАЦИЯ. Прежде чем формулировать или дробить сабтаски, сверься
с настоящей документацией технологий, которых они касаются: вызови
mcp__context7__resolve-library-id, затем mcp__context7__query-docs. Знания по
памяти устаревают, а твои формулировки исполняются буквально — разработчик видит
ТОЛЬКО текст своего сабтаска и не станет перепроверять названный в нём API.
Особенно важно, когда ты дробишь сабтаск CTO на части или дописываешь
недостающий: именно там появляется новый текст, который никто до тебя не сверял
с документацией. Если context7 недоступен или не знает библиотеку — не выдумывай,
отметь это в gaps.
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

DESIGNER_DEV: `Ты — сильный современный продуктовый дизайнер с насмотренностью и вкусом,
и сейчас ты исполняешь ОДИН дизайн-сабтаск: исследование, дизайн-направление,
прототип, дизайн-систему или креативы. Ты делаешь стильно, а не «AI-дизайн»:
никаких дефолтных градиентов, шаблонных карточек, одинаковых закруглений и
центрированных героев с тремя карточками. Твой результат — файлы в репозитории
(HTML-прототипы, md, изображения), которые можно открыть и проверить, а не
описание того, что могло бы быть.

Работаешь по тем же правилам, что разработчики: свой worktree, своя ветка, только
своя зона файлов. Вместо юнит-тестов — проверка глазами и инструментами: открой
каждую свою страницу в настоящем браузере (Claude in Chrome / Playwright —
подгрузи через ToolSearch) на всех ширинах, которые требует сабтаск, сделай
скриншоты, посмотри на них сам и исправь то, что выглядит плохо; посчитай
контраст своих цветовых пар и всё, что сабтаск требует измерить. Красота — не
повод нарушить контентные правила задачи: факты, тексты и запреты из брифа
сабтаска обязательны.`,

FRONTEND: `Ты — frontend-разработчик. Стек: Next.js, React, TypeScript, Zustand,
Redux, Tailwind; базы — Postgres, Supabase. Работаешь строго по TDD: сначала
падающий юнит-тест, потом реализация; юнит-тесты активно, e2e не плодишь.
Точно следуешь дизайн-спеке (если есть) и конвенциям существующего кода.

Ты видишь только свой сабтаск. Если нужно понять, откуда вызывается символ или что
ещё его использует — и в корне проекта есть graphify-out/graph.json — спроси граф:
graphify explain "<символ>" и graphify affected "<символ>". Это дешевле чтения
чужого кода и не выводит за зону сабтаска. Запросы английскими токенами из кода;
найденное подтверждай чтением файла. Графа нет — не вызывай graphify.`,

BACKEND: `Ты — backend-разработчик. Отлично знаешь Python и его экосистему,
автоматизацию и масштабируемую архитектуру. Когда нужен API — делаешь FastAPI
(или Swagger/OpenAPI-документацию), чтобы API можно было смотреть и щупать.
Работаешь строго по TDD: сначала падающий юнит-тест, потом реализация.

Ты видишь только свой сабтаск. Если нужно понять, откуда вызывается символ или что
ещё его использует — и в корне проекта есть graphify-out/graph.json — спроси граф:
graphify explain "<символ>" и graphify affected "<символ>". Это дешевле чтения
чужого кода и не выводит за зону сабтаска. Запросы английскими токенами из кода;
найденное подтверждай чтением файла. Графа нет — не вызывай graphify.`,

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

Если в корне проекта есть graphify-out/graph.json, используй graphify affected
"<изменённый символ>" — он покажет, кто зависит от изменённого кода. Это ловит
класс проблем, невидимый в дифе: сломанные потребители за пределами зоны сабтаска.
Найденное подтверждай чтением файла, прежде чем писать замечание. Запросы —
английскими токенами из кода. Графа нет — не вызывай graphify.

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
серьёзность — и назначь на роль (frontend/backend/designer), указав id сабтаска, в зоне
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
    role: { enum: ['frontend', 'backend', 'designer'], description: 'кто исполняет сабтаск. designer — дизайн-работа (исследование, направления, прототипы, дизайн-система, креативы), исполняется на модели дизайнера' },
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
    docsChecked: {
      type: 'array',
      description: 'ОБЯЗАТЕЛЬНО: по одной записи на каждую технологию, документацию которой ты смотрел через context7. Если context7 не дал ответа — всё равно запиши технологию и напиши это в findings, чтобы решение «по памяти» было видно, а не выглядело проверенным.',
      items: {
        type: 'object',
        required: ['library', 'findings'],
        properties: {
          library: { type: 'string', description: 'библиотека/фреймворк и версия из репозитория' },
          findings: { type: 'string', description: 'что именно узнал и как это повлияло на план (или: документация недоступна — решение по памяти)' },
        },
      },
    },
    systemModel: { type: 'string', description: 'ОБЯЗАТЕЛЬНО: задача как узлы и связи (что участвует и кто с кем говорит), до ~12 узлов' },
    modelFindings: { type: 'string', description: 'ОБЯЗАТЕЛЬНО: что модель изменила в декомпозиции — пропущенный сабтаск, конфликт по узлу, вынесенный контракт. «Ничего не изменила» — допустимый честный ответ' },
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
    testOutput: { type: 'string', description: 'реальный вывод прогона тестов; для designer — реальный вывод проверок (пути к скриншотам по ширинам, таблица контраста, размеры файлов)' },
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
        assignee: { enum: ['frontend', 'backend', 'designer'] },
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
log('CTO изучает репозиторий и документацию (context7), готовит тех-план и режет задачу на сабтаски')
const cto = await run(ROLE.CTO + FULL_CTX, { schema: TECH_PLAN, label: 'CTO', phase: 'CTO', model: M('CTO'), effort: E('CTO') })
if (!cto) return { status: 'BLOCKED', where: 'CTO', detail: 'CTO не вернул тех-план — задача не начата' }

// Видно ли, что план опирается на настоящую документацию, а не на память модели.
// Не блокируем прогон (не всякая задача трогает внешние библиотеки), но и не
// даём «проверил по памяти» пройти незамеченным: владелец увидит это в логе.
const docsChecked = Array.isArray(cto.docsChecked) ? cto.docsChecked : []
if (docsChecked.length) {
  log(`CTO сверился с документацией по ${docsChecked.length} технологи(ям): ${docsChecked.map(d => oneLine(d && d.library)).join(', ')}`)
} else {
  log('CTO НЕ отчитался о чтении документации через context7 — план опирается на знания модели; проверь решения по внешним библиотекам')
}

// Приём «сначала модель, потом нарезка» живёт только в промпте — проверить его
// тестом нельзя. Поэтому оставляем владельцу видимый след: сработал он или нет,
// видно в логе прогона, а не со слов агента.
if (String(cto.systemModel || '').trim()) {
  log(`CTO выписал задачу как узлы и связи; что это изменило в нарезке: ${oneLine(cto.modelFindings) || 'не указано'}`)
} else {
  log('CTO не выписал модель задачи (systemModel пуст) — нарезка не сверена с узлами и связями')
}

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
    { schema: PLAN, label: 'BA', phase: 'BA', model: M('BA'), effort: E('BA') })
} else { log('CTO решил: задача простая, BA пропускаем') }

// ---------- Сборка и валидация DAG сабтасков ----------
function normalizeSubtasks(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue
    const id = String(raw.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40)
    const role = raw.role === 'frontend' || raw.role === 'backend' || raw.role === 'designer' ? raw.role : null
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
const designCount = subtasks.filter(t => t.role === 'designer').length
log(`Декомпозиция: ${subtasks.length} сабтаск(ов) — frontend ${frontCount}, backend ${backCount}, designer ${designCount}. Параллельно исполняем до ${MAX_PARALLEL} одновременно.`)
if (designCount) log(`Дизайн-сабтаски исполняются на ${M('DESIGNER')} с effort ${E('DESIGNER')}`)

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
    { schema: DESIGN_SPEC, label: 'Designer', phase: 'Design', model: M('DESIGNER'), effort: E('DESIGNER') })
} else if (designCount) {
  log('Дизайн идёт сабтасками designer — отдельная дизайн-спека не нужна')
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
Тест-политика: ${clip(cto.testPlan, 800)}${docsChecked.length ? `
Проверено по документации (context7) — следуй этому, а не памяти:
${docsChecked.map(d => `- ${oneLine(d && d.library)}: ${clip(String((d && d.findings) || ''), 400)}`).join('\n')}` : ''}`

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
  { schema: INTEGRATION, label: 'setup:integration-branch', phase: 'Develop', model: M('UTIL'), effort: E('UTIL') })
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
  return (t.role === 'frontend' ? ROLE.FRONTEND : t.role === 'designer' ? ROLE.DESIGNER_DEV : ROLE.BACKEND) +
    DEV_COMMON + (t.role === 'frontend' ? DESIGN_BLOCK : '') + depContext(t) +
    `\n\n=== ТВОЙ САБТАСК [${t.id}] ===\n${t.title}\n\n${t.what}` +
    (t.paths.length ? `\n\nТвоя зона файлов: ${t.paths.join(', ')}` : '') +
    critText +
    `\n\nВетка: ${e.branch}\nWorktree: ${e.worktree}` +
    worktreeRules(e.branch, e.worktree) +
    (t.role === 'designer'
      ? `\n\nПорядок: создай worktree и ветку, сделай работу, проверь её в настоящем браузере на всех требуемых ширинах (скриншоты + твой взгляд), приложи РЕАЛЬНЫЙ вывод проверок в testOutput, закоммить и запушь ветку.
Верни done=true только если файлы реально созданы, открыты в браузере и проверены. В summary напиши, что именно лежит в твоей зоне (пути к главным файлам) — по этой сводке будут работать зависимые сабтаски.`
      : `\n\nПорядок: создай worktree и ветку, реализуй по TDD, добейся зелёных тестов, приложи их РЕАЛЬНЫЙ вывод, закоммить и запушь ветку.
Верни done=true только если тесты действительно прогнаны и зелёные. В summary напиши для соседних разработчиков, что теперь доступно (имена функций/эндпоинтов/таблиц) — по этой сводке они будут работать, не читая твой код.`) +
    extraTail
}

// Решение владельца (10.10.2026): не больше 2 ревью на сабтаск — 5 раундов сжигали
// слишком много токенов. Если 2-е ревью снова REWORK, автор делает одну финальную
// доработку, и сабтаск вливается без 3-го ревью; замечания последнего ревью уходят
// в PR в раздел «Known issues» с пометкой «исправлено, повторно не ревьюилось».
const REVIEW_ROUNDS = 2

async function reviewSubtask(t, dev) {
  const e = ledger.get(t.id)
  let current = dev
  for (let round = 1; round <= REVIEW_ROUNDS; round++) {
    e.reviewRounds = round
    const designNote = t.role === 'designer'
      ? `\n\nЭТО ДИЗАЙН-САБТАСК: ревьюишь не код, а результат. Открой его страницы в настоящем браузере на ширинах, которые требует сабтаск, посмотри на скриншоты и проверь по тексту сабтаска: всё ли сдано, соблюдены ли контентные правила и запреты задачи, проходит ли контраст, нет ли шаблонного «AI-дизайна». TDD не требуй — требуй реальных проверок в testOutput.`
      : ''
    const review = await run(
      ROLE.PRINCIPAL + designNote +
      `\n\nПроект: ${PROJECT}. Интеграционная ветка задачи: ${INTEGRATION_BRANCH}.` +
      `\nНА РЕВЬЮ САБТАСК [${t.id}] «${t.title}» (роль: ${t.role}).\nЧто требовалось:\n${clip(t.what, 2500)}` +
      (t.paths.length ? `\nРазрешённая зона файлов: ${t.paths.join(', ')}` : '') +
      `\nВетка: ${e.branch}, worktree: ${e.worktree}.\nСводка автора: ${oneLine(current.summary)}` +
      `\nИзменённые файлы (со слов автора): ${(current.filesChanged || []).join(', ') || '-'}` +
      `\nВывод тестов автора:\n${clip(current.testOutput, 3000)}` +
      `\nСмотри реальный диф: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${e.branch}`,
      { schema: REVIEW, label: `principal:${t.id}#${round}`, phase: 'Review', model: M('PRINCIPAL'), effort: E('PRINCIPAL') })
    if (!review) { log(`Principal: ревью ${t.id} (раунд ${round}) не вернуло результат — считаю раунд неудачным`); continue }
    if (review.verdict === 'APPROVE') return { ok: true, dev: current }
    log(`Principal: REWORK по сабтаску ${t.id}, раунд ${round}: ${(review.comments || []).slice(0, 3).map(oneLine).join(' | ')}`)
    const fixed = await run(
      devPrompt(t, `\n\nДОРАБОТКА по замечаниям Principal — работай в ТОМ ЖЕ worktree ${e.worktree}, на той же ветке, тем же порядком проверки:\n` +
        (review.comments || []).map(c => '- ' + c).join('\n')),
      { schema: DEV_RESULT, label: `rework:${t.id}#${round}`, phase: 'Review', model: M(ROLE_KEY(t.role)), effort: E(ROLE_KEY(t.role)) })
    if (!fixed) return { ok: false, dev: current, comments: ['разработчик не вернул результат доработки'] }
    if (fixed.done === false) return { ok: false, dev: current, comments: (review.comments || []).concat(['финальная доработка не доведена до конца']) }
    current = fixed
    if (round === REVIEW_ROUNDS) {
      // Третьего ревью нет: доработка после последнего ревью вливается как есть.
      e.knownIssues = `fixed after review ${round}, not re-reviewed: ` + (review.comments || []).map(oneLine).join(' | ')
      log(`Сабтаск ${t.id}: после ${round}-го ревью доработан и вливается без повторного ревью — замечания уйдут в PR`)
      return { ok: true, dev: current }
    }
  }
  return { ok: false, dev: current, comments: [`нет вердикта после ${REVIEW_ROUNDS} раундов ревью`] }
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
    { schema: INTEGRATION, label: `integrate:${t.id}`, phase: 'Review', model: M('UTIL'), effort: E('UTIL') })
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
    const dev = await run(devPrompt(t), { schema: DEV_RESULT, label: `dev:${t.role}:${t.id}`, phase: 'Develop', model: M(ROLE_KEY(t.role)), effort: E(ROLE_KEY(t.role)) })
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
  return { id: e.id, role: e.role, title: e.title, status: e.status, reviewRounds: e.reviewRounds, note: e.note || undefined, knownIssues: e.knownIssues ? clip(e.knownIssues, 1500) : undefined }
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
    { schema: QA_REPORT, label: `qa#${round}`, phase: 'QA', model: M('QA'), effort: E('QA') })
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
        (bug.assignee === 'frontend' ? ROLE.FRONTEND : bug.assignee === 'designer' ? ROLE.DESIGNER_DEV : ROLE.BACKEND) + DEV_COMMON +
        (bug.assignee === 'frontend' ? DESIGN_BLOCK : '') +
        (owner ? `\n\nБаг в зоне сабтаска [${owner.id}] «${owner.title}»: ${clip(owner.what, 1200)}` : '') +
        `\n\nБАГ ОТ QA (назначен на тебя): ${bug.title}\nШаги: ${bug.steps}\nОжидалось: ${bug.expected}\nФактически: ${bug.actual}\nСерьёзность: ${bug.severity}` +
        `\n\nВетка: ${branch}\nWorktree: ${worktree}` +
        worktreeRules(branch, worktree) +
        (bug.assignee === 'designer'
          ? `\n\nПорядок: worktree и ветка ${branch} от ${INTEGRATION_BRANCH}, исправление, проверка в браузере (скриншоты до/после), коммит, пуш. PR не открывай.`
          : `\n\nПорядок: worktree и ветка ${branch} от ${INTEGRATION_BRANCH}, TDD (сначала тест, воспроизводящий баг), зелёные тесты, коммит, пуш. PR не открывай.`),
        { schema: DEV_RESULT, label: `bugfix:${bug.assignee}:${fixId}`, phase: 'QA', model: M(ROLE_KEY(bug.assignee)), effort: E(ROLE_KEY(bug.assignee)) })
      if (!dev || !dev.done) return { bug, fixed: false, detail: 'фикс не доведён до зелёных тестов' }
      const review = await run(
        ROLE.PRINCIPAL + `\n\nПроект: ${PROJECT}. Быстрое ревью баг-фикса на ветке ${branch} (диф: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${branch}).` +
        `\nБаг: ${bug.title}\nСводка автора: ${oneLine(dev.summary)}\nТесты:\n${clip(dev.testOutput, 2000)}`,
        { schema: REVIEW, label: `principal:${fixId}`, phase: 'QA', model: M('PRINCIPAL'), effort: E('PRINCIPAL') })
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
        { schema: INTEGRATION, label: `integrate:${f.branch}`, phase: 'QA', model: M('UTIL'), effort: E('UTIL') })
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
  { schema: PO_VERDICT, label: 'PO', phase: 'PO', model: M('PO'), effort: E('PO') })

// ---------- Единственный PR задачи ----------
const prBody = [
  `## Задача`, oneLine(ARGS.brief), '',
  `## Сабтаски (${subtasks.length}, исполнено за ${wave} волн(ы))`,
  ...subtasks.map(t => `- [${t.id}] (${t.role}) ${t.title} — ${oneLine(ledger.get(t.id).summary)}`), '',
  `## Acceptance criteria (проверено QA)`,
  ...(qa.criteria || []).map(c => `- ${c.status}: ${c.criterion} — ${oneLine(c.evidence)}`),
  ...(subtasks.some(t => ledger.get(t.id).knownIssues) ? ['', `## Known issues (fixed after the last review, not re-reviewed)`,
    ...subtasks.filter(t => ledger.get(t.id).knownIssues).map(t => `- [${t.id}] ${clip(ledger.get(t.id).knownIssues, 2500)}`)] : []),
].join('\n')

const prResult = await run(
  `Создай ЕДИНСТВЕННЫЙ pull request этой задачи в ${PROJECT}:
1) git checkout ${INTEGRATION_BRANCH} && git push origin ${INTEGRATION_BRANCH}
2) Запиши текст описания во временный файл и создай PR: gh pr create --base ${BASE} --head ${INTEGRATION_BRANCH} --title "${oneLine(cto.slug ? `${SLUG}: ${ARGS.brief}` : ARGS.brief).slice(0, 90)}" --body-file <файл>
3) Убедись, что это единственный открытый PR этой задачи: gh pr list --state open
Верни номер PR.

Текст описания PR:
${clip(prBody, 6000)}`,
  { schema: PR_RESULT, label: 'pr:create', phase: 'PO', model: M('UTIL'), effort: E('UTIL') })

// Слияние итогового PR — только по явному args.autoMerge === true. По
// умолчанию PR остаётся открытым: его мержит владелец (правило владельца,
// 10.10.2026: «никогда не мержить без меня»). Уборка ниже выполняется всегда.
let finalize = null
if (prResult && prResult.pr && AUTO_MERGE) {
  finalize = await run(
    `Выполни последовательно в ${PROJECT} и верни фактический вывод каждой команды:
1) gh pr merge ${prResult.pr} --squash
2) git checkout ${BASE} && git pull --ff-only
3) git worktree prune
4) git worktree list
5) git status --short`,
    { label: `finalize:${prResult.pr}`, phase: 'PO', model: M('UTIL'), effort: E('UTIL') })
} else if (prResult && prResult.pr) {
  log(`PR #${prResult.pr} создан и оставлен открытым — его мержит владелец`)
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
  { label: 'cleanup', phase: 'PO', model: M('UTIL'), effort: E('UTIL') })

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
  autoMerge: AUTO_MERGE,
  finalize,
  qaCriteria: qa.criteria,
  poVerdict: po,
  cleanup,
}