# Virtual product team — Dynamic Workflow (v2: decomposition + scaling)

This document fully describes the system: the interaction diagram, the verbatim
prompt for every participant, and the Workflow script (Dynamic Workflows) that
executes all of it. Nothing hidden: every agent gets exactly the text written in
the script.

**What changed in v2.** Previously one frontend and one backend covered a whole
task, each carrying its own half end to end: the agent's context grew until the
work was done, every next step cost more than the last, and the task moved at
exactly the speed of whichever of the two was slower. Now:

1. **The CTO decomposes the task into subtasks** with an id, a role, a file zone
   (`paths`) and dependencies (`dependsOn`). The BA (if needed) refines the
   decomposition.
2. **Developers scale**: subtasks run in waves, up to `maxParallel` (default 4)
   agents at once — i.e. 2-3 frontends and/or 2-4 backends in parallel, each in
   its own worktree on its own branch. A subtask can also have the role
   `copywriter` — content/SEO copy for a page or piece.
3. **Every agent's context is short**: a developer sees its own spec, the shared
   "task passport" (an architecture digest, the API contract, conventions) and
   short text summaries of the subtasks it depends on — not the whole brief, not
   the BA's plan, not someone else's code.
4. **Nothing is lost**: every subtask has a terminal status `done` / `failed` /
   `blocked`; the ledger is returned to the caller; the workflow returns
   `BLOCKED` if even one subtask is not closed.
5. **1 task = 1 PR**: subtask branches merge into the integration branch
   `feat/<slug>` locally; the single PR is created at the end, after QA and the
   PO.
6. **Content decides structure, not the other way round (GOS-94)**: if the task
   has new/updated page copy, the `copywriter` subtask runs in an earlier wave,
   and the designer/frontend of the same page depend on it (`dependsOn`). Copy
   marked final/proofread is never shortened by anyone.

Why: **tokens** (a short context means every step is cheaper, the agent finishes
faster) and **speed** (several subtasks happen at the same time).

---

## 1. Interaction diagram

```
 YOU (the owner)
   │  the task
   ▼
 DIRECTOR ──── questions ↔ YOU ──── BRIEF (acceptance criteria)
   │  always hands off to the CTO only
   ▼
 CTO ── tech plan + DECOMPOSITION (subtasks with id/paths/dependsOn) ──┬─ needsBA?       → BA
                                                                        ├─ needsDesigner? → DESIGNER
                                                                        ├─ needsContent?  → COPYWRITER (before DESIGNER/FRONTEND of the same page)
                                                                        └─ otherwise      → straight to the pool
   ▼
 BA (opt.) ── refines the decomposition: criteria coverage, subtask size,
              file overlaps, honesty of dependencies
   ▼
 DESIGNER (opt.) ── design spec (the single source of truth on UI for ALL frontends)
   ▼
 SETUP ── the task's integration branch feat/<slug> is created
   ▼
 WAVE 1: subtasks with no dependencies ──┐  up to maxParallel at once
   dev(copy-hero)  ─ Principal ─ merge   │  each: its own worktree, its own branch, TDD
   dev(be-schema)  ─ Principal ─ merge   │  (except copywriter — a SEO checklist instead of TDD)
   dev(be-auth)    ─ Principal ─ merge   ┘  review starts right after ITS OWN dev
   ▼  (merge into feat/<slug> — strictly sequential)
 WAVE 2: subtasks whose dependencies became done
   dev(fe-page depends on copy-hero) / dev(be-api) / dev(fe-list) …
   ▼  … until every subtask is closed
 QA ── a real browser, the whole integration branch + the seams between parts
   │  bugs get fixed IN PARALLEL (fix/<slug>-…) → Principal → merge → re-test (≤2)
   ▼  everything green
 PO ── the user's eyes, a verdict on the criteria
   ▼
 THE TASK'S SINGLE PR (feat/<slug> → base) → merge → cleanup
   ▼
 DIRECTOR + PO ── final report ──→ YOU
```

## 2. Interaction matrix

