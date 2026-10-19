// Harness: runs product-team.js with mocked workflow globals to validate
// syntax, DAG scheduling, ledger completeness and prompt sizes.
import fs from 'node:fs'

const src = fs.readFileSync(new URL('./product-team.js', import.meta.url), 'utf8')
const body = src.replace(/^export const meta = /m, 'const meta = ')

const scenario = process.argv[2] || 'happy'

const calls = []
let devFailFor = scenario === 'devfail' ? 'fe-list' : scenario === 'depfail' ? 'be-schema' : null
// scenario 'rework2fail': be-schema gets REWORK at both reviews, then its final rework does not finish
const REWORK2_FAIL = scenario === 'rework2fail'
// scenario 'design': the CTO cuts the task into designer subtasks. Every drawing step
// (dev/rework/drawfix/bugfix of the designer) must run on Fable 5.1 max with the designer
// prompt; documents, checks and the commit on the assistant, Sonnet 5 high (owner, 2026-10-14).
const DESIGN_SCENARIO = scenario === 'design'
// scenario 'content': the CTO cuts a copywriter subtask (copy-hero) that a frontend
// subtask (fe-page) depends on — content decides structure, not the other way round
// (owner, 2026-10-19/GOS-94). copy-hero gets a REWORK that only asks to shorten a FINAL
// paragraph; the workflow must not special-case this (it's the reviewer's job to
// respect FINAL), but the harness checks the copywriter ran on the right model/effort
// and that fe-page only started after copy-hero was done.
const CONTENT_SCENARIO = scenario === 'content'

