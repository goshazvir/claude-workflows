# claude-workflows

A collection of commands and Dynamic Workflows for Claude Code. Each command/
workflow lives in its own folder.

## Command folder structure

Each folder contains the full kit for one command:

| File | What it is |
|------|------------|
| `<name>.md` | The slash command: drop it in `~/.claude/commands/` → becomes `/<name>` |
| `<name>-prompt.md` | The same prompt in plain text — paste it into a chat manually |
| `<name>-workflow.md` | The full spec: the interaction diagram, verbatim role prompts, the Workflow script |
| `<workflow-name>.js` | The executable Dynamic Workflow: drop it in `~/.claude/workflows/` → invoked by `meta.name` |
| `test-workflow.mjs` | A local run of the script with mocked agents (no model calls) |

## Commands

- **[product-team](product-team/)** — a virtual product team
  (Director → CTO → BA → Designer → Copywriter → a pool of Frontend/Backend →
  Principal → QA → PO) via Dynamic Workflows: TDD, a worktree per subtask,
  review and bug-fix cycles, one PR per task.
  Plus a standalone command **[/team-copywriter](product-team/team-copywriter.md)** —
  the same copywriter, but without the pipeline (see "Copywriter subtasks" and
  "Copywriter outside the pipeline" below).

  **v2 — team decomposition and scaling.** The CTO cuts the task into subtasks
  with dependencies; subtasks run in waves — up to `maxParallel` (default 4)
  developers at once, i.e. 2-3 frontends and/or 2-4 backends in parallel, each
  in its own worktree. Why:

  - **tokens** — an agent sees only its own small spec, the shared contract and
    short summaries of its dependencies (not the whole brief, not someone
    else's code), so its context doesn't grow and every step stays cheap;
  - **speed** — independent subtasks happen at the same time, not one after
    another;
  - **nothing is lost** — every subtask has a terminal status `done` / `failed`
    / `blocked`, the ledger is returned to the caller, and the task counts as
    done only when every subtask is closed.

  **Review — no more than 2 rounds per subtask** (owner's decision,
  2026-10-10: 5 rounds burned too many tokens). If the 2nd review is REWORK
  again, the author does one final pass, and the subtask merges without a 3rd
  review; the last review's comments go into the PR's "Known issues" section.

  The owner's rule holds: **1 task = 1 worktree set = 1 PR**. Subtask branches
  merge into the integration branch `feat/<slug>` locally; the single PR is
  created at the end, after QA and the PO. **The workflow doesn't merge it** —
  the owner does; auto-merge only on an explicit `args.autoMerge: true`.

  **Design subtasks.** Besides `frontend` and `backend`, a subtask can have the
  role `designer`: design work whose result is files in the repository
  (research, design directions, HTML prototypes, a design system, creative
  assets). It goes through the same pipeline (worktree, branch, Principal
  review, integration), and instead of TDD it's checked in a real browser at
  the required widths with screenshots. Two agents execute it in one worktree:
  the **designer** (Fable 5.2) only draws and looks at the result, the
  **design assistant** (Sonnet 5) writes the documents, runs the checks,
  gathers evidence and commits (see "Fable only draws" below).

  **Designer outside the pipeline.** For tasks with no developer chain
  ("update the look of this page", "draw a prototype", "fix the layout at
  mobile width") — a standalone command,
  **[`/team-designer`](product-team/team-designer.md)**, with no
  Workflow/worktree/waves/review cycle and no separate design assistant: it
  does both halves itself (drawing and the documents/checks a design
  assistant would otherwise handle), scaled to the task's size. It gathers
  its own context the same way `/team-copywriter` does — disk search first,
  explicit questions only for what it couldn't find.

  **Copywriter subtasks (GOS-94).** Besides `frontend`/`backend`/`designer`, a
  subtask can have the role `copywriter` — content and SEO copy for one
  page/piece (marketing copywriting and SEO copywriting are one role — owner's
  decision: no reason found yet to split them). If the task has new or
  updated copy, the CTO sets `routing.needsContent: true`, cuts a
  `copywriter` subtask **in an earlier wave**, and puts the dependent
  `designer`/`frontend` subtasks of the same page in `dependsOn` on it —
  **content decides structure, not the other way round** (heading length,
  card count, whether there's a FAQ — the copywriter decides this, not a
  designer working against lorem ipsum that gets trimmed into a finished
  layout afterward). Model — `claude-sonnet-5` `high`, like the other text
  roles (not Fable: words and keyword targeting matter here, not pixels).
  Review — the Principal through the same cycle (≤2 rounds), plus a SEO
  checklist (`metaTitle`/`metaDescription` length, a heading hierarchy with
  keywords, a fact-check) and the "Proofread Copy is Sacred" rule: copy
  marked final/proofread may not be shortened or rephrased by the Principal —
  only factual errors get fixed.

  **Copywriter outside the pipeline.** For tasks with no developer chain
  ("update the copy", "review this copy", a one-off post) — a standalone
  command, **[`/team-copywriter`](product-team/team-copywriter.md)**, with no
  Workflow/worktree/waves/review cycle. It gathers its own context (where the
  repository is, what's already written, what's final, keywords) — it
  searches the disk and asks only what it couldn't find — and self-checks
  against the same SEO checklist instead of a Principal review. The role
  prompt is shared (`ROLE.COPYWRITER` in `product-team.js`) — the only
  difference is who supplies the context: the pipeline supplies it
  automatically from the CTO/BA, the standalone command gets it manually from
  whoever invoked it.

### Models and effort per role

An expensive model goes where a bad decision is expensive, a cheap one where
the work is mechanical. A decomposition mistake multiplies across every
developer at once, so we don't economize on the CTO; a developer, in turn,
gets a ready-made subtask with a contract.

The top tier is **Opus 5.5** (released 2026-09-22). It beat Fable 5.1 on
agentic and coding benchmarks at $4/$20 against $10/$50. **Fable 5.2**
(2026-11-09) is ahead of Opus 5.5 again on Anthropic's benchmarks, but still
costs twice as much ($8/$40) and draws on Fable's separate weekly limit — the
same limit the design steps already use up. Anthropic itself recommends
starting with Opus 5.5 for coding work. So the top roles stay on Opus 5.5;
any of them can be switched to `claude-fable-5-2` via `args.models` if a run
shows Opus is the bottleneck.

**The exception — design.** Owner's decision (2026-10-10): all design work
runs on **Fable at effort `max`** (Fable 5.1 until 2026-11-11, Fable 5.2
since: 30% faster, 20% cheaper, ~55% fewer safeguard blocks) — both the design spec for frontend
developers and design subtasks (research, design directions, prototypes,
design system, creative assets). Taste and visual self-check (Fable looks
at its own pages and checks them against the goal) matter more here than the
token price.

**Fable only draws** (owner's decision, 2026-10-14). Measured on the
redesign run's logs (directions 01-03, first passes and reworks): about two
thirds of Fable's spend went to mechanics — running the checks and waiting
for them, regenerating evidence screenshots and reports, git; drawing and
looking at its own screenshots was about a fifth, documents about 5%. Fable
also has its own weekly limit. So one pass of a design subtask is two steps
in one worktree:

1. **The designer** (`claude-fable-5-2`, `max`) makes the visual files (HTML,
   CSS, SVG, tokens, images), looks at the pages itself in a browser at every
   width, commits, and leaves notes about its decisions (`designNotes`).
2. **The design assistant** (`claude-sonnet-5`, `high`) writes the documents
   from those notes and from the page itself (concept, tokens, chrome,
   evidence, audits), runs the full check suite, regenerates the evidence,
   commits and pushes. It doesn't change the look: visual problems from
   checks go back to the designer for one short pass (`drawfix:`), after
   which the assistant re-checks.

On rework after a Principal review, visual comments are tagged separately
(`visualComments`): the designer gets only those, the assistant gets the
rest. If there are no visual comments, Fable isn't called that round at all.
An assistant that didn't finish (e.g. it stopped mid a long check run) gets
one continuation, not a new designer pass.

**Save the budget** (owner's decision, 2026-10-14). A subagent's context
cache lives 5 minutes. On the redesign run, every pause longer than 5 minutes
(usually waiting for a check run) made the next step re-write the whole
context at full price: 23 such steps, about 20% of Fable's spend. So every
agent that uses tools (executors, the design assistant, Principal review, QA)
gets a "SAVE THE BUDGET" block: no tool call longer than 4 minutes, long runs
go to the background with a log checked every 3-4 minutes (recomputed on the
same logs: -15% of spend; no need to check more often — every check re-reads
the whole context); short run output (the result and failures, the full
report to a file); the full check suite runs once before the commit, while a
fix is in progress only the affected part runs (on the redesign run, agents
ran the full suite up to 6 times per step); big documents read by section, no
re-reading. A 1-hour subagent cache would give only -4% (every write costs
more), so polling was chosen instead.

| Role | Model | Effort | Why |
|------|--------|--------|--------|
| Director | `claude-opus-5-5` | — | **set from outside**: `claude --model opus`. The Director is the session invoking `/team`, not a role in the script |
| CTO | `claude-opus-5-5` | `max` | architecture + cutting subtasks: one call for the whole task, economizing is pointless |
| BA | `claude-opus-5-5` | `high` | gaps in criteria, file overlaps, honesty of dependencies |
| Designer (spec + drawing in `designer` subtasks) | `claude-fable-5-2` | `max` | owner's decision: taste, visual self-check |
| Design assistant (documents, checks, evidence, commit in `designer` subtasks) | `claude-sonnet-5` | `high` | owner's decision (2026-10-14): Fable only draws |
| Principal | `claude-opus-5-5` | `high` | reviews every subtask — catches what the executor missed |
| Frontend / Backend | `claude-sonnet-5` | `high` | code against a ready spec: high-volume and mechanical |
| Copywriter (`copywriter` subtasks, the pipeline and `/team-copywriter`) | `claude-sonnet-5` | `high` | words and keywords matter more than pixels — no need for Fable (owner's decision, GOS-94) |
| QA | `claude-sonnet-5` | `high` | checking against binary criteria |
| PO | `claude-sonnet-5` | `medium` | a verdict on a finished report |
| git operations | `claude-sonnet-5` | `low` | branch integration, PR, cleanup against a ready plan |

**Why effort is set explicitly.** Opus 5.5's default effort is lowered to
`medium` (Opus 5's was `high`). Relying on the default would give *less*
reasoning on architecture and review than the old model did — the upgrade
would turn into a silent regression. Since Claude Code 2.1.317 it matters
even more: a subagent on a model other than the session's no longer inherits
the session's effort — it falls back to that model's own saved level or its
default. Don't set `CLAUDE_CODE_EFFORT_LEVEL` in the environment of a `/team`
session: it overrides every agent's explicit effort, including the CTO's
`max`.

Overridden per role: `args.models = { QA: 'claude-opus-5-5' }`,
`args.effort = { PO: 'high' }`. An agent call with no model or effort is
logged as a warning and fails the test harness — a silent fallback to
defaults would mean the CTO quietly rides a cheap model.

Requires Claude Code **2.1.321+**: that's the first version that knows
`claude-fable-5-2` (older versions still pass it to the API but log
`unrecognized_model`); Opus 5.5 needs 2.1.280+. In the CLI and in `/model` it's simply called `opus` (the alias now
points to 5.5); the string `opus-5-5` is rejected, the full form
`claude-opus-5-5` works — and that's what we pass to `agent()`.

### The task's system model first, then the cut

Before listing subtasks, **the CTO describes the task as nodes and edges**:
what's involved (screens, services, tables, queues, external APIs) and who
talks to whom — up to ~12 nodes, about this task only.

Why: a subtask list always looks complete — you can't see what's missing from
it. In nodes and edges, a gap becomes a visible object: an edge nobody
builds; a node that must change but isn't mentioned in any subtask. The cost
of such a gap is high here because of the parallelism — missed work won't
surface at planning time, it'll surface at integration or with QA, after
several agents have already finished in their own worktrees, and the fix will
go through a bug-fix cycle.

Then the CTO checks the cut against the model: does every edge have a
subtask; is there a node with no owner; are two subtasks in the same wave
editing the same node; is the shared contract pulled into an early subtask.
Whatever's found is fixed **in the decomposition**.

The result is visible in the run log: `systemModel` + `modelFindings` (what
exactly the model changed in the cut). "Changed nothing" is a legitimate,
honest answer. An empty `systemModel` logs a warning that the cut wasn't
checked.

> **An honest caveat.** This is a thinking technique in the prompt, not a code
> check: a model's quality can't be wrapped in a test, and an agent can write
> a throwaway answer. Tests only pin down the visible trace in the log (the
> `nomodel` scenario). Judge its usefulness by the `modelFindings` field on
> real runs; if it's consistently empty, remove the step instead of keeping
> it for show.

**Why not Archify.** [tt-a1i/archify](https://github.com/tt-a1i/archify)
(a skill + CLI, not MCP) was considered for this step and is **not included**
in the workflow. Tested in practice: its validator catches geometry
(overlapping labels, pixel gaps) but not meaning — a node with zero edges
passes with `ok: true`. So it doesn't find a cut's gaps, and it costs about
7k tokens reading schemas on the most expensive call plus a round of
coordinate fixes. The tool is installed globally
(`npx skills add tt-a1i/archify -g`) and available on request when a diagram
for a human is needed — but not as a mandatory run step.

### Up-to-date documentation: context7

The roles that produce the spec (**CTO** and **BA**) must read the real
documentation of the task's technologies before planning, via the MCP server
[context7](https://github.com/upstash/context7): `resolve-library-id` →
`query-docs`.

Why: a model's knowledge of libraries goes stale over months — APIs get
renamed, approaches get deprecated, a major version ships with a different
way of doing the same thing. A mistake in the plan multiplies across every
developer at once, because they execute the decomposition **without
re-checking it**: an executor sees only the text of its own subtask.

So this doesn't stay a promise in the prompt:

- the CTO returns a mandatory `docsChecked[]` field in the tech plan —
  `library` + `findings` (what it learned and how it affected the plan);
- the findings land in **every developer's passport** as a separate "Verified
  against the documentation — follow this, not memory" block. Otherwise
  reading the docs changes nothing — the plan knows, but the executor
  doesn't;
- an empty `docsChecked` doesn't block the run (not every task touches
  external libraries), but it logs a warning that the plan relies on the
  model's memory;
- the `nodocs` harness scenario checks for that warning, and the other
  scenarios fail if the documentation block didn't reach the executors.

Requires a connected context7 (`claude mcp list` → `context7 ... ✔
Connected`). If it's unavailable or doesn't know the library, roles must say
so explicitly (in `findings` / `gaps`) rather than passing off a
from-memory decision as verified.

## Installing the commands on your machine

Symlink, don't copy — then `git pull` updates every install at once:

```bash
REPO=~/claude-workflows/product-team
for dir in ~/.claude ~/.claude-sessions/*; do   # every CLAUDE_CONFIG_DIR you use
  mkdir -p "$dir/commands" "$dir/workflows"
  ln -sf "$REPO/team.md"            "$dir/commands/team.md"             # /team
  ln -sf "$REPO/team-copywriter.md" "$dir/commands/team-copywriter.md"  # /team-copywriter (standalone)
  ln -sf "$REPO/team-designer.md"   "$dir/commands/team-designer.md"    # /team-designer (standalone)
  ln -sf "$REPO/product-team.js"    "$dir/workflows/product-team.js"    # the product-team workflow
done
```

Parallel `claude` sessions on one Mac share one OAuth token and overwrite each
other's refreshes, which logs background workflow agents out ("Login expired").
Give each long-lived session its own `CLAUDE_CONFIG_DIR`
(`~/.claude-sessions/<project>`) — hence the loop over every config dir above.

## Checking the workflow without running agents

```bash
node product-team/test-workflow.mjs happy     # a successful run → DONE + one PR
node product-team/test-workflow.mjs devfail   # a developer didn't finish → subtask failed → BLOCKED
node product-team/test-workflow.mjs depfail   # a dependency failed → dependents blocked, not lost
node product-team/test-workflow.mjs qabug     # QA found a bug → a parallel fix → merge → re-test
node product-team/test-workflow.mjs nodocs    # the CTO didn't read the documentation → a warning in the log
node product-team/test-workflow.mjs nomodel   # the CTO didn't write out the task's system model → a warning in the log
node product-team/test-workflow.mjs design    # drawing → Fable 5.2 max, documents/checks → the assistant on Sonnet 5; rework with no visual comments doesn't touch Fable; the PR isn't merged
# every scenario also checks that every tool-using agent (executors, review, QA) carries the "SAVE THE BUDGET" block in its prompt
node product-team/test-workflow.mjs rework1   # REWORK on review 1, APPROVE on review 2 → merged with no known issue
node product-team/test-workflow.mjs rework2   # REWORK on both reviews → one final pass → merged with no 3rd review, a known issue in the PR
node product-team/test-workflow.mjs rework2fail # the final pass wasn't finished → subtask failed, task BLOCKED
node product-team/test-workflow.mjs content   # a copywriter subtask runs in a wave before the dependent frontend; a REWORK on copy-hero is a factual fix, not a shortening of the final copy
```

Every scenario also checks that the final PR stays open (no `finalize` step
without `args.autoMerge`), that there's never a third review, and that the
design spec, if there is one, runs on Fable 5.2 max.