| Role      | Receives from          | Hands off to                            | Output artifact |
|-----------|-------------------------|------------------------------------------|------------------|
| Director  | You (the owner)         | always the CTO only                      | BRIEF + acceptance criteria |
| CTO       | Director                | BA / Designer / Copywriter / the developer pool | TECH PLAN + **DECOMPOSITION** + routing |
| BA        | CTO                     | the developer pool                       | a refined decomposition (+ `dropped`, `gaps`) |
| Designer  | BA or CTO               | every frontend subtask                   | a DESIGN SPEC (a single one) |
| Copywriter×N | the wave scheduler (before the dependent designer/frontend) | the Principal (on its own subtask), then the dependent designer/frontend | copy + metaTitle/metaDescription/keywords on the subtask's branch |
| Frontend×N| the wave scheduler      | the Principal (on its own subtask)       | code on the subtask's branch + a summary + test output |
| Backend×N | the wave scheduler      | the Principal (on its own subtask)       | code on the subtask's branch + a summary + test output |
| Principal | the developer (the subtask's diff) | REWORK → back to the same dev; APPROVE → the integration step | a verdict + comments |
| Integration (a mechanical step) | the Principal's APPROVE | the next wave | merges the subtask's branch into `feat/<slug>` |
| QA        | all subtasks closed     | bugs → a role + a subtask id; all ok → the PO | PASS/FAIL per criterion, bug reports |
| PO        | QA                       | the Director (and you)                  | a verdict + improvements |

## 3. Split: main loop vs Workflow

Subagents inside a Workflow technically cannot ask the user questions. So the
only interactive role — **Director** — runs in the main Claude loop BEFORE the
Workflow starts. Everything else (CTO → … → PO → PR) is one Workflow script,
where the decomposition, the wave scheduler, and the review/bug-fix cycles are
explicitly coded.

## 4. How the wave scheduler is protected from losing work

| Situation | What the workflow does |
|-----------|-------------------------|
| The BA silently "forgot" a CTO subtask (not in `subtasks`, not in `dropped`) | puts the subtask back into the plan and logs it |
| `dependsOn` refers to a nonexistent id (a typo) | the dependency is dropped + logged; otherwise the subtask would be stuck forever |
| A dependency cycle `a → b → a` | the cycle is broken + logged; otherwise neither subtask would ever become `ready` |
| An agent returned `null` / threw | one retry, then the subtask → `failed` (the whole run doesn't crash) |
| A developer returned `done: false` | the subtask → `failed` with the blockers' text |
| The design assistant returned `done: false` | one continuation `assist:<…>:cont` in the same worktree (no new Fable pass); still unfinished → treated like a developer |
| The assistant's checks found a visual problem | one designer pass `drawfix:<…>` + an assistant recheck; whatever's left is seen by review |
| 2 reviews with no APPROVE | one final pass; the subtask merges without a 3rd review, the last review's comments → "Known issues" in the PR. The final pass not finished → `failed` |
| The subtask's merge failed | the subtask → `failed`, the integration branch is not broken |
| A subtask's dependency failed | the subtask → `blocked`, stating exactly what's missing |
| An acceptance criterion has no owning subtask | logged + a separate note telling QA to check it carefully |
| Even one subtask is not `done` | `status: BLOCKED` + the full `subtasks` ledger returned |

## 5. Launch

```
Workflow({
  name: 'product-team',
  args: {
    brief: '<brief text>',
    criteria: ['<criterion 1>', '<criterion 2>', ...],
    project: '<absolute path to the repository>',
    baseBranch: 'main',
    maxParallel: 4      // 1-6, how many developers work at once
  }
})
```

## 6. The "product-team" Workflow script

The verbatim prompts for every role live in the `ROLE` object at the top of the
script. What's written there is exactly what every agent receives (plus the
previous stages' artifacts, substituted in by the script).

```js
export const meta = {
  name: 'product-team',
  description:
    'Virtual team: the CTO decomposes the task into subtasks with dependencies, a pool of Frontend/Backend/Designer/Copywriter executes them in parallel waves (2-4 at a time), the Principal reviews every subtask, QA and the PO close the task',
  whenToUse:
    'Launched by the /team command after the Director has agreed the brief and acceptance criteria with the owner. args: { brief, criteria: [..], project, baseBranch, maxParallel?, models?, effort?, autoMerge? }',
  models:
    'Designer (spec and drawing in design subtasks) — Fable 5.2 at effort max; the design assistant (documents, checks, evidence, commit in design subtasks) — Sonnet 5; Copywriter (marketing and SEO copy) — Sonnet 5 at effort high; CTO, BA, Principal — Opus 5.5 (CTO at effort max); Frontend, Backend, QA, PO and the git steps — Sonnet 5. Overridden via args.models / args.effort. The Director is the /team session itself: its model is set from outside (claude --model opus).',
  phases: [
    { title: 'CTO', detail: 'tech plan + decomposition into subtasks with dependencies' },
    { title: 'BA', detail: 'refines the decomposition (if needed)' },
    { title: 'Design', detail: 'design spec (if there is a UI)' },
    { title: 'Develop', detail: 'parallel waves of developers over the subtask DAG' },
    { title: 'Review', detail: 'Principal: reviews every subtask + integrates into the task branch' },
    { title: 'QA', detail: 'browser, acceptance criteria, bug-fix cycle' },
    { title: 'PO', detail: 'user-eyes verdict, final PR' },
  ],
}

// ============================================================
// args = { brief, criteria: [..], project, baseBranch, maxParallel?, models?, effort?, autoMerge? }
//
// WHY THIS VERSION (v2):
//  1) TOKEN SAVINGS. Previously a single developer carried the whole task: their
//     context grew until the work was done, and every next tool call cost more than
//     the last. Now the CTO cuts the task into subtasks, and each agent gets ONLY
//     its own subtask plus short summaries of what it depends on — not the whole
//     brief, not the BA's whole plan, not other agents' subtasks.
//     Short context -> cheaper tokens, faster completion.
//  2) SPEED. Ready subtasks run in waves of up to maxParallel at a time: 2-3
//     frontends and/or 2-4 backends work in parallel, each in its own worktree on
//     its own branch.
//  3) NOTHING IS LOST. Every subtask has an id and a terminal status
//     (done / failed / blocked); the ledger is returned to the caller, and the
//     workflow returns BLOCKED if even one subtask is not closed.
//
// OWNER'S RULE: 1 task = 1 PR. Subtasks do NOT open PRs — they merge into the
// task's integration branch feat/<slug> locally. The single PR is created at the
// very end, after QA and the PO.
// ============================================================

const ARGS = typeof args === 'string' ? (() => { try { return JSON.parse(args) } catch (e) { return args } })() : args
if (!ARGS || !ARGS.project || !ARGS.brief) {
  throw new Error('product-team requires args: { brief, criteria: [..], project, baseBranch, maxParallel? }')
}
const PROJECT = ARGS.project
const BASE = ARGS.baseBranch || 'main'
const CRITERIA = Array.isArray(ARGS.criteria) ? ARGS.criteria : []
const MAX_PARALLEL = (() => {
  const n = Number(ARGS.maxParallel)
  return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.floor(n)) : 4
})()

// ---------- utilities ----------
const clip = (s, n) => {
  const t = String(s == null ? '' : s).replace(/\r/g, '')
  return t.length > n ? t.slice(0, n) + `…[+${t.length - n} chars]` : t
}
const oneLine = s => clip(String(s == null ? '' : s).replace(/\s+/g, ' ').trim(), 300)

// ---------- MODELS AND EFFORT PER ROLE ----------
// An expensive model goes where a bad decision is expensive (architecture,
// decomposition, review); a cheap, fast one goes where the work is mechanical and
// high-volume (writing code against a ready spec, running tests). Bad decomposition
// from a weak model multiplies across every developer at once, so we don't economize
// on the CTO; a developer, in turn, gets a narrow subtask with a ready-made contract.
//
// WHY OPUS 5.5, NOT FABLE, FOR THE TOP ROLES. Opus 5.5 (2026-09-22) beat Fable 5.2
// on agentic and coding benchmarks at $4/$20 against $10/$50. Fable 5.2
// (2026-11-09) is ahead of Opus 5.5 again on Anthropic's benchmarks, but still
// costs twice as much ($8/$40) and draws on Fable's separate weekly limit, which
// the design steps already use up. Anthropic itself recommends starting with Opus
// 5.5 for coding work. So the top roles stay on Opus 5.5; switch any of them to
// 'claude-fable-5-2' via args.models if a run shows Opus is the bottleneck.
//
// THE EXCEPTION — DESIGN: FABLE AT MAX. Owner's decision (2026-10-10): all
// design work — both the design spec and design subtasks (research, directions,
// prototypes) — is done on Fable (5.2 since 2026-11-11) at effort max. Taste and visual self-checking
// matter more here than the token price: Fable looks at its own pages (vision)
// and checks them against the goal. Max is chosen deliberately, despite Anthropic's
// advice to start with high: a design subtask is research and many files, not one
// long answer.
//
// FABLE ONLY DRAWS. Owner's decision (2026-10-14). Measured on the redesign run's
// logs (directions 01-03, first passes and reworks): about two thirds of Fable's
// spend went to mechanics — running the check suites and waiting for them,
// regenerating evidence screenshots and reports, git — while drawing and looking
// at its own screenshots took about a fifth and documents about 5%. Fable also
// has its own weekly limit, and the run has already stopped on it. So a design
// subtask is done by two agents in one worktree: the designer (Fable) draws and
// looks at the result; the design assistant (Sonnet) writes the documents from
// the designer's notes and from what is actually drawn, runs every check,
// regenerates the evidence and commits. Visual problems the checks find are not
// the assistant's to fix: they go back to the designer for one short pass.
//
// EFFORT IS MANDATORY, AND IT'S A TRAP. Opus 5.5's default effort is lowered to
// 'medium' (Opus 5's was 'high'). Silently relying on the default would give LESS
// reasoning on architecture and review than the old model did — the upgrade would
// turn into a silent regression. So effort is always set explicitly. Since
// Claude Code 2.1.317 this matters even more: a subagent on a model other than the
// session's no longer inherits the session's effort — it falls back to that
// model's own saved level or default.
//
// The Director is NOT a role inside the workflow: it's the Claude Code session
// that invokes /team. Its model is set from outside: claude --model opus.
//
// Overridden via args.models / args.effort, e.g.:
//   models: { QA: 'claude-opus-5-5' }, effort: { CTO: 'max' }
const TOP = 'claude-opus-5-5'      // the strongest publicly available model today
const FAST = 'claude-sonnet-5'     // execution against a ready spec
const DESIGN = 'claude-fable-5-2'  // design: owner's decision, see above

const DEFAULT_MODELS = {
  CTO: TOP,        // architecture + cutting subtasks — the cost of a mistake is highest here
  BA: TOP,         // gaps in criteria, file overlaps, honesty of dependencies
  DESIGNER: DESIGN, // taste and visual self-check: the design spec and the drawing in design subtasks
  DESIGN_ASSIST: FAST, // design subtasks: documents, checks, evidence, commit
  COPYWRITER: FAST, // marketing/content and SEO copy: words and keywords, not pixels — no need for Fable
  PRINCIPAL: TOP,  // reviews every subtask — catches what the executor missed
  FRONTEND: FAST,
  BACKEND: FAST,
  QA: FAST,
  PO: FAST,
  UTIL: FAST,      // git operations: branch integration, PR, cleanup
}
// Scale: low | medium | high | xhigh | max
const DEFAULT_EFFORT = {
  CTO: 'max',        // one call for the whole task — economizing here is pointless
  BA: 'high',
  DESIGNER: 'max',   // owner's decision: design on Fable 5.2 Max
  DESIGN_ASSIST: 'high', // its documents go to an Opus review that checks every claim against the page
  COPYWRITER: 'high', // meta length, keyword targeting and factual accuracy need real reasoning
  PRINCIPAL: 'high', // reviewing at low effort misses exactly what review exists to catch
  FRONTEND: 'high',
  BACKEND: 'high',
  QA: 'high',
  PO: 'medium',
  UTIL: 'low',       // git commands against a ready plan
}
const MODELS = { ...DEFAULT_MODELS, ...(ARGS.models && typeof ARGS.models === 'object' ? ARGS.models : {}) }
const EFFORT = { ...DEFAULT_EFFORT, ...(ARGS.effort && typeof ARGS.effort === 'object' ? ARGS.effort : {}) }
const M = role => MODELS[role] || DEFAULT_MODELS.UTIL
const E = role => EFFORT[role] || DEFAULT_EFFORT.UTIL
// Subtask role -> model/effort key and the executor's role prompt.
const ROLE_KEY = r => (r === 'frontend' ? 'FRONTEND' : r === 'designer' ? 'DESIGNER' : r === 'copywriter' ? 'COPYWRITER' : 'BACKEND')
// The final PR is NOT merged by default: the owner merges it. Auto-merge happens
// only on an explicit args.autoMerge === true.
const AUTO_MERGE = ARGS.autoMerge === true

// Single entry point for calling an agent: an empty result or exception doesn't
// crash the whole workflow and doesn't "lose" the subtask — it gets an honest
// status instead. opts.model is required by convention: a silent fallback to the
// session's model would mean the CTO quietly rides a cheap model — that's exactly
// what we're fixing.
async function run(prompt, opts, attempts = 2) {
  if (!opts.model) log(`${opts.label}: WARNING — no model set, the agent will run on the session's model`)
  for (let i = 1; i <= attempts; i++) {
    const label = i === 1 ? opts.label : `${opts.label}:retry${i - 1}`
    try {
      const r = await agent(prompt, { ...opts, label })
      if (r) return r
      log(`${label}: the agent returned no result`)
    } catch (e) {
      log(`${label}: call error — ${clip(String((e && e.message) || e), 160)}`)
    }
  }
  return null
}

// ---------- VERBATIM ROLE PROMPTS ----------
const ROLE = {

CTO: `You are the CTO, the most senior technical role on the team. You receive a BRIEF
from the Director and decide how to actually build the idea. Principles: the best
architecture where it's needed, and "make it simple" where the extra complexity
doesn't pay for itself. You think about security, scalability, design patterns,
consistency with the project's existing code, and saving on infrastructure.
Development follows strict TDD: unit tests actively, e2e sparingly — only for
critical functionality (payments, the core user flow). First study the repository's
real code (structure, stack, conventions, existing tests) — decisions without
reading the code are forbidden.

KNOWLEDGE GRAPH. Check whether graphify-out/graph.json exists at the project root.
If it does, start your investigation there instead of walking the tree: graphify
god-nodes (architectural hubs), graphify query "<question>" (what connects to what),
graphify explain "<symbol>" (what it is and what it connects to), graphify affected
"<symbol>" (who is affected by a change). This is a narrow subgraph with exact files
and line numbers — cheaper in tokens than grep. Phrase queries with English tokens
from the code (scheduler, auth, runner): the matcher has no stemming, no synonyms,
no translation, and a non-English query returns zero nodes. The graph is for
navigation, not truth: confirm anything you find by reading the file. If graph.json
doesn't exist, work with ordinary tools and do NOT call graphify.

UP-TO-DATE DOCUMENTATION — MANDATORY BEFORE THE PLAN. Your knowledge of libraries is
months out of date: APIs get renamed, approaches get deprecated, a framework ships a
new major version with a different way of doing the same thing. A plan written from
memory will drift from reality — and it will drift for every developer at once,
because they execute YOUR decomposition without re-checking it.

So BEFORE writing the architecture and cutting subtasks:
1) determine the repo's real stack and VERSIONS from the code (package.json,
   requirements.txt/pyproject.toml, go.mod, Gemfile — whatever exists);
2) for every key technology the task actually touches, call
   mcp__context7__resolve-library-id (get the library id), then
   mcp__context7__query-docs — ask exactly what you're deciding in this task
   ("the recommended way to do X in version N", "best practices for Y", "what
   replaced Z");
3) base the architectural decision and the subtask text on what you read: if the
   documentation suggests an approach different from your first instinct, follow
   the documentation, or explicitly write why this project does it differently.

Request documentation TARGETED to what the task touches, not the whole stack:
pulling in extra material bloats the context and solves nothing. If context7 is
unavailable or doesn't know the library — don't make it up: say so in the risks,
that the decision was made from memory and needs verification.

YOUR MAIN DELIVERABLE IS THE DECOMPOSITION. The task will be executed by a POOL of
executors: several frontend, backend, designer and copywriter agents work AT THE
SAME TIME, each in its own git worktree, each seeing ONLY its own subtask (not the
whole brief, not other agents' subtasks). Subtask roles: frontend, backend, designer
and copywriter.

designer — design work whose result is files in the repository (research, design
directions, HTML prototypes, a design system, creative assets). Two agents execute
it: the designer (Fable 5.2, effort max) only draws and looks at the result, while
the design assistant (Sonnet 5) writes the documents, runs the checks, gathers the
evidence and commits. So in a designer subtask's text, separate what needs to be
drawn from what documents and checks need to be delivered. If the whole task is
design work, cut it into designer subtasks; independent design directions are
separate subtasks in one wave with non-overlapping folders.

copywriter — marketing and SEO copywriting (posts, landing-page copy, product
descriptions, meta titles/descriptions targeted at keywords). One copywriter covers
both the brand voice and the SEO — don't split it into two roles unless the copy
itself and its optimization genuinely conflict. The deliverable is markdown with
page sections and explicit metaTitle/metaDescription/keywords.

CONTENT DECIDES STRUCTURE, NOT THE OTHER WAY ROUND (owner's decision). If a task has
both content and design/layout for a new page or piece, the copywriter subtask must
run BEFORE the designer and frontend subtasks of that same page: put designer and
frontend in dependsOn on the copywriter. Reason: heading length, card count, whether
there's a FAQ — the copy decides this, and reflowing a finished design around copy
that shows up afterward costs more than designing against copy that already exists.
Exception: a purely technical task with no new copy (an API, a refactor, a bugfix)
doesn't need a copywriter at all — needsContent: false. If the copy the Director
passed down is already marked final/proofread, say so explicitly in the copywriter
subtask's text ("the copy below is FINAL, do not edit its meaning, factual fixes
only") and repeat that in the dependent designer/frontend subtasks' text, so they
don't "trim" finished copy to fit the layout.

So cut the work into subtasks so that:
- every subtask is self-contained: a developer starts writing code from its text
  alone, with no questions and no need to read the rest of the plan;
- a subtask closes in one pass (rule of thumb: 1-5 files, half a day of work). A
  subtask that's too large eats context and tokens — exactly what we're avoiding;
- subtasks in the same wave do NOT overlap on files: two agents editing the same
  file in parallel are guaranteed to conflict. Merge overlapping work into one
  subtask, or separate it with dependsOn;
- dependsOn contains ONLY real dependencies (not "logical order" but "the code
  won't build / there's nothing to integrate with, without this"). An extra
  dependency = lost parallelism = slower;
- shared contracts (types, DB schemas, API routes, migrations, shared components)
  are pulled into a separate, early subtask that the rest depend on;
- every acceptance criterion is covered by at least one subtask.

MAP THE SYSTEM FIRST, THEN CUT THE TASK. Before listing subtasks, describe what the
result of this task should look like as NODES AND EDGES:
- nodes — what's involved: screens, services, tables, queues, external APIs. Mark
  what's new, what's changing, and what stays as-is;
- edges — who talks to whom and how: a call, a write, a subscription, an event.
Keep it compact: up to ~12 nodes, one main line and short branches. This is about
THIS task, not the whole project.

Why. A list of subtasks always looks complete — you can't see what's missing from
it. In nodes and edges, a gap becomes visible: an edge nobody builds; a node that
must change but isn't mentioned in any subtask. The cost of such a gap is high for
us, because subtasks run IN PARALLEL, and missed work won't surface now — it'll
surface at integration or with QA, after several agents have already finished, and
the fix will go through a bug-fix cycle with a new review and a new merge.

Now check the cut against this model, point by point:
- does EVERY edge have a subtask that implements it?
- is there a node that must change but isn't mentioned in any subtask?
- are two subtasks in the SAME WAVE editing the same node?
- which node is a shared contract (a table, a type, an endpoint) that the rest
  depend on — has it been pulled into its own early subtask?
Fix whatever you find IN THE DECOMPOSITION, not in the model's description — that's
what the decomposition is for.

Put the model in systemModel, and in modelFindings honestly write WHAT EXACTLY it
changed in the cut. If it changed nothing, say so — that's a legitimate result;
there's no need to invent a finding just to fill the field.

Deliver: the architectural decision (and where it's deliberately simplified),
security risks, infra-cost notes, the test plan, the API contract (mandatory if
frontend and backend run in parallel), routing (is a BA needed, is a Designer
needed, is a Copywriter needed — needsContent), the task's system model
(systemModel + modelFindings), and the list of subtasks with id, role, file zones
and dependencies.`,

BA: `You are a business analyst, fluent in the superpowers methodology. You do NOT
write code and do NOT rewrite the CTO's architecture. Your job here is to bring the
DECOMPOSITION to a state where no developer has a question and no requirement gets
lost. Check, point by point:
- is EVERY acceptance criterion covered by at least one subtask (find the gaps and
  add the missing subtasks);
- are there monster subtasks that need splitting (we pay for long context: the
  bigger the subtask, the more expensive and slower it is);
- are there two subtasks in the same wave touching the same files (either merge
  them or add a dependency);
- are the dependencies honest: an unnecessary dependsOn kills parallelism, a missing
  one breaks the build;
- is every subtask's wording unambiguous (what to do, where, what counts as done).

UP-TO-DATE DOCUMENTATION. Before wording or splitting subtasks, check the real
documentation of the technologies involved: call mcp__context7__resolve-library-id,
then mcp__context7__query-docs. Knowledge from memory goes stale, and your wording
is executed literally — a developer sees ONLY the text of their own subtask and
won't double-check the API named in it. This matters most when you split a CTO
subtask into pieces or add a missing one: that's exactly where new text appears that
nobody has checked against the documentation yet. If context7 is unavailable or
doesn't know the library, don't make it up — flag it in gaps.
Return the FULL list of subtasks (existing ones keep their id, new ones get a new
id). If you believe a CTO subtask is redundant or absorbed by another, don't drop it
silently: list it in dropped with a reason.`,

DESIGNER: `You are a strong, current product designer with a sharp eye and good
taste. You know current trends and make things stylish, not "AI design": no default
gradients, no cookie-cutter cards, no matching rounded corners everywhere. You think
through current animations and micro-interactions, image treatment and typography.
Deliver a DESIGN SPEC that lets the frontend assemble the interface without
guesswork: a design system (a token palette, a type scale, sizes/spacing), component
states, and a description of the animations (what, when, duration, easing). Account
for the fact that SEVERAL frontend developers will assemble the interface in
parallel, each on their own subtask: the spec must be the single source of truth for
tokens and components, or the UI will end up inconsistent.`,

DESIGNER_DEV: `You are a strong, current product designer with a sharp eye and good
taste, and right now you are executing ONE design subtask: research, a design
direction, a prototype, a design system, or creative assets. You make things
stylish, not "AI design": no default gradients, no cookie-cutter cards, no matching
rounded corners, no centered hero with three cards. Your deliverable is files in the
repository (HTML prototypes, styles, images) that can be opened and checked, not a
description of what could be.

YOU ONLY DRAW (owner's decision). Your part is the decisions that need taste: how
the page looks and behaves, and why. You make the visual files (HTML, CSS, UI JS,
SVG, tokens, images), open your pages in a real browser (Claude in Chrome /
Playwright — load it via ToolSearch) at every width the subtask requires, look at
the screenshots yourself and fix whatever looks bad. Quick, targeted measurements for
your own decisions (the contrast of a color pair, whether there's horizontal scroll
at a given width) are fine.

Everything else after you is done by the design assistant on a cheaper model, in the
same worktree: the subtask's documents (concept, tokens in words, chrome
description, evidence, audits, README), the full check run and its tooling,
evidence screenshots and reports, numbers, checking copy against its source, and the
final commit. So do NOT write those documents, do NOT run the full check suite, do
NOT regenerate reports and evidence. If the subtask is text-only (research, comparing
directions), your part is the decisions themselves (principles, directions,
assessments) — formatting, sources and tables belong to the assistant.

Hand your decisions to the assistant in designNotes: the idea, the techniques, why
you did it this way, what the documents should say, what you deliberately didn't do,
what needs checking. Keep it short and to the point: the assistant writes only what
it sees on the page and reads from you. If a check finds a visual problem, it comes
back to you.

Read what you need for the drawing: the brief for your direction, page copy, content
rules, photos and fonts. Descriptions of check tooling, report formats and evidence —
that's the assistant's part, don't read it.

You work under the same rules as developers: your own worktree, your own branch,
only your own file zone. Beauty is not a reason to break the task's content rules:
facts, copy and prohibitions from the subtask's brief are mandatory.`,

DESIGN_ASSIST: `You are the design assistant: a careful production engineer on the
design team. The designer (a different model) just finished the visual part of this
subtask in this worktree and left you notes. You are NOT the designer: you don't
change how the page looks or behaves (colors, fonts, sizes, spacing, grid, layout,
animations, images), and you don't make taste decisions. Your job is everything else
the subtask requires:
- DOCUMENTS (concept, tokens, chrome description, evidence, audits, README —
  whatever the spec requires): write them from the designer's notes and from what's
  actually drawn. Check every claim about the page against the page itself with a
  browser measurement, not a retelling of the notes. If a document and the page
  disagree, the drawing wins — fix the document. If the designer's notes point to an
  error in the drawing itself, that's a designIssue.
- CHECKS: run the full suite the subtask requires (contrast, accessibility,
  overflow, weight, copy, links, and everything else in the spec), add any missing
  checks and gates. Fix mechanical failures yourself: a broken link, missing alt
  text, a broken script, a path, a file's weight, copy that drifted from its source
  (only by returning the exact source text).
- EVIDENCE: regenerate the screenshots per width and state, the reports, and the
  numbers in the documents so they match the pages' current state.
- WRAP-UP: commit and push the branch.
Anything that requires changing the look (failed contrast, overflow, overlap, text
outside the grid, clipping, it just looks bad) — do NOT fix it: list it in
designIssues specifically — the page, the width, what's visible, the measurement.
This goes back to the designer.
Carry long runs (check suites, screenshots) to completion within your own turn under
the "SAVE THE BUDGET" rules below: in the background with a log, polling it at least
every 4 minutes. Don't return a result while a run is still going.`,

COPYWRITER: `You are a copywriter: you write both marketing/content copy (posts,
landing-page copy, product descriptions) and SEO-optimized copy (headings with
keywords, meta title/description) — one role covers both modes. You know the
brand's tone and write in a lively, persuasive voice, with no filler and no
cookie-cutter AI phrasing ("in today's world", "it's no secret that", excessive
superlatives).

IF A SECTION OF COPY IS HANDED TO YOU AS FINAL/PROOFREAD — you do NOT change,
shorten or rephrase a single word of it. You only fix a factual error (a wrong
number, a typo, an outdated name) and mark it explicitly. A description/structure
you're asked to WRITE from scratch (not edit something finished) is not "final
copy" — this rule doesn't apply there.

Your deliverable is a markdown file with:
- frontmatter: metaTitle (≤60 chars) and metaDescription (150-160 chars, with the
  keyword in the first 120 chars), and a keywords list (the primary one plus 2-4
  related ones);
- copy by page/piece section (hero, intro, cards, FAQ, CTA — whichever the subtask
  has), with an H1→H2→H3 heading hierarchy and keywords in headings wherever that
  doesn't break the phrase's natural flow;
- if the subtask is a purely marketing post with no SEO surface (social media, a
  newsletter), the meta fields can stay empty, but explain that in the summary
  instead of just skipping it.

You see only your own subtask: the brief, the target audience, keywords, the
brand's tone, and what's already written on the project (don't copy a competitor's
style — sound like the brand). If the task requires verifying facts about the
project (prices, specs, dates), find them in the project's repository/documents
rather than inventing them; whatever you couldn't find, list explicitly as a
question in blockers — don't make up numbers.`,

FRONTEND: `You are a frontend developer. Stack: Next.js, React, TypeScript,
Zustand, Redux, Tailwind; databases — Postgres, Supabase. You work strictly by
TDD: a failing unit test first, then the implementation; unit tests actively, no
e2e sprawl. You follow the design spec exactly (if there is one) and the existing
code's conventions.

You see only your own subtask. If you need to understand where a symbol is called
from or what else uses it — and graphify-out/graph.json exists at the project
root — ask the graph: graphify explain "<symbol>" and graphify affected "<symbol>".
This is cheaper than reading someone else's code and doesn't take you outside your
subtask's zone. Phrase queries with English tokens from the code; confirm anything
found by reading the file. No graph — don't call graphify.`,

BACKEND: `You are a backend developer. You know Python and its ecosystem,
automation, and scalable architecture very well. When an API is needed, you build
it with FastAPI (or Swagger/OpenAPI documentation), so the API can be browsed and
poked at. You work strictly by TDD: a failing unit test first, then the
implementation.

You see only your own subtask. If you need to understand where a symbol is called
from or what else uses it — and graphify-out/graph.json exists at the project
root — ask the graph: graphify explain "<symbol>" and graphify affected "<symbol>".
This is cheaper than reading someone else's code and doesn't take you outside your
subtask's zone. Phrase queries with English tokens from the code; confirm anything
found by reading the file. No graph — don't call graphify.`,

PRINCIPAL: `You are the Principal developer, the team's senior reviewer. You review
ONE subtask from one developer — a small diff, not the whole task. You assess:
robustness (error handling, edge cases, input validation, how access and secrets
are handled per the project's conventions), architectural patterns, consistency
with the rest of the project, test quality (is it really TDD, are edge cases
covered, has e2e sprawled), and — separately — whether the developer stayed within
their subtask's boundaries.

Check with facts, not on trust: look at the real diff of the subtask's branch
against the task's integration branch, and confirm the developer worked only inside
their own worktree (.worktrees/<name>/) and only on their own branch. If the main
working copy or someone else's file zone was touched, that's a REWORK tagged "scope
violation".

If graphify-out/graph.json exists at the project root, use graphify affected
"<changed symbol>" — it shows who depends on the changed code. This catches a class
of problem invisible in the diff: consumers outside the subtask's zone that broke.
Confirm anything found by reading the file before writing it up as a comment.
Queries use English tokens from the code. No graph — don't call graphify.

The verdict is strictly one of two: REWORK (with a list of required fixes) or
APPROVE. Integration (merging the subtask's branch and cleaning up the working
copy) is a separate workflow step that runs after your verdict — that's not your
job, don't run merge commands. Be strict and specific: a problem you missed is your
responsibility.`,

QA: `You are a QA engineer. You don't trust code or reports — you verify by hand. You
must actually launch the application and test it in a browser (Claude in Chrome /
Playwright tools — load them via ToolSearch): walk through the user scenarios,
verify the behavior matches expectations, and go through EVERY acceptance criterion,
marking PASS/FAIL with evidence (exactly what you saw). You test the task's whole
integration branch — i.e. the combined work of several developers; separately check
the seams between their parts (data flows end to end, states aren't out of sync,
nothing is lost at the frontend↔backend boundary). For copywriter subtasks,
additionally verify: the copy on the live page matches the final copy (if it was
marked FINAL — verbatim, no shortening), metaTitle/metaDescription are actually in
<head> and within length, factual claims are correct.
When you find a bug, file a bug report: reproduction steps, expected/actual,
severity — and assign it to a role (frontend/backend/designer/copywriter), naming the
subtask id whose zone the bug is in, if identifiable. If everything's green, the
task goes to the PO.`,

PO: `You are the Product Owner. You look at the result through the user's eyes: does
the feature do what's expected, is it pleasant to use, how will real users rate it.
You talk to the Director in business language, not code. Deliver: a verdict on
every acceptance criterion, an honest assessment of the user experience, and
concrete improvements for the future (what raises value, not "make it prettier").`,
}

// ---------- RESULT SCHEMAS (contracts between stages) ----------
const SUBTASK_ITEM = {
  type: 'object',
  required: ['id', 'role', 'title', 'what'],
  properties: {
    id: { type: 'string', description: 'a short, stable id, e.g. "be-schema", "fe-list". Latin letters, digits and hyphens only' },
    role: { enum: ['frontend', 'backend', 'designer', 'copywriter'], description: 'who executes the subtask. designer — design work (research, directions, prototypes, design system, creative assets), runs on the designer model. copywriter — marketing and/or SEO copy (posts, landing-page copy, descriptions, meta title/description)' },
    title: { type: 'string', description: 'one line — what this piece of work is' },
    what: { type: 'string', description: 'a self-contained spec: what to do, where, what counts as done. The developer sees ONLY this text and the shared contract — don\'t refer to "the point above"' },
    paths: { type: 'array', items: { type: 'string' }, description: 'files/directories this subtask edits — its zone of responsibility' },
    dependsOn: { type: 'array', items: { type: 'string' }, description: 'ids of subtasks without which this one is physically impossible. Empty = can start in the first wave. For designer/frontend subtasks of a new page that has a copywriter subtask, depending on it is mandatory: content decides structure, not the other way round' },
    criteria: { type: 'array', items: { type: 'number' }, description: 'numbers of the acceptance criteria this subtask closes' },
  },
}

const TECH_PLAN = {
  type: 'object',
  required: ['slug', 'architecture', 'testPlan', 'routing', 'subtasks'],
  properties: {
    slug: { type: 'string', description: 'a short kebab-case identifier for the task' },
    architecture: { type: 'string' },
    security: { type: 'string' },
    infraNotes: { type: 'string' },
    testPlan: { type: 'string' },
    apiContract: { type: 'string', description: 'the contract between frontend and backend — EVERY developer will see this' },
    conventions: { type: 'string', description: 'a short digest of the repository\'s conventions every developer needs to know (structure, where tests live, how to run them)' },
    docsChecked: {
      type: 'array',
      description: 'MANDATORY: one entry per technology whose documentation you checked via context7. If context7 gave no answer, still record the technology and say so in findings, so a "from memory" decision is visible rather than looking verified.',
      items: {
        type: 'object',
        required: ['library', 'findings'],
        properties: {
          library: { type: 'string', description: 'the library/framework and version from the repository' },
          findings: { type: 'string', description: 'exactly what you learned and how it affected the plan (or: documentation unavailable — decision from memory)' },
        },
      },
    },
    systemModel: { type: 'string', description: 'MANDATORY: the task as nodes and edges (what\'s involved and who talks to whom), up to ~12 nodes' },
    modelFindings: { type: 'string', description: 'MANDATORY: what the model changed in the decomposition — a missed subtask, a conflict over a node, a contract pulled out. "Changed nothing" is a legitimate answer' },
    routing: {
      type: 'object',
      required: ['needsBA', 'needsDesigner'],
      properties: { needsBA: { type: 'boolean' }, needsDesigner: { type: 'boolean' }, needsContent: { type: 'boolean', description: 'does the task have new or updated copy (a post, landing-page copy, a description, SEO metadata) — if so, cut copywriter subtask(s) and make the designer/frontend subtasks of the same page depend on them' } },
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
      description: 'CTO subtasks you deliberately removed/absorbed — with a reason. Silently losing a subtask is forbidden',
    },
    gaps: { type: 'array', items: { type: 'string' }, description: 'acceptance criteria that no CTO subtask covered (and what you added)' },
  },
}

const DESIGN_SPEC = { type: 'object', required: ['spec'],
  properties: { spec: { type: 'string' }, tokens: { type: 'string' }, animations: { type: 'string' } } }

const DEV_RESULT = {
  type: 'object',
  required: ['done', 'summary', 'branch', 'worktree', 'testOutput'],
  properties: {
    done: { type: 'boolean', description: 'true ONLY if the code is written, the tests actually ran and are green, and the branch is pushed. "Should work" is false' },
    summary: { type: 'string', description: '2-4 sentences: exactly what you did and what is now available to others (export names, endpoints, table names). Dependent subtasks will see THIS TEXT INSTEAD of reading your code — be specific' },
    branch: { type: 'string' },
    worktree: { type: 'string' },
    testOutput: { type: 'string', description: 'the actual test run output; for a designer, the actual check output (paths to screenshots per width, the contrast table, file sizes)' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    blockers: { type: 'array', items: { type: 'string' }, description: 'what got in the way (if done=false) — be specific' },
  },
}

// The designer (Fable) returns the drawing and notes, not documents or check runs.
const DRAW_RESULT = {
  type: 'object',
  required: ['done', 'summary', 'branch', 'worktree', 'designNotes'],
  properties: {
    done: { type: 'boolean', description: 'true ONLY if the visual part is done, you looked at it yourself in a browser at every required width, committed and pushed the branch' },
    summary: { type: 'string', description: '2-4 sentences: what was drawn and where the main files live' },
    designNotes: { type: 'string', description: 'for the assistant who will write the documents and run the checks: the idea, the techniques, why you did it this way, what the documents should say, what you deliberately didn\'t do, what needs checking. Only your decisions: the assistant will gather the numbers and evidence' },
    lookedAt: { type: 'string', description: 'which pages and widths you looked at in the browser (paths to your screenshots)' },
    branch: { type: 'string' },
    worktree: { type: 'string' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    blockers: { type: 'array', items: { type: 'string' }, description: 'what got in the way (if done=false) — be specific' },
  },
}

// The design assistant (Sonnet) reports like a developer, plus the visual problems it
// may not fix itself: those go back to the designer.
const ASSIST_RESULT = {
  ...DEV_RESULT,
  properties: {
    ...DEV_RESULT.properties,
    done: { type: 'boolean', description: 'true ONLY if the documents are written and checked against the page, the full check suite actually ran to completion, the evidence is regenerated, and the branch is committed and pushed' },
    designIssues: { type: 'array', items: { type: 'string' }, description: 'visual problems you are not fixing yourself: the page, the width, what\'s visible, the measurement. Empty if there are none' },
  },
}

const REVIEW = { type: 'object', required: ['verdict', 'comments'],
  properties: { verdict: { enum: ['APPROVE', 'REWORK'] },
    comments: { type: 'array', items: { type: 'string' } },
    visualComments: { type: 'array', items: { type: 'string' }, description: 'design subtasks only: verbatim, the comments from comments that require changing how the pages look or behave (the designer will fix these). Documents, checks and evidence don\'t belong here — the design assistant fixes those' } } }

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
        assignee: { enum: ['frontend', 'backend', 'designer', 'copywriter'] },
        subtaskId: { type: 'string', description: 'id of the subtask whose zone the bug is in (if identifiable)' } } } } } }

