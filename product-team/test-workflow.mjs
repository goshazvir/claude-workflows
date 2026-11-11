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
// (dev/rework/drawfix/bugfix of the designer) must run on Fable 5.2 max with the designer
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
    calls.push({ label: opts.label, phase: opts.phase, chars: prompt.length, model: opts.model, effort: opts.effort, hasDocs: prompt.includes('Verified against the documentation'), hasBudget: prompt.includes('=== BUDGET RULES'), isDesignerPrompt: prompt.startsWith('You are a strong, current product designer with a sharp eye and good\ntaste, and right now you are executing ONE design subtask'), isAssistPrompt: prompt.startsWith('You are the design assistant'), isCopywriterPrompt: prompt.startsWith('You are a copywriter'), hasNotes: prompt.includes("DESIGNER'S NOTES"), noDraw: prompt.includes('did not touch the drawing this pass'), hasDepContext: prompt.includes('WHAT IS ALREADY DONE AND WHAT YOU DEPEND ON') })
    const l = opts.label || ''
    if (l === 'CTO' && DESIGN_SCENARIO) return {
      slug: 'design', architecture: 'A', testPlan: 'T', apiContract: '-', conventions: 'K',
      systemModel: 'research -> 5 directions -> owner pick', modelFindings: 'directions are independent — one wave',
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
      modelFindings: scenario === 'nomodel' ? '' : 'the model exposed that nothing writes to insights_daily — added an aggregator subtask',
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
  { brief: 'Build the Insights section', criteria: ['c1', 'c2', 'c3', 'c4'], project: '/repo', baseBranch: 'master', maxParallel: 3 },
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

// The final PR does not merge without explicit autoMerge: a finalize step
// (gh pr merge) in a normal run would violate the owner's rule.
const finalizeCalls = calls.filter(c => c.label && c.label.startsWith('finalize:'))
if (finalizeCalls.length) {
  console.log('FAIL: finalize (gh pr merge) was called without args.autoMerge:', finalizeCalls.map(c => c.label).join(', '))
  process.exitCode = 1
} else if (result && result.pr) {
  console.log('--- MERGE --- PR created and left open (autoMerge not set): ok')
}

// Fable only draws (owner, 2026-10-14): every drawing step (dev/rework/drawfix/bugfix
// of the designer) runs on claude-fable-5-2 max with the designer prompt; documents,
// checks, evidence and the commit are an assist step on claude-sonnet-5 high with the
// assistant prompt, after every drawing step.
if (DESIGN_SCENARIO) {
  const L = c => c.label || ''
  const drawCalls = calls.filter(c => /^(dev:designer:|bugfix:designer:|drawfix:|rework:)/.test(L(c)))
  const assistCalls = calls.filter(c => L(c).startsWith('assist:'))
  const fails = []
  const badDraw = drawCalls.filter(c => c.model !== 'claude-fable-5-2' || c.effort !== 'max' || !c.isDesignerPrompt || c.isAssistPrompt)
  if (!drawCalls.length || badDraw.length) fails.push('drawing not on Fable 5.2 Max or not with the designer prompt: ' + (badDraw.length ? badDraw : [{ label: 'no drawing calls' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const badAssist = assistCalls.filter(c => c.model !== 'claude-sonnet-5' || c.effort !== 'high' || !c.isAssistPrompt)
  if (!assistCalls.length || badAssist.length) fails.push('assistant not on Sonnet 5 high or not with the assistant prompt: ' + (badAssist.length ? badAssist : [{ label: 'no assistant calls' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const fableOther = calls.filter(c => c.model === 'claude-fable-5-2' && !drawCalls.includes(c) && c.label !== 'Designer')
  if (fableOther.length) fails.push('Fable was used for something other than drawing: ' + fableOther.map(c => c.label).join(', '))
  // after every drawing step its assistant step follows, and it gets the designer's notes
  const idx = l => calls.findIndex(c => c.label === l)
  for (const d of drawCalls) {
    const fix = L(d).match(/^drawfix:(.+?)(:\d+)?$/)
    const want = fix ? `assist:${fix[1]}:recheck${fix[2] || ''}` : `assist:${L(d).replace(/^(?:dev:designer|bugfix:designer|rework):/, '')}`
    const a = calls.find(c => c.label === want)
    if (!a || idx(want) < idx(L(d))) fails.push(`no step ${want} after ${L(d)}`)
    else if (!a.hasNotes) fails.push(`${want} did not get the designer's notes`)
  }
  const expect = [
    ['rework:dir-1#1', true, 'a visual review comment -> the designer draws'],
    ['assist:dir-1#1', true, 'after a drawing rework -> the assistant'],
    ['rework:research#1', false, 'a review comment with no visual part -> Fable is not called'],
    ['assist:research#1', true, 'a review comment with no visual part -> the assistant does the rework'],
    ['drawfix:dir-2', true, 'checks found a visual problem -> one designer pass'],
    ['assist:dir-2:recheck', true, 'after the designer\'s fix -> the assistant re-checks'],
    ['bugfix:designer:fix-1-1', true, 'a QA bug on the designer -> the designer draws'],
    ['assist:fix-1-1', true, 'after the designer\'s bug fix -> the assistant'],
    ['assist:compare:cont', true, 'the assistant did not finish -> one assistant continuation'],
  ]
  for (const [l, present, why] of expect) if ((idx(l) >= 0) !== present) fails.push(`${why}: ${l} ${present ? 'missing' : 'should not have been called'}`)
  const fableAfterStall = calls.filter(c => c.model === 'claude-fable-5-2' && /compare/.test(L(c)) && L(c) !== 'dev:designer:compare')
  if (fableAfterStall.length) fails.push('the assistant\'s stall cost a Fable call: ' + fableAfterStall.map(c => c.label).join(', '))
  const dir1 = (result.subtasks || []).find(s => s.id === 'dir-1')
  if (!dir1 || dir1.status !== 'done') fails.push(`dir-1 is not merged: ${JSON.stringify(dir1)}`)
  const noDraw = calls.find(c => c.label === 'assist:research#1')
  if (noDraw && !noDraw.noDraw) fails.push('assist:research#1 does not know the drawing wasn\'t touched this round')
  if (result.status !== 'DONE') fails.push(`run status is ${result.status}, expected DONE`)
  if (fails.length) {
    console.log('FAIL: ' + fails.join('\nFAIL: '))
    process.exitCode = 1
  } else {
    console.log(`--- DESIGN --- drawing: ${drawCalls.length} call(s) on claude-fable-5-2 max; assistant: ${assistCalls.length} on claude-sonnet-5 high; rework with no visual comments doesn't touch Fable; a visual problem from checks -> one designer pass + recheck: ok`)
  }
}
const designerSpec = calls.find(c => c.label === 'Designer')
if (designerSpec && (designerSpec.model !== 'claude-fable-5-2' || designerSpec.effort !== 'max')) {
  console.log(`FAIL: the design spec is not on Fable 5.2 Max (model=${designerSpec.model}, effort=${designerSpec.effort})`)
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
  if (!copyCalls.length || badCopy.length) fails.push('copywriter not on Sonnet 5 high or not with the copywriter prompt: ' + (badCopy.length ? badCopy : [{ label: 'no copywriter calls' }]).map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  const idx = l => calls.findIndex(c => c.label === l)
  const copyDone = idx('dev:copywriter:copy-hero')
  const feStart = idx('dev:frontend:fe-page')
  if (copyDone < 0 || feStart < 0 || feStart < copyDone) fails.push(`fe-page started before copy-hero (copy@${copyDone}, fe@${feStart}) — content must decide structure, not the other way round`)
  const feCall = calls.find(c => c.label === 'dev:frontend:fe-page')
  if (!feCall || !feCall.hasDepContext) fails.push('fe-page did not get copy-hero\'s dependency summary (depContext is empty) — the frontend won\'t know what the copywriter wrote')
  const copyRework = calls.some(c => c.label === 'rework:copy-hero#1')
  if (!copyRework) fails.push('REWORK on copy-hero#1 was not triggered by the scenario')
  const subtask = (result.subtasks || []).find(s => s.id === 'copy-hero')
  if (!subtask || subtask.status !== 'done') fails.push(`copy-hero is not merged: ${JSON.stringify(subtask)}`)
  if (result.status !== 'DONE') fails.push(`run status is ${result.status}, expected DONE`)
  if (fails.length) {
    console.log('FAIL: ' + fails.join('\nFAIL: '))
    process.exitCode = 1
  } else {
    console.log(`--- CONTENT --- copywriter: ${copyCalls.length} call(s) on claude-sonnet-5 high; fe-page started after copy-hero and got its summary: ok`)
  }
}

// Review limit is 2 (owner's decision, 2026-10-10): there is never a third review.
const third = calls.filter(c => /^principal:[^#]+#([3-9]|\d\d)$/.test(c.label || ''))
if (third.length) {
  console.log('FAIL: a third or later review happened despite the limit of 2:', third.map(c => c.label).join(', '))
  process.exitCode = 1
}
const beSchema = (result.subtasks || []).find(s => s.id === 'be-schema')
if (scenario === 'rework2') {
  const finalRework = calls.some(c => c.label === 'rework:be-schema#2')
  const ok = result.status === 'DONE' && finalRework && beSchema && beSchema.status === 'done' && /not re-reviewed/.test(beSchema.knownIssues || '')
  console.log(ok ? '--- REVIEWS --- 2 REWORK -> final rework -> merged without a 3rd review, known issue recorded: ok'
                 : `FAIL: rework2 — status=${result.status} finalRework=${finalRework} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
} else if (scenario === 'rework2fail') {
  const ok = result.status === 'BLOCKED' && beSchema && beSchema.status === 'failed'
  console.log(ok ? '--- REVIEWS --- the final rework was not finished -> subtask failed, task BLOCKED: ok'
                 : `FAIL: rework2fail — status=${result.status} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
} else if (scenario === 'rework1') {
  const ok = result.status === 'DONE' && beSchema && beSchema.status === 'done' && !beSchema.knownIssues
  console.log(ok ? '--- REVIEWS --- REWORK on round 1, APPROVE on round 2 -> merged with no known issue: ok'
                 : `FAIL: rework1 — status=${result.status} be-schema=${JSON.stringify(beSchema)}`)
  if (!ok) process.exitCode = 1
}

// The task's system model: the technique lives in the prompt, its quality can't be
// tested — but the owner must SEE in the log whether it fired or not. A silent
// absence of the trace would mean the step can be skipped unnoticed.
const modelLogged = logs.some(l => String(l).includes('mapped the task as nodes and edges'))
const modelMissWarned = logs.some(l => String(l).includes('did not map the task'))
if (scenario === 'nomodel') {
  if (!modelMissWarned) {
    console.log('FAIL: systemModel is empty, but the run did not warn about it')
    process.exitCode = 1
  } else {
    console.log('--- MODEL --- empty systemModel → logged a warning: ok')
  }
} else if (!modelLogged) {
  console.log('FAIL: CTO returned systemModel, but the log has no trace of the task model')
  process.exitCode = 1
} else {
  console.log('--- MODEL --- the task model and its findings are logged: ok')
}

// Budget rules (owner, 2026-10-14): every agent that runs tools (dev, rework, bugfix,
// assist, drawfix, the Principal's reviews, QA) carries them; without the "poll every
// 3-4 min" rule a wait past the 5-minute cache TTL re-writes the whole context at full price.
const executors = calls.filter(c => /^(dev:|rework:|bugfix:|assist:|drawfix:|principal:|qa#)/.test(c.label || ''))
const noBudget = executors.filter(c => !c.hasBudget)
if (!executors.length || noBudget.length) {
  console.log('FAIL: the BUDGET RULES are not on every agent:', noBudget.map(c => c.label).join(', ') || '(no agent calls)')
  process.exitCode = 1
} else {
  console.log(`--- BUDGET --- the BUDGET RULES are on all ${executors.length} agent calls (executors, review, QA): ok`)
}

// Documentation (context7): the CTO's findings must reach EVERY developer, or
// reading the docs changes nothing — the plan knows, but the executor doesn't.
const devPrompts = calls.filter(c => c.label && (c.label.startsWith('dev:') || c.label.startsWith('bugfix:') || c.label.startsWith('assist:') || c.label.startsWith('drawfix:')))
const warned = logs.some(l => String(l).includes('did NOT report reading the documentation'))
if (scenario === 'nodocs') {
  if (!warned) {
    console.log('FAIL: CTO returned no docsChecked, but the run did not warn about it')
    process.exitCode = 1
  } else {
    console.log('--- DOCS --- empty docsChecked → logged a warning: ok')
  }
} else {
  const missing = devPrompts.filter(c => !c.hasDocs).map(c => c.label)
  if (warned || missing.length) {
    console.log('FAIL: the context7 findings did not reach the developers:', missing.join(', ') || '(a false warning in the log)')
    process.exitCode = 1
  } else {
    console.log(`--- DOCS --- context7 findings are in the passport of all ${devPrompts.length} executor(s): ok`)
  }
}

// Model routing: a call with no model would mean a silent fallback to the
// session's model — exactly the mistake pinning was introduced to prevent.
const noModel = calls.filter(c => !c.model || !c.effort)
if (noModel.length) {
  console.log('FAIL: calls with no model/effort:', noModel.map(c => `${c.label}(model=${c.model},effort=${c.effort})`).join(', '))
  process.exitCode = 1
} else {
  const byModel = {}
  for (const c of calls) (byModel[`${c.model} effort=${c.effort}`] ||= []).push(c.label)
  console.log('--- MODEL ROUTING ---')
  for (const [m, labels] of Object.entries(byModel)) {
    console.log(`  ${m} (${labels.length}): ${[...new Set(labels.map(l => l.split(':')[0].split('#')[0]))].join(', ')}`)
  }
}
