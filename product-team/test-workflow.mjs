// Harness: runs product-team.js with mocked workflow globals to validate
// syntax, DAG scheduling, ledger completeness and prompt sizes.
import fs from 'node:fs'

const src = fs.readFileSync(new URL('./product-team.js', import.meta.url), 'utf8')
const body = src.replace(/^export const meta = /m, 'const meta = ')

const scenario = process.argv[2] || 'happy'

const calls = []
let devFailFor = scenario === 'devfail' ? 'fe-list' : scenario === 'depfail' ? 'be-schema' : null

function mkAgent() {
  return async function agent(prompt, opts = {}) {
    calls.push({ label: opts.label, phase: opts.phase, chars: prompt.length, model: opts.model, effort: opts.effort, hasDocs: prompt.includes('Проверено по документации') })
    const l = opts.label || ''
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
      return { done: true, summary: `done ${id}`, branch: 'b', worktree: 'w', testOutput: 'PASS', filesChanged: ['f'] }
    }
    if (l.startsWith('principal:')) {
      // scenario 'rework4': first subtask needs 4 REWORK rounds before APPROVE (limit is 5)
      // scenario 'rework5': first subtask never approved -> must fail after round 5
      const m = l.match(/^principal:([^#]+)#(\d+)$/)
      if (m && m[1] === 'be-schema') {
        const round = Number(m[2])
        if (scenario === 'rework5' || (scenario === 'rework4' && round <= 4)) return { verdict: 'REWORK', comments: [`round ${round} issue`] }
      }
      return { verdict: 'APPROVE', comments: [] }
    }
    if (l.startsWith('integrate:')) return { merged: true, detail: 'merged', conflicts: [] }
    if (l.startsWith('qa#')) {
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