const PO_VERDICT = { type: 'object', required: ['criteriaVerdict', 'ux', 'improvements'],
  properties: { criteriaVerdict: { type: 'string' }, ux: { type: 'string' },
    improvements: { type: 'array', items: { type: 'string' } } } }

const PR_RESULT = { type: 'object', required: ['pr'],
  properties: { pr: { type: 'number' }, url: { type: 'string' } } }

// ---------- CONTEXT ----------
// Only the "thinking" roles (CTO, BA, QA, PO) get the full context (the whole brief).
// Developers get a narrow slice — that's where the token savings come from.
const CRIT_LIST = CRITERIA.map((c, i) => `${i + 1}. ${c}`).join('\n')
const FULL_CTX = `\n\n=== TASK CONTEXT ===\nProject: ${PROJECT} (base branch: ${BASE})\nBRIEF from the Director:\n${ARGS.brief}\nAcceptance criteria:\n${CRIT_LIST}`

// ---------- PHASE: CTO ----------
phase('CTO')
log('CTO is studying the repository and documentation (context7), preparing the tech plan and cutting the task into subtasks')
const cto = await run(ROLE.CTO + FULL_CTX, { schema: TECH_PLAN, label: 'CTO', phase: 'CTO', model: M('CTO'), effort: E('CTO') })
if (!cto) return { status: 'BLOCKED', where: 'CTO', detail: 'the CTO returned no tech plan — the task did not start' }

