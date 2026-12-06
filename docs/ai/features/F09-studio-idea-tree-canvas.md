> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F09 — Studio v1: Idea Tree (with budgets), Lean Canvas, convert idea → venture

**Depends on:** F07, F08. **Read first:** `01`, `02`, `04`, F07 (envelope), F08 (notebook, `packages/ai`).

## Goal
Turn a founder's scattered notes into a structured, branch-style **Idea Tree** whose branches carry budgets and real spend, plus a **Lean Canvas** — and let an Idea Lab notebook become a venture without losing anything.

## Rule that keeps the books clean
Real money can only be recorded against a **venture** (F07 requires `venture_id` on income/expense lines). Idea Lab notebooks can hold **planned** budgets only. When the founder wants to spend, they convert the idea into a venture (stage `idea`) — one click, below.

## In scope

### 1. Tables
```
idea_node (id, org_id, notebook_id, parent_id uuid NULL, position int, title (1–200), body_markdown text NULL,
  kind CHECK IN ('root','problem','customer','solution','revenue','cost','channel','risk','hypothesis','task','note'),
  status CHECK IN ('open','done','dropped') DEFAULT 'open',
  planned_budget_minor bigint NULL CHECK (>= 0), currency char(3) NULL,
  source_citations jsonb DEFAULT '[]',   -- [{sourceId, chunkId}]
  created_*, updated_*, version, archived_at)
studio_output (id, org_id, notebook_id, kind CHECK IN ('idea_tree_draft','lean_canvas'), version int,
  status CHECK IN ('draft','accepted','superseded'), content jsonb, source_ids uuid[], model_id, prompt_version,
  created_by, created_at)
```
- One root per notebook. Max depth 8, max 500 nodes per notebook (`IDEA_TREE_LIMIT`).
- `journal_line.idea_node_id` (from F07) references `idea_node` (composite FK with `org_id`); allowed only when the node's notebook belongs to the same venture as the line.

### 2. Idea Tree
- **Outline view** (default; works on mobile): indented list, keyboard (Enter new sibling, Tab indent, Shift+Tab outdent, Alt+↑/↓ move), inline edit, kind icon, status, planned budget, burned (from ledger), citation chips.
- **Map view** (desktop): read-mostly mind-map rendering of the same data (e.g. React Flow with an automatic tree layout), zoom/pan, click node → side panel editor. No separate data model.
- **Generate from sources** (Studio → "Idea Tree"): AI reads the notebook's selected sources and proposes a tree (`studio_output.kind='idea_tree_draft'`): root idea; branches Problem, Customer, Solution, Revenue, Costs, Channels, Risks, Open questions; each node cites sources. The user reviews a **diff-style preview** (new nodes highlighted) and chooses *Add all*, *Add selected* or *Discard*. Nothing is written to `idea_node` without user acceptance.
- **Budgets:** any node can carry a planned budget. Parent shows Σ children planned. Venture notebooks also show **Burned** per node = Σ expense lines tagged with that node or its descendants, and compare to the venture's capital envelope (Allotted − Σ top-level planned = "Unplanned"). Over-plan or over-burn → amber/red indicators (warnings, never blocks).
- **Node actions:** add child, edit, set/clear budget, mark done/dropped, **Record expense against this branch** (opens F07 expense drawer pre-filled with venture + node; venture notebooks only), Save to note, archive (nodes with ledger lines can only be archived, never deleted).
- From chat (F08): answer action **Add to Idea Tree** → choose parent → creates node with the answer's citations.

### 3. Lean Canvas
- Nine blocks: Problem · Customer Segments · Unique Value Proposition · Solution · Channels · Revenue Streams · Cost Structure · Key Metrics · Unfair Advantage.
- **Generate** from selected sources (and the Idea Tree if present); each bullet cites sources; blocks with insufficient evidence say "Not enough information in your sources" instead of guessing.
- Editable inline; saving creates a new version (`studio_output` version+1, previous `superseded`); version history with restore; **Regenerate** shows a side-by-side diff before replacing.
- Export: printable view and PDF (server-side render) with venture name and date.

### 4. Studio pane
List of outputs (kind icon, title, version, sources used, age, status) like NotebookLM's Studio list; buttons for **Idea Tree** and **Lean Canvas**; other output types appear as disabled "Coming soon" tiles (Market sizing, Competitor brief, 7P plan, PMF kit, Financial projection, Pitch deck, Audio briefing) — no fake functionality.

### 5. Convert Idea Lab notebook → venture
- Button on Idea Lab notebooks (requires `venture.create` and access to the notebook).
- Opens the F06 **New venture** form pre-filled: name = notebook title, icon = notebook emoji, Blueprint suggestion from AI (reads sources; shows reasons; user can change the three axes), capital envelope default = Σ planned budget of top-level nodes (editable), stage = `idea`.
- On success (single transaction): create venture → set `notebook.venture_id` → venture access defaults → audit entries. Idea nodes, notes, sources, chats and Studio outputs move with the notebook (same rows). Visibility rules switch to venture access; warn the user if the new venture's access would hide the notebook from someone who could see it before.
- Idempotent (double submit creates one venture).

### 6. API
`GET/POST/PATCH/DELETE …/notebooks/{id}/idea-nodes[/{nodeId}]`, `POST …/idea-nodes/{id}/move`, `POST …/notebooks/{id}/studio/idea-tree:generate`, `POST …/studio/outputs/{id}:accept` (with selected node keys), `GET/POST …/notebooks/{id}/studio/lean-canvas[:generate]`, `GET …/studio/outputs/{id}/versions`, `POST …/notebooks/{id}:convert-to-venture`.

## Out of scope
Other Studio outputs, collaborative real-time editing (last-write-wins with `version` conflicts → 409 and a "reload" prompt).

## Acceptance criteria
1. Generating an Idea Tree never writes nodes until the user accepts; accepted nodes carry citations that open the right source location.
2. Outline keyboard editing works end to end (Playwright).
3. In a venture notebook, recording an expense against a branch increases that branch's and its ancestors' Burned and the venture envelope's Burned by the same amount.
4. A node with ledger lines cannot be deleted (`IDEA_NODE_HAS_LEDGER_LINES`), only archived.
5. Lean Canvas blocks without evidence show the "Not enough information" text (mocked model test + post-processing check that every bullet has ≥1 valid citation or is that message).
6. Converting an Idea Lab notebook creates exactly one venture in stage `idea`, moves the notebook, and pre-fills the envelope from planned budgets.
7. Concurrent edits to the same node → second save gets 409 with a clear message.
8. Tree limits enforced (`IDEA_TREE_LIMIT`).

## Tests
Unit (tree operations, budget roll-ups, burned roll-ups, diff builder), integration (generation with mocked model, accept flow, conversion transaction, FK rule for `idea_node_id`), e2e (build tree, generate canvas, convert idea → venture, record expense on a branch).