function mkAgent() {
  return async function agent(prompt, opts = {}) {
    calls.push({ label: opts.label, phase: opts.phase, chars: prompt.length, model: opts.model, effort: opts.effort, hasDocs: prompt.includes('Проверено по документации'), hasBudget: prompt.includes('=== БЕРЕЖЁМ ЛИМИТ'), isDesignerPrompt: prompt.startsWith('Ты — сильный современный продуктовый дизайнер с насмотренностью и вкусом,\nи сейчас ты исполняешь ОДИН дизайн-сабтаск'), isAssistPrompt: prompt.startsWith('Ты — ассистент дизайнера'), isCopywriterPrompt: prompt.startsWith('Ты — копирайтер'), hasNotes: prompt.includes('ЗАМЕТКИ ДИЗАЙНЕРА'), noDraw: prompt.includes('дизайнер рисунок не менял'), hasDepContext: prompt.includes('ЧТО УЖЕ ГОТОВО И НА ЧТО ТЫ ОПИРАЕШЬСЯ') })
    const l = opts.label || ''
    if (l === 'CTO' && DESIGN_SCENARIO) return {
      slug: 'design', architecture: 'A', testPlan: 'T', apiContract: '-', conventions: 'K',
      systemModel: 'research -> 5 directions -> owner pick', modelFindings: 'направления независимы — одна волна',
      docsChecked: [{ library: 'Next.js 16', findings: 'static export' }],
      routing: { needsBA: false, needsDesigner: false },
      subtasks: [
        { id: 'research', role: 'designer', title: 'research', what: 'research dossier', paths: ['design/research/'], dependsOn: [], criteria: [1] },
        { id: 'dir-1', role: 'designer', title: 'direction 1', what: 'direction 1', paths: ['design/d1/'], dependsOn: ['research'], criteria: [2] },
        { id: 'dir-2', role: 'designer', title: 'direction 2', what: 'direction 2', paths: ['design/d2/'], dependsOn: ['research'], criteria: [2] },
        { id: 'compare', role: 'designer', title: 'comparison', what: 'compare', paths: ['design/compare.md'], dependsOn: ['dir-1', 'dir-2'], criteria: [3] },
      ],
    }
    if (l === 'CTO' && CONTENT_SCENARIO) return {
      slug: 'landing-page', architecture: 'A', testPlan: 'T', apiContract: '-', conventions: 'K',
      systemModel: 'copywriter -> hero/faq copy; frontend -> page.tsx reads that copy', modelFindings: 'content decides page structure — fe-page depends on copy-hero, not the other way round',
      docsChecked: [{ library: 'Next.js 16', findings: 'app router static page' }],
      routing: { needsBA: false, needsDesigner: false, needsContent: true },
      subtasks: [
        { id: 'copy-hero', role: 'copywriter', title: 'hero + FAQ copy for the landing page', what: 'write hero/FAQ copy with metaTitle/metaDescription/keywords; the FAQ paragraph is FINAL, do not shorten it', paths: ['content/landing.md'], dependsOn: [], criteria: [1] },
        { id: 'fe-page', role: 'frontend', title: 'build the landing page from the copy', what: 'render content/landing.md sections into page.tsx', paths: ['app/landing/page.tsx'], dependsOn: ['copy-hero'], criteria: [2] },
      ],
    }
    if (l === 'CTO') return {
      slug: 'insights', architecture: 'A', testPlan: 'T', apiContract: 'C', conventions: 'K',
      // scenario 'nodocs': CTO skips context7 — the run must warn, not pretend it checked
      systemModel: scenario === 'nomodel' ? '' : 'UI -> API -> insights_daily; aggregator writes insights_daily',
      modelFindings: scenario === 'nomodel' ? '' : 'модель вскрыла, что в insights_daily никто не пишет — добавлен сабтаск агрегатора',
      docsChecked: scenario === 'nodocs' ? [] : [
        { library: 'Next.js 15.2', findings: 'app router: use server actions, getServerSideProps is legacy' },
        { library: 'Supabase JS 2.45', findings: 'auth.getSession is deprecated in favour of getUser on the server' },
      ],
      routing: { needsBA: true, needsDesigner: true },
      subtasks: [
        { id: 'be-schema', role: 'backend', title: 'schema', what: 'make schema', paths: ['db/'], dependsOn: [], criteria: [1] },
        { id: 'be-api', role: 'backend', title: 'api', what: 'make api', paths: ['api/'], dependsOn: ['be-schema'], criteria: [2] },
        { id: 'fe-list', role: 'frontend', title: 'list', what: 'make list', paths: ['ui/list'], dependsOn: ['be-api'], criteria: [3] },
        { id: 'fe-chart', role: 'frontend', title: 'chart', what: 'make chart', paths: ['ui/chart'], dependsOn: ['be-api'], criteria: [3] },
        { id: 'fe-nav', role: 'frontend', title: 'nav', what: 'nav entry', paths: ['ui/nav'], dependsOn: [], criteria: [] },
        { id: 'ghost', role: 'backend', title: 'ghost', what: 'x', paths: [], dependsOn: ['nope'], criteria: [] },
        { id: 'cyc-a', role: 'backend', title: 'A', what: 'x', paths: [], dependsOn: ['cyc-b'], criteria: [] },
        { id: 'cyc-b', role: 'backend', title: 'B', what: 'x', paths: [], dependsOn: ['cyc-a'], criteria: [] },
      ],
    }
    if (l === 'BA') return {
      approach: 'ok',
      // BA drops one silently (cyc-b) and forgets fe-nav -> must be rescued
      subtasks: [
        { id: 'be-schema', role: 'backend', title: 'schema', what: 'make schema', paths: ['db/'], dependsOn: [], criteria: [1] },
        { id: 'be-api', role: 'backend', title: 'api', what: 'make api', paths: ['api/'], dependsOn: ['be-schema'], criteria: [2] },
        { id: 'fe-list', role: 'frontend', title: 'list', what: 'make list', paths: ['ui/list'], dependsOn: ['be-api'], criteria: [3] },
        { id: 'fe-chart', role: 'frontend', title: 'chart', what: 'make chart', paths: ['ui/chart'], dependsOn: ['be-api'], criteria: [3] },
        { id: 'ghost', role: 'backend', title: 'ghost', what: 'x', paths: [], dependsOn: ['nope'], criteria: [] },
        { id: 'cyc-a', role: 'backend', title: 'A', what: 'x', paths: [], dependsOn: ['cyc-b'], criteria: [] },
        { id: 'cyc-b', role: 'backend', title: 'B', what: 'x', paths: [], dependsOn: ['cyc-a'], criteria: [] },
      ],
      dropped: [], gaps: [],
    }
    if (l === 'Designer') return { spec: 'S', tokens: 'TK', animations: 'AN' }
    if (l.startsWith('setup:')) return { merged: true, detail: 'ok' }
    if (l.startsWith('assist:')) {
      const id = l.slice('assist:'.length)
      // scenario 'design': the first checks of dir-2 find a visual problem -> back to the designer once, then a recheck
      if (DESIGN_SCENARIO && id === 'dir-2') return { done: true, summary: `assist ${id}`, branch: 'b', worktree: 'w', testOutput: 'overflow FAIL @390', filesChanged: ['docs'], designIssues: ['uk-home 390: the hero heading overlaps the photo'] }
      // scenario 'design': the assistant of compare stops before its checks finish -> one continuation, no Fable call
      if (DESIGN_SCENARIO && id === 'compare') return { done: false, summary: 'docs written, checks still running', branch: 'b', worktree: 'w', testOutput: '', blockers: ['stopped while run-checks was running'] }
      return { done: true, summary: `assist ${id}`, branch: 'b', worktree: 'w', testOutput: 'PASS', filesChanged: ['docs'], designIssues: [] }
    }
    if (l.startsWith('drawfix:')) return { done: true, summary: `drawfix ${l}`, branch: 'b', worktree: 'w', designNotes: 'moved the heading below the photo', filesChanged: ['css'] }
    if (l.startsWith('dev:') || l.startsWith('rework:') || l.startsWith('bugfix:')) {
      const id = l.split(':').pop()
      if (devFailFor && id === devFailFor) return { done: false, summary: '', branch: 'b', worktree: 'w', testOutput: '', blockers: ['boom'] }
      if (REWORK2_FAIL && l === 'rework:be-schema#2') return { done: false, summary: '', branch: 'b', worktree: 'w', testOutput: '', blockers: ['ran out of time'] }
      return { done: true, summary: `done ${id}`, branch: 'b', worktree: 'w', testOutput: 'PASS', filesChanged: ['f'], designNotes: `notes ${id}` }
    }
    if (l.startsWith('principal:')) {
      // review limit is 2 (owner, 2026-10-10):
      // scenario 'rework1': be-schema gets REWORK at review 1, APPROVE at review 2 -> no known issue
      // scenario 'rework2': be-schema gets REWORK at both reviews -> final rework, merged, no 3rd review, known issue in the PR
      // scenario 'rework2fail': same, but the final rework does not finish -> failed, dependents blocked
      const m = l.match(/^principal:([^#]+)#(\d+)$/)
      // scenario 'design': dir-1 gets a REWORK with one visual and one paperwork item -> the designer draws, then the assistant;
      // research gets a REWORK with no visual item -> only the assistant works, Fable is not called
      if (DESIGN_SCENARIO && m && m[1] === 'dir-1' && Number(m[2]) === 1) return { verdict: 'REWORK', comments: ['contrast table missing', 'hero overlaps the photo at 390'], visualComments: ['hero overlaps the photo at 390'] }
      if (DESIGN_SCENARIO && m && m[1] === 'research' && Number(m[2]) === 1) return { verdict: 'REWORK', comments: ['sources not cited'], visualComments: [] }
      // scenario 'content': copy-hero gets a REWORK at round 1 for a FACTUAL fix only
      // (keyword missing from the metaDescription) — not a request to shorten the FINAL
      // paragraph. Round 2 APPROVEs.
      if (CONTENT_SCENARIO && m && m[1] === 'copy-hero' && Number(m[2]) === 1) return { verdict: 'REWORK', comments: ['metaDescription is missing the primary keyword'] }
      if (m && m[1] === 'be-schema') {
        const round = Number(m[2])
        if (scenario === 'rework2' || REWORK2_FAIL || (scenario === 'rework1' && round === 1)) return { verdict: 'REWORK', comments: [`round ${round} issue`] }
      }
      return { verdict: 'APPROVE', comments: [] }
    }
    if (l.startsWith('integrate:')) return { merged: true, detail: 'merged', conflicts: [] }
    if (l.startsWith('qa#')) {
      if (DESIGN_SCENARIO && l === 'qa#1') {
        return { passed: false, criteria: [], bugs: [{ title: 'b-design', steps: 's', expected: 'e', actual: 'a', severity: 'major', assignee: 'designer', subtaskId: 'dir-2' }] }
      }
      if (scenario === 'qabug' && l === 'qa#1') {
        return { passed: false, criteria: [], bugs: [{ title: 'b1', steps: 's', expected: 'e', actual: 'a', severity: 'major', assignee: 'frontend', subtaskId: 'fe-list' }] }
      }
      return { passed: true, criteria: [{ criterion: 'c1', status: 'PASS', evidence: 'saw it' }], bugs: [] }
    }
    if (l === 'PO') return { criteriaVerdict: 'ok', ux: 'fine', improvements: ['more'] }
    if (l === 'pr:create') return { pr: 42, url: 'http://x/42' }
    return { ok: true }
  }
}

const globalsSrc = `
return (async () => {
${body}
})()
`

const logs = []
const fn = new Function('args', 'agent', 'phase', 'log', 'parallel', 'pipeline', globalsSrc)
const result = await fn(
  { brief: 'Сделать раздел Insights', criteria: ['c1', 'c2', 'c3', 'c4'], project: '/repo', baseBranch: 'master', maxParallel: 3 },
  mkAgent(),
  p => logs.push(`[phase] ${p}`),
  m => logs.push(m),
  async fns => Promise.all(fns.map(f => f())),
  async (items, a, b) => Promise.all(items.map(async i => b(await a(i), i))),
)

console.log('--- LOGS ---')
console.log(logs.join('\n'))
console.log('--- RESULT ---')
console.log(JSON.stringify(result, null, 1).slice(0, 2500))
console.log('--- AGENT CALLS ---', calls.length)
const devCalls = calls.filter(c => c.label && c.label.startsWith('dev:'))
console.log('dev prompt chars:', devCalls.map(c => `${c.label}=${c.chars}`).join(' '))
console.log('CTO prompt chars:', calls.find(c => c.label === 'CTO').chars)

// Итоговый PR не мержится без явного autoMerge: шаг finalize (gh pr merge)
// в обычном прогоне — нарушение правила владельца.
const finalizeCalls = calls.filter(c => c.label && c.label.startsWith('finalize:'))
if (finalizeCalls.length) {
  console.log('FAIL: finalize (gh pr merge) вызван без args.autoMerge:', finalizeCalls.map(c => c.label).join(', '))
  process.exitCode = 1
} else if (result && result.pr) {
  console.log('--- MERGE --- PR создан и оставлен открытым (autoMerge не задан): ok')
}

// Fable only draws (owner, 2026-10-14): every drawing step (dev/rework/drawfix/bugfix
// of the designer) runs on claude-fable-5-1 max with the designer prompt; documents,
// checks, evidence and the commit are an assist step on claude-sonnet-5 high with the
// assistant prompt, after every drawing step.
if (DESIGN_SCENARIO) {
  const L = c => c.label || ''
  const drawCalls = calls.filter(c => /^(dev:designer:|bugfix:designer:|drawfix:|rework:)/.test(L(c)))
  const assistCalls = calls.filter(c => L(c).startsWith('assist:'))
  const fails = []
  const badDraw = drawCalls.filter(c => c.model !== 'claude-fable-5-1' || c.effort !== 'max' || !c.isDesignerPrompt || c.isAssistPrompt)
  if (!drawCalls.length || badDraw.length) fails.push('рисунок не на Fable 5.1 Max или не с промптом дизайнера: ' + (badDraw.length ? badDraw : [{ label: 'нет вызовов рисунка' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const badAssist = assistCalls.filter(c => c.model !== 'claude-sonnet-5' || c.effort !== 'high' || !c.isAssistPrompt)
  if (!assistCalls.length || badAssist.length) fails.push('ассистент не на Sonnet 5 high или не с промптом ассистента: ' + (badAssist.length ? badAssist : [{ label: 'нет вызовов ассистента' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const fableOther = calls.filter(c => c.model === 'claude-fable-5-1' && !drawCalls.includes(c) && c.label !== 'Designer')
  if (fableOther.length) fails.push('на Fable ушло не рисование: ' + fableOther.map(c => c.label).join(', '))
  // after every drawing step its assistant step follows, and it gets the designer's notes
  const idx = l => calls.findIndex(c => c.label === l)
  for (const d of drawCalls) {
    const fix = L(d).match(/^drawfix:(.+?)(:\d+)?$/)
    const want = fix ? `assist:${fix[1]}:recheck${fix[2] || ''}` : `assist:${L(d).replace(/^(?:dev:designer|bugfix:designer|rework):/, '')}`
    const a = calls.find(c => c.label === want)
    if (!a || idx(want) < idx(L(d))) fails.push(`после ${L(d)} нет шага ${want}`)
    else if (!a.hasNotes) fails.push(`${want} не получил заметки дизайнера`)
  }
  const expect = [
    ['rework:dir-1#1', true, 'визуальное замечание ревью -> рисует дизайнер'],
    ['assist:dir-1#1', true, 'после доработки рисунка -> ассистент'],
    ['rework:research#1', false, 'замечание ревью без визуальной части -> Fable не вызывается'],
    ['assist:research#1', true, 'замечание ревью без визуальной части -> дорабатывает ассистент'],
    ['drawfix:dir-2', true, 'проверки нашли визуальную проблему -> один проход дизайнера'],
    ['assist:dir-2:recheck', true, 'после правки дизайнера -> повторная проверка ассистента'],
    ['bugfix:designer:fix-1-1', true, 'баг QA на дизайнере -> рисует дизайнер'],
    ['assist:fix-1-1', true, 'после баг-фикса дизайнера -> ассистент'],
    ['assist:compare:cont', true, 'ассистент не закончил -> одно продолжение ассистента'],
  ]
  for (const [l, present, why] of expect) if ((idx(l) >= 0) !== present) fails.push(`${why}: ${l} ${present ? 'отсутствует' : 'не должен вызываться'}`)
  const fableAfterStall = calls.filter(c => c.model === 'claude-fable-5-1' && /compare/.test(L(c)) && L(c) !== 'dev:designer:compare')
  if (fableAfterStall.length) fails.push('остановка ассистента стоила вызова Fable: ' + fableAfterStall.map(c => c.label).join(', '))
  const dir1 = (result.subtasks || []).find(s => s.id === 'dir-1')
  if (!dir1 || dir1.status !== 'done') fails.push(`dir-1 не влит: ${JSON.stringify(dir1)}`)
  const noDraw = calls.find(c => c.label === 'assist:research#1')
  if (noDraw && !noDraw.noDraw) fails.push('assist:research#1 не знает, что рисунок в этом раунде не менялся')
  if (result.status !== 'DONE') fails.push(`статус прогона ${result.status}, ожидался DONE`)
  if (fails.length) {
    console.log('FAIL: ' + fails.join('\nFAIL: '))
    process.exitCode = 1
  } else {
    console.log(`--- DESIGN --- рисунок: ${drawCalls.length} вызов(ов) на claude-fable-5-1 max; ассистент: ${assistCalls.length} на claude-sonnet-5 high; доработка без визуальных замечаний не трогает Fable; визуальная проблема из проверок -> один проход дизайнера + перепроверка: ok`)
  }
}
const designerSpec = calls.find(c => c.label === 'Designer')
if (designerSpec && (designerSpec.model !== 'claude-fable-5-1' || designerSpec.effort !== 'max')) {
  console.log(`FAIL: дизайн-спека не на Fable 5.1 Max (model=${designerSpec.model}, effort=${designerSpec.effort})`)
  process.exitCode = 1
}

// Content decides structure, not the other way round (owner, 2026-10-19 / GOS-94):
// the copywriter subtask runs on Sonnet 5 high with the copywriter prompt, and the
// dependent frontend subtask must only start AFTER the copywriter's subtask is
// integrated (it must see the copywriter's summary in its dependency context).
if (CONTENT_SCENARIO) {
  const L = c => c.label || ''
  const fails = []
  const copyCalls = calls.filter(c => /^(dev:copywriter:|rework:copy-hero)/.test(L(c)))
  const badCopy = copyCalls.filter(c => c.model !== 'claude-sonnet-5' || c.effort !== 'high' || !c.isCopywriterPrompt)
  if (!copyCalls.length || badCopy.length) fails.push('копирайтер не на Sonnet 5 high или не с промптом копирайтера: ' + (badCopy.length ? badCopy : [{ label: 'нет вызовов копирайтера' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const idx = l => calls.findIndex(c => c.label === l)
  const copyDone = idx('dev:copywriter:copy-hero')
  const feStart = idx('dev:frontend:fe-page')
  if (copyDone < 0 || feStart < 0 || feStart < copyDone) fails.push(`fe-page стартовал раньше copy-hero (copy@${copyDone}, fe@${feStart}) — текст должен определять структуру, а не наоборот`)
  const feCall = calls.find(c => c.label === 'dev:frontend:fe-page')
  if (!feCall || !feCall.hasDepContext) fails.push('fe-page не получил сводку зависимости copy-hero (depContext пуст) — фронт не узнает, что написал копирайтер')
  const copyRework = calls.some(c => c.label === 'rework:copy-hero#1')
  if (!copyRework) fails.push('REWORK по copy-hero#1 не вызван сценарием')
  const subtask = (result.subtasks || []).find(s => s.id === 'copy-hero')
  if (!subtask || subtask.status !== 'done') fails.push(`copy-hero не влит: ${JSON.stringify(subtask)}`)
  if (result.status !== 'DONE') fails.push(`статус прогона ${result.status}, ожидался DONE`)
  if (fails.length) {
    console.log('FAIL: ' + fails.join('\nFAIL: '))
    process.exitCode = 1
  } else {
    console.log(`--- CONTENT --- copywriter: ${copyCalls.length} вызов(ов) на claude-sonnet-5 high; fe-page стартовал после copy-hero и получил его сводку: ok`)
  }
}

// Лимит ревью = 2 (решение владельца 10.10.2026): третьего ревью нет никогда.
const third = calls.filter(c => /^principal:[^#]+#([3-9]|\d\d)$/.test(c.label || ''))
if (third.length) {
  console.log('FAIL: третье и следующие ревью при лимите 2:', third.map(c => c.label).join(', '))
  process.exitCode = 1
}
const beSchema = (result.subtasks || []).find(s => s.id === 'be-schema')
if (scenario === 'rework2') {
  const finalRework = calls.some(c => c.label === 'rework:be-schema#2')
  const ok = result.status === 'DONE' && finalRework && beSchema && beSchema.status === 'done' && /not re-reviewed/.test(beSchema.knownIssues || '')
  console.log(ok ? '--- REVIEWS --- 2 REWORK -> финальная доработка -> влит без 3-го ревью, known issue записан: ok'
                 : `FAIL: rework2 — status=${result.status} finalRework=${finalRework} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
} else if (scenario === 'rework2fail') {
  const ok = result.status === 'BLOCKED' && beSchema && beSchema.status === 'failed'
  console.log(ok ? '--- REVIEWS --- финальная доработка не доделана -> сабтаск failed, задача BLOCKED: ok'
                 : `FAIL: rework2fail — status=${result.status} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
} else if (scenario === 'rework1') {
  const ok = result.status === 'DONE' && beSchema && beSchema.status === 'done' && !beSchema.knownIssues
  console.log(ok ? '--- REVIEWS --- REWORK на 1-м, APPROVE на 2-м -> влит без known issue: ok'
                 : `FAIL: rework1 — status=${result.status} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
}

// Модель задачи: приём живёт в промпте, проверить его качество нельзя — но
// владелец обязан ВИДЕТЬ в логе, сработал он или нет. Молчаливое отсутствие
// следа означало бы, что шаг можно тихо пропустить.
const modelLogged = logs.some(l => String(l).includes('выписал задачу как узлы и связи'))
const modelMissWarned = logs.some(l => String(l).includes('не выписал модель задачи'))
if (scenario === 'nomodel') {
  if (!modelMissWarned) {
    console.log('FAIL: systemModel пуст, но прогон об этом не предупредил')
    process.exitCode = 1
  } else {
    console.log('--- MODEL --- пустой systemModel → предупреждение в логе: ok')
  }
} else if (!modelLogged) {
  console.log('FAIL: CTO вернул systemModel, но в логе нет следа о модели задачи')
  process.exitCode = 1
} else {
  console.log('--- MODEL --- модель задачи и её находки записаны в лог: ok')
}

// Budget rules (owner, 2026-10-14): every agent that runs tools (dev, rework, bugfix,
// assist, drawfix, the Principal's reviews, QA) carries them; without the "poll every
// 3-4 min" rule a wait past the 5-minute cache TTL re-writes the whole context at full price.
const executors = calls.filter(c => /^(dev:|rework:|bugfix:|assist:|drawfix:|principal:|qa#)/.test(c.label || ''))
const noBudget = executors.filter(c => !c.hasBudget)
if (!executors.length || noBudget.length) {
  console.log('FAIL: правила «БЕРЕЖЁМ ЛИМИТ» не у всех агентов:', noBudget.map(c => c.label).join(', ') || '(нет вызовов агентов)')
  process.exitCode = 1
} else {
  console.log(`--- BUDGET --- правила «БЕРЕЖЁМ ЛИМИТ» у всех ${executors.length} вызовов агентов (исполнители, ревью, QA): ok`)
}

// Документация (context7): выводы CTO должны дойти до КАЖДОГО разработчика,
// иначе чтение доков ни на что не влияет — план знает, а исполнитель нет.
const devPrompts = calls.filter(c => c.label && (c.label.startsWith('dev:') || c.label.startsWith('bugfix:') || c.label.startsWith('assist:') || c.label.startsWith('drawfix:')))
const warned = logs.some(l => String(l).includes('НЕ отчитался о чтении документации'))
if (scenario === 'nodocs') {
  if (!warned) {
    console.log('FAIL: CTO не вернул docsChecked, но прогон об этом не предупредил')
    process.exitCode = 1
  } else {
    console.log('--- DOCS --- пустой docsChecked → предупреждение в логе: ok')
  }
} else {
  const missing = devPrompts.filter(c => !c.hasDocs).map(c => c.label)
  if (warned || missing.length) {
    console.log('FAIL: выводы context7 не доехали до разработчиков:', missing.join(', ') || '(ложное предупреждение в логе)')
    process.exitCode = 1
  } else {
    console.log(`--- DOCS --- выводы context7 в паспорте у всех ${devPrompts.length} исполнител(ей): ok`)
  }
}

// Маршрутизация по моделям: вызов без model означал бы тихий откат на модель
// сессии — ровно та ошибка, ради которой пиннинг и вводился.
const noModel = calls.filter(c => !c.model || !c.effort)
if (noModel.length) {
  console.log('FAIL: вызовы без модели/effort:', noModel.map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  process.exitCode = 1
} else {
  const byModel = {}
  for (const c of calls) (byModel[`${c.model} effort=${c.effort}`] ||= []).push(c.label)
  console.log('--- MODEL ROUTING ---')
  for (const [m, labels] of Object.entries(byModel)) {
    console.log(`  ${m} (${labels.length}): ${[...new Set(labels.map(l => l.split(':')[0].split('#')[0]))].join(', ')}`)
  }
}