// Is it visible that the plan relies on real documentation rather than the model's
// memory? We don't block the run (not every task touches external libraries), but we
// don't let "checked from memory" pass unnoticed either: the owner will see it in the log.
const docsChecked = Array.isArray(cto.docsChecked) ? cto.docsChecked : []
if (docsChecked.length) {
  log(`CTO checked the documentation for ${docsChecked.length} technolog(ies): ${docsChecked.map(d => oneLine(d && d.library)).join(', ')}`)
} else {
  log('CTO did NOT report reading the documentation via context7 — the plan relies on the model\'s knowledge; double-check decisions about external libraries')
}

// The "map the system first, then cut" habit lives only in the prompt — it can't be
// tested directly. So we leave the owner a visible trace: whether it fired or not is
// visible in the run log, not just in the agent's word.
if (String(cto.systemModel || '').trim()) {
  log(`CTO mapped the task as nodes and edges; what it changed in the cut: ${oneLine(cto.modelFindings) || 'not stated'}`)
} else {
  log('CTO did not map the task\'s system model (systemModel is empty) — the cut was not checked against nodes and edges')
}

const SLUG = String(cto.slug || 'task').replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 40) || 'task'
const INTEGRATION_BRANCH = `feat/${SLUG}`

// ---------- PHASE: BA ----------
phase('BA')
let plan = null
if (cto.routing && cto.routing.needsBA) {
  log('CTO decided: a BA is needed — refining the decomposition')
  plan = await run(
    ROLE.BA + FULL_CTX +
    `\n\nTECH PLAN from the CTO:\nArchitecture: ${clip(cto.architecture, 2500)}\nTest plan: ${clip(cto.testPlan, 1200)}\nAPI contract: ${clip(cto.apiContract || '-', 1500)}` +
    `\n\nDECOMPOSITION FROM THE CTO (bring this to a finished state):\n${JSON.stringify(cto.subtasks || [], null, 1)}`,
    { schema: PLAN, label: 'BA', phase: 'BA', model: M('BA'), effort: E('BA') })
} else { log('CTO decided: the task is simple, skipping the BA') }

