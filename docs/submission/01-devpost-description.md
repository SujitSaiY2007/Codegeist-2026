# Devpost project description (paste into the Devpost story fields)

**Project name:** Specmoor
**Tagline (under 60 chars):** Done means built on the spec as it stands.
**Category:** Software Teams. **Bonus pick:** Atlassian MCP (`rovo:mcp`). Fallback: Best Agents. Decide by 18 Dec, see `05-michael-checklist.md`.

---

## Inspiration

A coding agent reads the checkout spec on Monday. On Wednesday the product manager changes the refund window from 30 days to 14. On Friday the pull request merges, the Jira item moves to Done, and the code still refunds after 30. Nobody was careless: the item was green, the spec page was green, and the link between them was a memory.

Teams now have people and coding agents writing against the same Confluence page. We wanted one question to have a checkable answer: **which version of the spec was this work built on, and is that still the version?**

## What it does

Specmoor locks a Jira work item to the exact version and SHA-256 of every spec section it depends on (Confluence sections, the parent epic, linked work items, acceptance criteria). It keeps a receipt of what each coding agent was actually handed, and a work item can reach Done only when the agent's latest receipt matches the current lock, or a person has resolved each difference with a note.

- **Receipt matches lock.** The Done gate. No receipt, a section read at an old version, or a section never read blocks Done and names the section and both versions. "Code updated" never waives it: the agent has to read the new version.
- **Spec change detection.** A Confluence edit is diffed section by section against every lock that pins it. Every wording change is material by default; only whitespace, case, formatting and punctuation outside numbers are cosmetic. Jira emails the assignee and watchers (one email per item per edit, through Jira's own API).
- **What the code relies on.** The agent records the one to three sentences its work relies on. When the spec changes, Specmoor says whether each sentence holds or broke, with a word diff: "the code relied on 30 days, the spec now says 14". Plain text matching, no model.
- **Built on an old spec.** Reverse lookup from a spec edit to the agent work built on it, done work first, on the project Ship check page and on the Confluence page byline.
- **Specmoor Steward (Rovo agent).** Explains what changed, who built on the old version and what to redo, and can play the coding agent for judges on a Rovo site.
- **MCP server (7 tools).** `get-context-pack`, `get-context-delta`, `verify-lock` and four more, so Claude Code, Cursor or any MCP client pulls context from Specmoor. MCP is pull-based, so a repo guardrail tells the agent to call the delta before every commit.
- **Hash-chained event log.** Every lock, pack, acknowledgement, change, resolution and rebase stores the SHA-256 of the previous event, and Verify log shows any event changed, reordered or removed. Tamper-evident, not signed.

A retrieval is not compliance. A receipt proves what the agent was given, not that its code follows it. That is why Done still needs a human resolution when the spec moved.

## How we built it

Atlassian Forge, Runs on Atlassian, everything inside Atlassian: Forge functions, Forge SQL, Rovo. No egress, no external LLM, no API keys, no paid service. Modules: `jira:issuePanel`, `jira:issueContext`, `jira:projectPage`, `confluence:contentBylineItem`, `jira:workflowValidator`, triggers, a 5-minute sweep, `sql`, `rovo:agent`, nine actions and `rovo:mcp`. The core (section splitting, hashing, diff, classification, gate, event chain, assumption check) is pure code with 120 unit tests, and the same code runs the in-app evaluation set.

## Challenges

- A Jira-required app got a 401 when it called Confluence as the app, so each product reads its own data and one shared Forge SQL store joins them.
- Forge events can lag, so detection always re-reads live and a sweep covers missed events.
- Jira does not let apps attach a workflow validator (ECO-911). Done readiness therefore shows on every work item without setup, and a move to Done past a blocked gate is recorded and flagged red even if the optional validator is absent.
- Judges' free sites have no Rovo, so a built-in sample agent runs the same pack, delta and verify-lock code, labelled "Sample agent".

## Accomplishments and the numbers (all from the app itself)

These are results of Specmoor's own scripted evaluation set and tests, not measurements from customer teams. We have no field data and do not claim any.

- **12 of 12** scripted spec edits classified as expected (numbers, negations, may to must, a table row, a deletion, a rename, three cosmetic edits that raised nothing, one unpinned edit).
- **14 of 14** receipt-matches-lock stories gave the expected Done result, **12 of 12** reverse lookups found the right agent work, **8 of 8** assumption checks said holds or broke correctly.
- **120** unit tests pass. **9 of 9** steps of the one-click demo ran on a real site.

Run them yourself: Ship check, **Run evaluation**, or **Play the demo**.

## What we learned

The valuable fact is not "the spec changed", it is "this agent's work was built on the old one". Shifting from drift alerts to a receipt that must equal the lock made the gate checkable and kept the pitch honest.

## What's next

Requirement dependency graph, a "verified" state backed by test references, Bitbucket pull request checks, and Teamwork Graph links. Attaching the Done validator automatically once Atlassian opens it to apps.

## Built with

Atlassian Forge, Forge SQL, Rovo agent, Rovo MCP, Jira, Confluence, UI Kit, Node.js, React.

## Try it

Production installation link and testing steps are in the dedicated Devpost fields. Fastest path: install, open **Apps, Specmoor Ship check**, select **Create sample**, then **Play the demo**.
