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
// scenario 'design': CTO режет задачу на designer-сабтаски — они обязаны уйти
// на Fable 5.1 с effort max, с промптом дизайнера, а не разработчика.
const DESIGN_SCENARIO = scenario === 'design'

function mkAgent() {
  return async function agent(prompt, opts = {}) {
    calls.push({ label: opts.label, phase: opts.phase, chars: prompt.length, model: opts.model, effort: opts.effort, hasDocs: prompt.includes('Проверено по документации'), isDesignerPrompt: prompt.startsWith('Ты — сильный современный продуктовый дизайнер с насмотренностью и вкусом,\nи сейчас ты исполняешь ОДИН дизайн-сабтаск') })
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
    if (l.startsWith('dev:') || l.startsWith('rework:') || l.startsWith('bugfix:')) {
      const id = l.split(':').pop()
      if (devFailFor && id === devFailFor) return { done: false, summary: '', branch: 'b', worktree: 'w', testOutput: '', blockers: ['boom'] }
      if (REWORK2_FAIL && l === 'rework:be-schema#2') return { done: false, summary: '', branch: 'b', worktree: 'w', testOutput: '', blockers: ['ran out of time'] }
      return { done: true, summary: `done ${id}`, branch: 'b', worktree: 'w', testOutput: 'PASS', filesChanged: ['f'] }
    }
    if (l.startsWith('principal:')) {
      // review limit is 2 (owner, 2026-10-10):
      // scenario 'rework1': be-schema gets REWORK at review 1, APPROVE at review 2 -> no known issue
      // scenario 'rework2': be-schema gets REWORK at both reviews -> final rework, merged, no 3rd review, known issue in the PR
      // scenario 'rework2fail': same, but the final rework does not finish -> failed, dependents blocked
      const m = l.match(/^principal:([^#]+)#(\d+)$/)
      // scenario 'design': dir-1 gets one REWORK round, so the designer rework path is exercised
      if (DESIGN_SCENARIO && m && m[1] === 'dir-1' && Number(m[2]) === 1) return { verdict: 'REWORK', comments: ['contrast table missing'] }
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

// Дизайн на Fable 5.1 Max: каждый designer-вызов (dev/rework/bugfix) должен
// уйти на claude-fable-5-1 с effort max и с промптом дизайнера.
const designerCalls = calls.filter(c => c.label && (c.label.startsWith('dev:designer:') || c.label.startsWith('bugfix:designer:') || (DESIGN_SCENARIO && c.label.startsWith('rework:'))))
if (DESIGN_SCENARIO) {
  const bad = designerCalls.filter(c => c.model !== 'claude-fable-5-1' || c.effort !== 'max' || !c.isDesignerPrompt)
  if (!designerCalls.length || bad.length) {
    console.log('FAIL: designer-сабтаски не на Fable 5.1 Max или не с промптом дизайнера:', (bad.length ? bad : [{ label: 'нет designer-вызовов' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort},designerPrompt=${c.isDesignerPrompt})`).join(', '))
    process.exitCode = 1
  } else {
    console.log(`--- DESIGN --- ${designerCalls.length} designer-вызов(ов) на claude-fable-5-1 effort=max с промптом дизайнера: ok`)
  }
}
const designerSpec = calls.find(c => c.label === 'Designer')
if (designerSpec && (designerSpec.model !== 'claude-fable-5-1' || designerSpec.effort !== 'max')) {
  console.log(`FAIL: дизайн-спека не на Fable 5.1 Max (model=${designerSpec.model}, effort=${designerSpec.effort})`)
  process.exitCode = 1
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

// Документация (context7): выводы CTO должны дойти до КАЖДОГО разработчика,
// иначе чтение доков ни на что не влияет — план знает, а исполнитель нет.
const devPrompts = calls.filter(c => c.label && (c.label.startsWith('dev:') || c.label.startsWith('bugfix:')))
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