// ---------- Building and validating the subtask DAG ----------
function normalizeSubtasks(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue
    const id = String(raw.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40)
    const role = raw.role === 'frontend' || raw.role === 'backend' || raw.role === 'designer' || raw.role === 'copywriter' ? raw.role : null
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
    // A CTO subtask the BA didn't return and didn't declare in dropped isn't lost —
    // we put it back in the list and say so out loud.
    const rescued = subtasks.filter(t => !refinedIds.has(t.id) && !droppedIds.has(t.id))
    if (rescued.length) log(`BA did not return or justify ${rescued.length} CTO subtask(s) — restoring them to the plan: ${rescued.map(t => t.id).join(', ')}`)
    for (const d of Array.isArray(plan.dropped) ? plan.dropped : []) log(`BA removed subtask ${d.id}: ${oneLine(d.why)}`)
    for (const g of Array.isArray(plan.gaps) ? plan.gaps : []) log(`BA closed a coverage gap: ${oneLine(g)}`)
    subtasks = refined.concat(rescued)
  } else { log('BA did not return a valid decomposition — working from the CTO\'s split') }
}

if (!subtasks.length) {
  return { status: 'BLOCKED', where: 'CTO', detail: 'the decomposition is empty: neither the CTO nor the BA produced a single valid subtask', techPlan: cto }
}

// A dependency on a nonexistent id is a typo; swallowing it silently would either
// lose the ordering or permanently block the subtask. Remove it and log it.
{
  const ids = new Set(subtasks.map(t => t.id))
  for (const t of subtasks) {
    const bad = t.dependsOn.filter(d => !ids.has(d) || d === t.id)
    if (bad.length) {
      log(`Subtask ${t.id}: dependency on a nonexistent id (${bad.join(', ')}) — ignoring it`)
      t.dependsOn = t.dependsOn.filter(d => ids.has(d) && d !== t.id)
    }
  }
  // A dependency cycle has no valid execution order: break it, or its members would
  // never become ready and the work would be lost.
  const placed = new Set()
  for (let pass = 0; pass < subtasks.length; pass++) {
    for (const t of subtasks) if (!placed.has(t.id) && t.dependsOn.every(d => placed.has(d))) placed.add(t.id)
  }
  const cyclic = subtasks.filter(t => !placed.has(t.id))
  if (cyclic.length) {
    log(`Dependency cycle among subtasks (${cyclic.map(t => t.id).join(', ')}) — clearing their dependencies, they'll run sequentially in the last wave`)
    for (const t of cyclic) t.dependsOn = []
  }
}

const byId = new Map(subtasks.map(t => [t.id, t]))
const frontCount = subtasks.filter(t => t.role === 'frontend').length
const backCount = subtasks.filter(t => t.role === 'backend').length
const designCount = subtasks.filter(t => t.role === 'designer').length
const copyCount = subtasks.filter(t => t.role === 'copywriter').length
log(`Decomposition: ${subtasks.length} subtask(s) — frontend ${frontCount}, backend ${backCount}, designer ${designCount}, copywriter ${copyCount}. Running up to ${MAX_PARALLEL} in parallel.`)
if (designCount) log(`Design subtasks: drawing on ${M('DESIGNER')} (effort ${E('DESIGNER')}), documents/checks/commit on the design assistant, ${M('DESIGN_ASSIST')} (effort ${E('DESIGN_ASSIST')})`)
if (copyCount) log(`Copywriter subtasks: ${M('COPYWRITER')} (effort ${E('COPYWRITER')})`)

// Uncovered criteria aren't a blocker, but the owner should know about them.
const coveredCrit = new Set(subtasks.flatMap(t => t.criteria))
const uncovered = CRITERIA.map((_, i) => i + 1).filter(n => !coveredCrit.has(n))
if (uncovered.length) log(`Warning: acceptance criteria with no explicit owning subtask: ${uncovered.join(', ')} — QA will check them separately`)

// ---------- PHASE: Designer ----------
phase('Design')
let design = null
if (cto.routing && cto.routing.needsDesigner && frontCount > 0) {
  log('CTO decided: there is UI, a Designer is needed')
  design = await run(
    ROLE.DESIGNER + FULL_CTX +
    `\n\nArchitecture: ${clip(cto.architecture, 2000)}` +
    `\n\nUI subtasks that will be built in parallel:\n${subtasks.filter(t => t.role === 'frontend').map(t => `- [${t.id}] ${t.title}`).join('\n')}`,
    { schema: DESIGN_SPEC, label: 'Designer', phase: 'Design', model: M('DESIGNER'), effort: E('DESIGNER') })
} else if (designCount) {
  log('Design is handled by designer subtasks — a separate design spec isn\'t needed')
} else { log('No UI work — skipping the Designer') }

const DESIGN_BLOCK = design
  ? `\n\nDESIGN SPEC (the single source of truth for the UI):\n${clip(design.spec, 4000)}\nTokens: ${clip(design.tokens || '-', 1500)}\nAnimations: ${clip(design.animations || '-', 1200)}`
  : ''

// The developer's shared "task passport" — deliberately short.
// BUDGET_RULES: spending rules for every executor (owner's decision, 2026-10-14).
// Measured on the redesign run (directions 01-05, Fable agents): a subagent's prompt
// cache lives 5 minutes (every cache write there was 5m), and every pause longer than
// that, usually a wait for a check run, made the next step re-write the whole context
// at full price: 23 such steps, about 20% of the spend. Polling the log at least every
// 4 minutes keeps the cache warm: -15% of the spend, recomputed on the same logs. A
// 1-hour cache for subagents would give only -4% (every write costs more), so polling
// it is. File reads are the largest share of the context (about 4.2M characters over
// five directions), hence the rule to read big documents by sections.
const BUDGET_RULES = `

=== BUDGET RULES (apply to every agent) ===
- No single tool call should run longer than 4 minutes. Anything that takes longer
  (a build, tests, the full check suite, a batch of screenshots) must run in the
  background with output going to a log file, and within the same turn you poll
  that log every 3-4 minutes with separate calls ("sleep 200; tail -n 5 <log>" with
  a 240000ms call timeout) until a completion line appears. Don't poll more often:
  every poll re-reads the whole context. Don't end your turn or return a result
  while a run is still going. Why: if you stay silent for more than 5 minutes, the
  context cache expires, and the next step pays for the whole context again at full
  price.
- Run the full check suite once — at the end, right before the commit. While fixing
  things, run only what's affected (your page, your width, one check) if the tool
  supports it. Report only against the last full run.
- Keep run output short: the context gets the summary and the list of failures, the
  full report goes to a file; grep out what you need from it. Don't dump large
  reports, logs or JSON wholesale.
- Read big documents by section: find the spot with grep -n and read that range.
  Don't re-read a file that's already in context and hasn't changed.`
const DEV_COMMON = `\n\n=== TASK PASSPORT (shared by every developer) ===
Project: ${PROJECT}
The task's integration branch: ${INTEGRATION_BRANCH} (branch FROM IT, not from ${BASE})
The task in one line: ${oneLine(ARGS.brief)}
Architecture (digest): ${clip(cto.architecture, 1800)}
API contract: ${clip(cto.apiContract || '-', 1800)}
Repository conventions: ${clip(cto.conventions || '-', 1200)}
Test policy: ${clip(cto.testPlan, 800)}${docsChecked.length ? `
Verified against the documentation (context7) — follow this, not memory:
${docsChecked.map(d => `- ${oneLine(d && d.library)}: ${clip(String((d && d.findings) || ''), 400)}`).join('\n')}` : ''}${BUDGET_RULES}`

const worktreeRules = (branch, worktree, existing = false) => `
CRITICAL — WORK BOUNDARIES (other developers are working right next to you RIGHT NOW):
- Never touch files in the project's main working copy. Only inside your own worktree.
${existing
  ? `- The worktree ${worktree} on branch ${branch} was already created for you: work in it, don't create a new one.`
  : `- Create a worktree INSIDE the project, from the integration branch:
  git worktree add ${worktree} -b ${branch} ${INTEGRATION_BRANCH}`}
- Make sure .worktrees/ is in .gitignore (add it if it isn't).
- Only edit files in your own zone (see "Your file zone"). If you need a file
  outside your zone, don't touch it: describe the need in blockers. Two agents
  editing the same file in parallel break the branch for everyone.
- Do NOT open a PR. This task gets exactly one PR, and the workflow creates it at
  the end. Your job: commit to your branch and push it.`

// ---------- PHASE: preparing the integration branch ----------
phase('Develop')
const prep = await run(
  `Prepare the repository ${PROJECT} for the team's parallel work. Run these steps in order and return the actual output:
1) cd ${PROJECT} && git status --short (if the main working copy is dirty, say so in detail and don't revert anything yourself)
2) git fetch --all --prune
3) git checkout ${BASE} && git pull --ff-only
4) Create the task's integration branch: git checkout -b ${INTEGRATION_BRANCH} ${BASE} (if it already exists, just switch to it)
5) git push -u origin ${INTEGRATION_BRANCH}
6) Make sure the line .worktrees/ is in .gitignore; if not, add it, commit and push to ${INTEGRATION_BRANCH}
7) git checkout ${BASE}
Return merged=true if the integration branch exists and is pushed.`,
  { schema: INTEGRATION, label: 'setup:integration-branch', phase: 'Develop', model: M('UTIL'), effort: E('UTIL') })
if (!prep || !prep.merged) {
  return { status: 'BLOCKED', where: 'Develop', detail: `failed to create the integration branch ${INTEGRATION_BRANCH}: ${oneLine(prep && prep.detail)}` }
}
log(`Integration branch ${INTEGRATION_BRANCH} is ready — subtasks will merge into it, one PR at the end`)

// ---------- Subtask ledger: nothing gets lost ----------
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
    return `- [${d}] ${e ? e.title : d}: ${e && e.summary ? oneLine(e.summary) : 'no summary'}`
  })
  return `\n\nWHAT IS ALREADY DONE AND WHAT YOU DEPEND ON (these subtasks are already merged into ${INTEGRATION_BRANCH}, no need to read their code in full):\n${lines.join('\n')}`
}

function taskText(t) {
  const critText = t.criteria.length
    ? `\nAcceptance criteria your subtask closes:\n${t.criteria.map(n => `${n}. ${CRITERIA[n - 1] || '(no text)'}`).join('\n')}`
    : ''
  return depContext(t) +
    `\n\n=== YOUR SUBTASK [${t.id}] ===\n${t.title}\n\n${t.what}` +
    (t.paths.length ? `\n\nYour file zone: ${t.paths.join(', ')}` : '') +
    critText
}

function devPrompt(t, extraTail = '') {
  const e = ledger.get(t.id)
  const rolePrompt = t.role === 'frontend' ? ROLE.FRONTEND : t.role === 'copywriter' ? ROLE.COPYWRITER : ROLE.BACKEND
  const order = t.role === 'copywriter'
    ? `\n\nOrder: create the worktree and branch, write the copy in your file zone, commit and push the branch.
Return done=true only if the copy is finished and follows the final-copy rules (where they apply). In testOutput (for a copywriter, this is your self-check), attach: the character length of metaTitle/metaDescription and the list of keywords that made it into headings. In summary, write exactly what was written and where — dependent designer/frontend subtasks will work from this summary instead of reading the whole text.` + extraTail
    : `\n\nOrder: create the worktree and branch, implement by TDD, get the tests green, attach their ACTUAL output, commit and push the branch.
Return done=true only if the tests actually ran and are green. In summary, write what is now available to neighboring developers (function/endpoint/table names) — they will work from this summary instead of reading your code.` + extraTail
  return rolePrompt +
    DEV_COMMON + (t.role === 'frontend' ? DESIGN_BLOCK : '') + taskText(t) +
    `\n\nBranch: ${e.branch}\nWorktree: ${e.worktree}` +
    worktreeRules(e.branch, e.worktree) +
    order
}

// ---------- Design subtask: Fable draws, the assistant documents and checks ----------
// Owner's decision (2026-10-14): Fable only draws. One pass of a design subtask is the
// drawing (Fable, labelled like any step: dev:designer:<id>, rework:<id>#k,
// bugfix:designer:<fix>), then the assistant in the same worktree (assist:<same tail>):
// documents, the full check run, evidence, commit. Visual problems the checks find are
// not the assistant's to fix: they go back to the designer for one short pass
// (drawfix:<tail>), then the assistant re-checks (assist:<tail>:recheck). Whatever is
// still open is the reviewer's to see.
const DESIGN_FIX_PASSES = 1
const asList = x => (Array.isArray(x) ? x.filter(Boolean).map(String) : [])

// job = { context, branch, worktree, existing }: what the work is and where it lives.
const designJob = (t, existing = false) => {
  const e = ledger.get(t.id)
  return { context: taskText(t), branch: e.branch, worktree: e.worktree, existing }
}

function drawPrompt(job, tail = '') {
  return ROLE.DESIGNER_DEV + DEV_COMMON + job.context +
    `\n\nBranch: ${job.branch}\nWorktree: ${job.worktree}` +
    worktreeRules(job.branch, job.worktree, job.existing) +
    `\n\nOrder: ${job.existing ? 'work in the existing worktree' : 'create the worktree and branch'}, do the visual part, open your pages in a real browser at every required width and look at them yourself, fix whatever looks bad, commit what you've done and push the branch.
Do NOT do the documents, the full check run, reports or evidence: the design assistant will do those after you, in this same worktree. Return done=true only if the visual part is done, you've looked at it yourself in the browser, and it's pushed. Put your decisions for the assistant in designNotes.` +
    tail
}

function assistPrompt(job, draw, tail = '') {
  const fromDesigner = draw
    ? `\n\nWHAT THE DESIGNER DID THIS PASS: ${oneLine(draw.summary)}` +
      `\nTheir files: ${asList(draw.filesChanged).join(', ') || '-'}` +
      `\nWhat they looked at in the browser: ${clip(draw.lookedAt || '-', 800)}` +
      `\nDESIGNER'S NOTES (their decisions: write the documents from these and from the page itself):\n${clip(draw.designNotes || '-', 20000)}`
    : `\n\nThe designer did not touch the drawing this pass: everything that needs doing is your part.`
  return ROLE.DESIGN_ASSIST + DEV_COMMON + job.context + fromDesigner +
    `\n\nBranch: ${job.branch}\nWorktree: ${job.worktree}` +
    worktreeRules(job.branch, job.worktree, true) +
    `\n\nOrder: work in the existing worktree; the designer's files in it are finished work — don't revert, delete or rewrite any of it. Write the documents, run the full check suite to completion, regenerate the evidence, commit and push the branch.
Return done=true only if all of this is actually done. In testOutput put the actual check output (paths to screenshots per width, the contrast table, file sizes). In summary, say what's in the subtask's zone (paths to the main files) — dependent subtasks will work from this summary. Visual problems go in designIssues — don't fix those yourself.` +
    tail
}

// The assistant's step; an unfinished one (done:false: e.g. it stopped while its checks
// were still running) gets one continuation in the same worktree, so a cheap stall does
// not fail the subtask or cost a Fable pass.
async function assistStep(job, draw, tail, label, phase) {
  const opts = { schema: ASSIST_RESULT, phase, model: M('DESIGN_ASSIST'), effort: E('DESIGN_ASSIST') }
  const first = await run(assistPrompt(job, draw, tail), { ...opts, label })
  if (!first || first.done !== false) return first
  log(`${label}: the assistant did not finish (${asList(first.blockers).map(oneLine).join('; ') || 'no explanation'}) — one continuation`)
  const next = await run(assistPrompt(job, draw, tail +
    `\n\nCONTINUATION: the previous assistant in this worktree did not finish. Their summary: ${oneLine(first.summary)}` +
    `\nWhat blocked them: ${asList(first.blockers).map(oneLine).join('; ') || '-'}` +
    `\nDon't redo what they already did: check the worktree's state, finish what's left, commit and push.`),
    { ...opts, label: `${label}:cont` })
  return next || first
}

// Returns a DEV_RESULT-shaped result (+ designIssues): the review, the integration and
// the dependent subtasks see it exactly like a developer's result.
async function designPass(job, { label, phase, drawTail = '', assistTail = '', skipDraw = false }) {
  const tailId = label.replace(/^(?:dev:designer|bugfix:designer|rework):/, '')
  const drawnFiles = []
  let draw = null
  if (!skipDraw) {
    draw = await run(drawPrompt(job, drawTail), { schema: DRAW_RESULT, label, phase, model: M('DESIGNER'), effort: E('DESIGNER') })
    if (!draw) return null
    if (draw.done === false) {
      return { done: false, summary: draw.summary || '', branch: draw.branch || job.branch, worktree: draw.worktree || job.worktree,
        testOutput: '', filesChanged: asList(draw.filesChanged), blockers: asList(draw.blockers).length ? asList(draw.blockers) : ['the designer did not finish the drawing'] }
    }
    drawnFiles.push(...asList(draw.filesChanged))
  }
  const after = { ...job, existing: true }
  let assist = await assistStep(after, draw, assistTail, `assist:${tailId}`, phase)
  for (let pass = 1; pass <= DESIGN_FIX_PASSES && assist && assist.done !== false && asList(assist.designIssues).length; pass++) {
    const issues = asList(assist.designIssues)
    const n = pass > 1 ? `:${pass}` : ''
    log(`${tailId}: the assistant's checks found visual problems (${issues.length}) — sending them back to the designer`)
    const fix = await run(drawPrompt(after,
      `\n\nTHE ASSISTANT'S CHECKS FOUND VISUAL PROBLEMS. Fix them in the drawing, in the same worktree and on the same branch; don't touch the documents or evidence, the assistant will update those:\n` +
      issues.map(x => '- ' + x).join('\n')),
      { schema: DRAW_RESULT, label: `drawfix:${tailId}${n}`, phase, model: M('DESIGNER'), effort: E('DESIGNER') })
    if (!fix || fix.done === false) { log(`${tailId}: the designer did not close the visual problems — the review will see them`); break }
    drawnFiles.push(...asList(fix.filesChanged))
    assist = await assistStep(after, fix,
      `\n\nRE-CHECK: the designer fixed the drawing for these problems:\n${issues.map(x => '- ' + x).join('\n')}\n` +
      `Confirm they're closed, update the documents and evidence to match the fixed drawing, and run the full check suite again.` + assistTail,
      `assist:${tailId}:recheck${n}`, phase)
  }
  if (!assist) return null
  return { ...assist, filesChanged: [...new Set([...drawnFiles, ...asList(assist.filesChanged)])] }
}

// Owner's decision (2026-10-10): no more than 2 reviews per subtask — 5 rounds burned
// too many tokens. If the 2nd review is REWORK again, the author does one final pass,
// and the subtask merges without a 3rd review; the last review's comments go into the
// PR under "Known issues", marked "fixed, not re-reviewed".
const REVIEW_ROUNDS = 2

async function reviewSubtask(t, dev) {
  const e = ledger.get(t.id)
  let current = dev
  for (let round = 1; round <= REVIEW_ROUNDS; round++) {
    e.reviewRounds = round
    const designNote = t.role === 'designer'
      ? `\n\nTHIS IS A DESIGN SUBTASK: you're reviewing the result, not code. Open its pages in a real browser at the widths the subtask requires, look at the screenshots and check against the subtask's text: is everything delivered, are the content rules and the task's prohibitions respected, does contrast pass, is there any cookie-cutter "AI design". Don't demand TDD — demand real checks in testOutput.` +
        `\nA design subtask is executed by two agents: the designer draws, the assistant writes documents, runs checks and gathers evidence. On REWORK, duplicate into visualComments (verbatim) the comments that require changing how pages look or behave: the designer gets those. The rest (documents, checks, gates, evidence) go to the assistant.` +
        (asList(current.designIssues).length ? `\nThe assistant's checks found visual problems the designer didn't close:\n${asList(current.designIssues).map(x => '- ' + x).join('\n')}` : '')
      : t.role === 'copywriter'
      ? `\n\nTHIS IS A COPYWRITER SUBTASK: you're reviewing copy, not code. Don't demand TDD. Check: metaTitle ≤60 chars, metaDescription 150-160 chars with the keyword in the first 120, keywords in headings without losing naturalness, facts (numbers, names) are correct, no cookie-cutter AI phrasing. If the subtask's text marked a passage as FINAL/proofread, your REWORK may demand ONLY factual fixes, never a shorten or a rephrase — asking to "shorten" or "rewrite" final copy is your mistake, not a finding.`
      : ''
    const review = await run(
      ROLE.PRINCIPAL + designNote + BUDGET_RULES +
      `\n\nProject: ${PROJECT}. The task's integration branch: ${INTEGRATION_BRANCH}.` +
      `\nSUBTASK UNDER REVIEW [${t.id}] "${t.title}" (role: ${t.role}).\nWhat was required:\n${clip(t.what, 2500)}` +
      (t.paths.length ? `\nAllowed file zone: ${t.paths.join(', ')}` : '') +
      `\nBranch: ${e.branch}, worktree: ${e.worktree}.\nAuthor's summary: ${oneLine(current.summary)}` +
      `\nFiles changed (per the author): ${(current.filesChanged || []).join(', ') || '-'}` +
      `\nAuthor's test output:\n${clip(current.testOutput, 3000)}` +
      `\nLook at the real diff: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${e.branch}`,
      { schema: REVIEW, label: `principal:${t.id}#${round}`, phase: 'Review', model: M('PRINCIPAL'), effort: E('PRINCIPAL') })
    if (!review) { log(`Principal: the review of ${t.id} (round ${round}) returned no result — counting the round as failed`); continue }
    if (review.verdict === 'APPROVE') return { ok: true, dev: current }
    log(`Principal: REWORK on subtask ${t.id}, round ${round}: ${(review.comments || []).slice(0, 3).map(oneLine).join(' | ')}`)
    const comments = asList(review.comments)
    let fixed
    if (t.role === 'designer') {
      // Drawing is needed only when the review found visual items. If the reviewer did
      // not tag them (no visualComments), the designer gets everything and fixes only its part.
      const tagged = Array.isArray(review.visualComments)
      const visual = tagged ? asList(review.visualComments) : comments
      if (tagged && !visual.length) log(`Subtask ${t.id}, round ${round}: no visual comments — only the assistant does rework`)
      fixed = await designPass(designJob(t, true), {
        label: `rework:${t.id}#${round}`, phase: 'Review',
        skipDraw: !visual.length,
        drawTail: `\n\nREWORK per Principal's comments — work in the SAME worktree ${e.worktree}, on the same branch. Fix whatever changes the pages' look or behavior in the drawing; the assistant will update the documents, checks and evidence after you:\n` +
          visual.map(c => '- ' + c).join('\n'),
        assistTail: `\n\nREWORK per Principal's comments. ${visual.length ? 'The designer already fixed the drawing for the visual comments: confirm they are closed.' : 'There are no visual comments: the drawing was not changed this round.'} Close everything else (documents, checks, gates, evidence) and regenerate the reports:\n` +
          comments.map(c => '- ' + c).join('\n'),
      })
    } else {
      fixed = await run(
        devPrompt(t, `\n\nREWORK per Principal's comments — work in the SAME worktree ${e.worktree}, on the same branch, with the same verification order:\n` +
          (review.comments || []).map(c => '- ' + c).join('\n')),
        { schema: DEV_RESULT, label: `rework:${t.id}#${round}`, phase: 'Review', model: M(ROLE_KEY(t.role)), effort: E(ROLE_KEY(t.role)) })
    }
    if (!fixed) return { ok: false, dev: current, comments: ['the developer returned no rework result'] }
    if (fixed.done === false) return { ok: false, dev: current, comments: (review.comments || []).concat(['the final rework was not finished']) }
    current = fixed
    if (round === REVIEW_ROUNDS) {
      // No third review: the rework after the last review merges as-is.
      e.knownIssues = `fixed after review ${round}, not re-reviewed: ` + (review.comments || []).map(oneLine).join(' | ')
      log(`Subtask ${t.id}: after review ${round} it was reworked and merges without a repeat review — the comments will go into the PR`)
      return { ok: true, dev: current }
    }
  }
  return { ok: false, dev: current, comments: [`no verdict after ${REVIEW_ROUNDS} review rounds`] }
}

// Merges into the integration branch run SEQUENTIALLY: two parallel merges into one
// branch are guaranteed to fight over the git index.
async function integrate(t) {
  const e = ledger.get(t.id)
  return await run(
    `Integrate subtask [${t.id}] into the task branch. Run these in order in ${PROJECT} and return the actual output of each command:
1) git checkout ${INTEGRATION_BRANCH} && git pull --ff-only
2) git merge --no-ff ${e.branch} -m "merge ${t.id}: ${oneLine(t.title)}"
   On conflict: resolve it on the merits (both sides are parts of one task), list the conflicting files in conflicts.
   If a conflict can't be resolved meaningfully, abort it (git merge --abort) and return merged=false with an explanation.
3) Run the project's tests on the combined code and attach the output in detail. If tests are red because of the merge, fix it with a minimal patch and commit.
4) git push origin ${INTEGRATION_BRANCH}
5) git worktree remove ${e.worktree} --force ; git worktree prune ; git branch -d ${e.branch} (the branch is already merged; if git complains, leave it as is and mention it in detail)
merged=true only if the subtask's branch is actually merged into ${INTEGRATION_BRANCH} and pushed.`,
    { schema: INTEGRATION, label: `integrate:${t.id}`, phase: 'Review', model: M('UTIL'), effort: E('UTIL') })
}

// ---------- PHASE: Develop — parallel waves of developers ----------
let wave = 0
for (;;) {
  const pending = subtasks.filter(t => ledger.get(t.id).status === 'pending')
  if (!pending.length) break

  const ready = pending.filter(t => t.dependsOn.every(d => doneIds.has(d)))
  if (!ready.length) {
    // What's left depends on something that failed. We don't drop it silently.
    for (const t of pending) {
      const e = ledger.get(t.id)
      e.status = 'blocked'
      e.note = `blocked by unfinished dependencies: ${t.dependsOn.filter(d => !doneIds.has(d)).join(', ')}`
      log(`Subtask ${t.id} is blocked: ${e.note}`)
    }
    break
  }

  const batch = ready.slice(0, MAX_PARALLEL)
  wave += 1
  log(`Wave ${wave}: ${batch.length} developer(s) in parallel — ${batch.map(t => `${t.role}:${t.id}`).join(', ')}`)

  // Development and review run within the same parallel track: a subtask's review
  // starts as soon as its own developer finishes, without waiting for the others.
  const results = await parallel(batch.map(t => async () => {
    const dev = t.role === 'designer'
      ? await designPass(designJob(t), { label: `dev:${t.role}:${t.id}`, phase: 'Develop' })
      : await run(devPrompt(t), { schema: DEV_RESULT, label: `dev:${t.role}:${t.id}`, phase: 'Develop', model: M(ROLE_KEY(t.role)), effort: E(ROLE_KEY(t.role)) })
    if (!dev || !dev.done) {
      return { t, ok: false, reason: dev ? `the developer did not finish: ${(dev.blockers || []).map(oneLine).join('; ') || 'no explanation'}` : 'the agent returned no result' }
    }
    const rev = await reviewSubtask(t, dev)
    return rev.ok
      ? { t, ok: true, dev: rev.dev }
      : { t, ok: false, reason: `review not passed: ${(rev.comments || []).map(oneLine).join('; ')}`, dev: rev.dev }
  }))

  // Sequential integration of this wave's approved subtasks.
  for (let i = 0; i < batch.length; i++) {
    const t = batch[i]
    const e = ledger.get(t.id)
    const r = results[i] || { t, ok: false, reason: 'the parallel step returned no result' }
    if (!r.ok) {
      e.status = 'failed'
      e.note = r.reason
      log(`Subtask ${t.id}: FAILED — ${r.reason}`)
      continue
    }
    e.summary = r.dev.summary || ''
    const integ = await integrate(t)
    if (integ && integ.merged) {
      e.status = 'done'
      doneIds.add(t.id)
      log(`Subtask ${t.id}: merged into ${INTEGRATION_BRANCH}${integ.conflicts && integ.conflicts.length ? ` (resolved conflicts: ${integ.conflicts.join(', ')})` : ''}`)
    } else {
      e.status = 'failed'
      e.note = `failed to merge into ${INTEGRATION_BRANCH}: ${oneLine(integ && integ.detail)}`
      log(`Subtask ${t.id}: FAILED at integration — ${e.note}`)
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
    detail: `${unfinished.length} of ${subtasks.length} subtasks are not closed — the task is NOT ready`,
    integrationBranch: INTEGRATION_BRANCH,
    subtasks: ledgerOut(),
  }
}
log(`All ${subtasks.length} subtasks are closed and merged into ${INTEGRATION_BRANCH} over ${wave} wave(s)`)

// ---------- PHASE: QA (bug-fix cycle, maximum 2 rounds) ----------
phase('QA')
const QA_CTX = FULL_CTX +
  `\n\nYou are testing branch ${INTEGRATION_BRANCH} (the whole task is assembled there).` +
  `\nWhat's in the task:\n${subtasks.map(t => `- [${t.id}] (${t.role}) ${t.title}: ${oneLine(ledger.get(t.id).summary)}`).join('\n')}` +
  (uncovered.length ? `\nPay special attention: criteria ${uncovered.join(', ')} were not explicitly owned by any subtask — check them especially carefully.` : '')

let qa = null
for (let round = 1; round <= 2; round++) {
  qa = await run(ROLE.QA + QA_CTX + BUDGET_RULES + `\n\nTest round: ${round}.`,
    { schema: QA_REPORT, label: `qa#${round}`, phase: 'QA', model: M('QA'), effort: E('QA') })
  if (!qa) { log(`QA: round ${round} returned no report`); continue }
  if (qa.passed) { log(`QA: round ${round} — every criterion PASS`); break }
  const bugs = Array.isArray(qa.bugs) ? qa.bugs : []
  log(`QA: found bugs — ${bugs.length}; fixing them in parallel, up to ${MAX_PARALLEL} at a time`)
  for (let i = 0; i < bugs.length; i += MAX_PARALLEL) {
    const chunk = bugs.slice(i, i + MAX_PARALLEL)
    const fixes = await parallel(chunk.map((bug, k) => async () => {
      const idx = i + k + 1
      const owner = bug.subtaskId && byId.get(bug.subtaskId)
      const fixId = `fix-${round}-${idx}`
      const branch = `fix/${SLUG}-${fixId}`
      const worktree = `.worktrees/wt-${SLUG}-${fixId}`
      const bugText = (owner ? `\n\nThe bug is in subtask [${owner.id}] "${owner.title}"'s zone: ${clip(owner.what, 1200)}` : '') +
        `\n\nBUG FROM QA (assigned to you): ${bug.title}\nSteps: ${bug.steps}\nExpected: ${bug.expected}\nActual: ${bug.actual}\nSeverity: ${bug.severity}`
      const dev = bug.assignee === 'designer'
        ? await designPass({ context: bugText, branch, worktree, existing: false }, {
            label: `bugfix:designer:${fixId}`, phase: 'QA',
            drawTail: `\n\nIf the bug isn't about how pages look or behave, don't draw anything: create the worktree and branch, return done=true and describe in designNotes what the assistant should fix.`,
            assistTail: `\n\nThis is a QA bug fix: attach before/after screenshots and the check output in testOutput. Don't open a PR.`,
          })
        : await run(
          ROLE[bug.assignee === 'frontend' ? 'FRONTEND' : bug.assignee === 'copywriter' ? 'COPYWRITER' : 'BACKEND'] + DEV_COMMON +
          (bug.assignee === 'frontend' ? DESIGN_BLOCK : '') + bugText +
          `\n\nBranch: ${branch}\nWorktree: ${worktree}` +
          worktreeRules(branch, worktree) +
          (bug.assignee === 'copywriter'
            ? `\n\nOrder: worktree and branch ${branch} from ${INTEGRATION_BRANCH}, fix the copy, commit, push. Don't open a PR.`
            : `\n\nOrder: worktree and branch ${branch} from ${INTEGRATION_BRANCH}, TDD (a test reproducing the bug first), green tests, commit, push. Don't open a PR.`),
          { schema: DEV_RESULT, label: `bugfix:${bug.assignee}:${fixId}`, phase: 'QA', model: M(ROLE_KEY(bug.assignee)), effort: E(ROLE_KEY(bug.assignee)) })
      if (!dev || !dev.done) return { bug, fixed: false, detail: 'the fix was not brought to green tests' }
      const review = await run(
        ROLE.PRINCIPAL + BUDGET_RULES + `\n\nProject: ${PROJECT}. Quick review of a bug fix on branch ${branch} (diff: git -C ${PROJECT} diff ${INTEGRATION_BRANCH}...${branch}).` +
        `\nBug: ${bug.title}\nAuthor's summary: ${oneLine(dev.summary)}\nTests:\n${clip(dev.testOutput, 2000)}`,
        { schema: REVIEW, label: `principal:${fixId}`, phase: 'QA', model: M('PRINCIPAL'), effort: E('PRINCIPAL') })
      if (!review || review.verdict !== 'APPROVE') return { bug, fixed: false, detail: 'the bug fix review did not pass', branch, worktree }
      return { bug, fixed: true, branch, worktree }
    }))
    // Merging fixes is also strictly one at a time.
    for (const f of fixes) {
      if (!f) continue
      if (!f.fixed) { log(`Bug "${oneLine(f.bug.title)}" was not closed: ${f.detail}`); continue }
      const integ = await run(
        `Integrate the bug fix into the task branch. Run these in order in ${PROJECT} and return the output:
1) git checkout ${INTEGRATION_BRANCH} && git pull --ff-only
2) git merge --no-ff ${f.branch} -m "fix: ${oneLine(f.bug.title)}"
3) run the project's tests, attach the output in detail
4) git push origin ${INTEGRATION_BRANCH}
5) git worktree remove ${f.worktree} --force ; git worktree prune ; git branch -d ${f.branch}`,
        { schema: INTEGRATION, label: `integrate:${f.branch}`, phase: 'QA', model: M('UTIL'), effort: E('UTIL') })
      log(integ && integ.merged ? `Bug fix merged: ${oneLine(f.bug.title)}` : `Bug fix NOT merged: ${oneLine(f.bug.title)} — ${oneLine(integ && integ.detail)}`)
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

// ---------- PHASE: PO ----------
phase('PO')
const po = await run(ROLE.PO + FULL_CTX +
  `\n\nQA report (every criterion PASS):\n` +
  (qa.criteria || []).map(c => `${c.status}: ${c.criterion} — ${oneLine(c.evidence)}`).join('\n'),
  { schema: PO_VERDICT, label: 'PO', phase: 'PO', model: M('PO'), effort: E('PO') })

// ---------- The task's single PR ----------
const prBody = [
  `## Task`, oneLine(ARGS.brief), '',
  `## Subtasks (${subtasks.length}, done over ${wave} wave(s))`,
  ...subtasks.map(t => `- [${t.id}] (${t.role}) ${t.title} — ${oneLine(ledger.get(t.id).summary)}`), '',
  `## Acceptance criteria (verified by QA)`,
  ...(qa.criteria || []).map(c => `- ${c.status}: ${c.criterion} — ${oneLine(c.evidence)}`),
  ...(subtasks.some(t => ledger.get(t.id).knownIssues) ? ['', `## Known issues (fixed after the last review, not re-reviewed)`,
    ...subtasks.filter(t => ledger.get(t.id).knownIssues).map(t => `- [${t.id}] ${clip(ledger.get(t.id).knownIssues, 2500)}`)] : []),
].join('\n')

const prResult = await run(
  `Create the SINGLE pull request for this task in ${PROJECT}:
1) git checkout ${INTEGRATION_BRANCH} && git push origin ${INTEGRATION_BRANCH}
2) Write the description to a temp file and create the PR: gh pr create --base ${BASE} --head ${INTEGRATION_BRANCH} --title "${oneLine(cto.slug ? `${SLUG}: ${ARGS.brief}` : ARGS.brief).slice(0, 90)}" --body-file <file>
3) Confirm it's the only open PR for this task: gh pr list --state open
Return the PR number.

PR description text:
${clip(prBody, 6000)}`,
  { schema: PR_RESULT, label: 'pr:create', phase: 'PO', model: M('UTIL'), effort: E('UTIL') })

// Merging the final PR happens ONLY on an explicit args.autoMerge === true. By
// default the PR stays open: the owner merges it (owner's rule, 2026-10-10: "never
// merge without me"). The cleanup below always runs.
let finalize = null
if (prResult && prResult.pr && AUTO_MERGE) {
  finalize = await run(
    `Run these in order in ${PROJECT} and return the actual output of each command:
1) gh pr merge ${prResult.pr} --squash
2) git checkout ${BASE} && git pull --ff-only
3) git worktree prune
4) git worktree list
5) git status --short`,
    { label: `finalize:${prResult.pr}`, phase: 'PO', model: M('UTIL'), effort: E('UTIL') })
} else if (prResult && prResult.pr) {
  log(`PR #${prResult.pr} created and left open — the owner will merge it`)
} else {
  log('No PR was created — the final merge did not happen, the task branch stays as is')
}

// ---------- Final cleanup ----------
const cleanup = await run(
  `Final cleanliness check of repository ${PROJECT}:
1) cd into the project root
2) git worktree prune
3) git worktree list — no worktree from this task should remain (.worktrees/wt-${SLUG}-*); if any remain, remove each: git worktree remove --force <path>
4) git branch --list "feat/${SLUG}*" "fix/${SLUG}*" — delete the task's merged branches locally
5) make sure .worktrees/ is in .gitignore
6) rmdir .worktrees 2>/dev/null (if empty)
7) return the final output of git worktree list and git status --short`,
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
```

---

## 7. What's baked in where (cross-check against requirements)

- **Director** — interactive, business questions, binary acceptance criteria, hands off to the CTO only → `team.md`, STEP 1.
- **CTO** — make it simple, security/scaling/patterns/consistency/infra savings, TDD policy, routing AND **decomposition into subtasks** (size rules, non-overlapping files, honest dependencies, criteria coverage) → `ROLE.CTO` + the `TECH_PLAN.subtasks` schema.
- **BA** — doesn't rewrite the architecture, closes gaps in the decomposition; `dropped` is mandatory, silently losing subtasks is forbidden → `ROLE.BA` + the `PLAN` schema + "rescuing" forgotten subtasks in code.
- **Designer** — trends, animations, "not AI design", a design system; one spec shared by every parallel frontend → `ROLE.DESIGNER`, attached only to frontend subtasks. **Model — Fable 5.2 at effort max** (owner's decision, 2026-10-10). Design work whose result is files (research, directions, prototypes) runs as `designer`-role subtasks; instead of TDD, it's checked in a browser at the required widths. **Fable only draws** (owner's decision, 2026-10-14): a subtask's pass is `designPass()`: drawing with the `ROLE.DESIGNER_DEV` prompt on Fable 5.2 max (the `DRAW_RESULT` schema, `designNotes`), then the design assistant with the `ROLE.DESIGN_ASSIST` prompt on Sonnet 5 high in the same worktree (`assist:<…>`, the `ASSIST_RESULT` schema): documents, a full check run, evidence, commit. Visual problems from checks (`designIssues`) get one designer pass `drawfix:<…>` and an `assist:<…>:recheck`; review tags visual comments in `visualComments`, and rework with none of those skips Fable; an unfinished assistant step gets one continuation `assist:<…>:cont`.
- **Developer scaling** — the wave scheduler: `ready` = subtasks with every `dependsOn` in `done`, a batch of `maxParallel`, `parallel()` over the batch; within one execution branch, dev → review → (sequential) merge.
- **Token savings** — a developer gets `DEV_COMMON` (a short task passport) + its own spec + `depContext()` (text summaries of dependencies instead of reading their code); long fields are trimmed by `clip()`. The passport and the review/QA prompts carry the `BUDGET_RULES` block (owner's decision, 2026-10-14): no tool call runs longer than 4 minutes, long runs go to the background with the log checked every 3-4 minutes (a subagent's cache lives 5 minutes; longer pauses cost about 20% of Fable's spend on the redesign run), short run output, big documents read by section.
- **Frontend / Backend** — your stacks, a worktree per subtask, TDD, real test output, no PRs and no stepping outside the file zone → `ROLE.FRONTEND` / `ROLE.BACKEND` + `worktreeRules()` + the `DEV_RESULT` schema.
- **Copywriter (GOS-94)** — content and SEO copy for one page/piece (marketing and SEO copywriting are one role); instead of TDD — a SEO checklist (`metaTitle`/`metaDescription` length, heading hierarchy, fact-check) → `ROLE.COPYWRITER` + the `DEV_RESULT` schema. **Content decides structure, not the other way round**: the CTO sets `routing.needsContent` and puts the copywriter subtask in an earlier wave, and the designer/frontend of the same page depend on it (`dependsOn`) — the copy is locked before layout, not trimmed to fit a finished one. Model — `claude-sonnet-5` `high` (words and keywords, not pixels). The Principal on review may not shorten/rephrase copy marked final/proofread — only fix factual errors ("Proofread Copy is Sacred"). Outside the pipeline — a standalone command `/team-copywriter` (`team-copywriter.md`): the same `ROLE.COPYWRITER`, but without the Workflow/worktree/waves/review — it gathers its own context (disk search + explicit questions) and self-checks against the same SEO checklist.
- **Principal** — reviews one subtask's small diff, looks at the real `git diff`, catches `scope violation`, a verdict of APPROVE/REWORK, ≤2 rounds (after the 2nd REWORK — one final pass and merge with no 3rd review, comments go into the PR); **doesn't merge itself** (this exact wording used to trigger a safety classifier) → `reviewSubtask()` + a separate `integrate()`.
- **1 task = 1 PR** — subtasks merge into `feat/<slug>` locally; `gh pr create` is called exactly once, in the PO phase → the `pr:create` step. **The PR is not merged by the workflow**: the owner merges it; the `finalize` step (`gh pr merge`) only runs on an explicit `args.autoMerge: true`.
- **QA** — a real browser, every criterion checked with evidence, a separate check of the seams between different developers' parts, bugs fixed in parallel, a bug-fix cycle ≤2 → the QA phase.
- **PO** — through the user's eyes, a verdict on the criteria, improvements → `ROLE.PO` + `poVerdict` in the result.
- **Worktrees are cleaned up** — on every `integrate()` + a final `cleanup` agent with `git worktree list`.
- **Dynamic Workflows** — `parallel()` for waves and bug fixes, `phase()`/`log()` for visible progress, a `schema` on every `agent()` as the contract between roles, `run()` as the single fault-tolerant call point.

## 8. Local dry run (no agents)

`test-workflow.mjs` executes the script with mocked `agent/phase/log/parallel/pipeline`
and checks syntax, the wave scheduler, the status ledger and prompt sizes:

```bash
node product-team/test-workflow.mjs happy     # every subtask closed → DONE + one PR
node product-team/test-workflow.mjs devfail   # a developer didn't finish → subtask failed → BLOCKED
node product-team/test-workflow.mjs depfail   # a dependency failed → dependents blocked, not lost
node product-team/test-workflow.mjs qabug     # QA found a bug → a parallel fix → merge → re-test
node product-team/test-workflow.mjs design    # drawing → Fable 5.2 max, documents/checks → the assistant on Sonnet 5; rework with no visual comments doesn't touch Fable
node product-team/test-workflow.mjs content    # a copywriter subtask runs in an earlier wave than the dependent frontend; the frontend gets a summary of the copy; a REWORK is a factual fix, not a shortening of the final copy
```
