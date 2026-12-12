# Specmoor

**Done means the code was built against the spec as it stands.** Specmoor locks a Jira work item to the exact version and SHA-256 of every spec section it depends on, keeps a receipt of which version each coding agent read, and lets the item reach Done only when the agent's latest receipt matches the current lock, or a person has resolved each difference.

> PAY-142 was built against version 3 of the checkout spec. The spec is on version 5. The coding agent that wrote half the code read version 3. Specmoor keeps PAY-142 out of Done, names the section and both versions, and lists every other piece of agent work built on the old spec.

Built on Atlassian Forge for [Codegeist 2026](https://codegeist2026.devpost.com/) (Apps for Software Teams). Theme: *Build with context. Ship with confidence.* Specmoor connects Confluence specs, Jira work, the people on it and the coding agents writing it, so a team can ship knowing which version of the spec each change was built on.

## What it does

| | |
|---|---|
| **Receipt matches lock** | Besides every material change being resolved, Done needs the coding agent's latest receipts to carry the same SHA-256 as the current lock for every pinned section. No receipt, a section read at an old version, or a section never read blocks Done with the exact section and both versions. A person can resolve a difference as *no change needed* or *not relevant* (after the agent's read), or record that no coding agent worked on the item, which only holds for the lock hash it was given for. *Code updated* never waives: the agent must read the new version. |
| **verify-lock** | MCP tool an agent calls before it says it is done. Read-only (it never refreshes a receipt, so calling it cannot make stale work pass), logged, and it tells the agent exactly what to re-read. |
| **Built on an old spec** | The reverse lookup from a spec edit to agent work: on Ship check for the project, and on the Confluence page byline for that page, every agent whose latest receipt for a section is no longer current, done work first. |
| **Lock** | When a work item moves to In Progress, Specmoor pins every section of the Confluence pages it links (or only the linked heading, for `#anchor` links), its parent epic, its linked work items and its acceptance criteria: version, SHA-256 and text, in Forge SQL. The result is a deterministic `specmoor.lock.json` with a lock hash. |
| **Receipts** | Verified agent reads plus explicit human acknowledgements. An agent gets a receipt for every section Specmoor hands it through `get-context-pack` or `get-context-delta`; a person gets one by acknowledging or resolving. Specmoor does not claim to see people reading Confluence in another tab. |
| **Detect** | A Confluence edit (or a Jira edit to a pinned epic or linked item) is diffed section by section against every lock that pins it. Sections keep their identity through an explicit heading id (such as `REF-01`), else the heading path; renames are matched by unchanged text. **Every wording change is material.** Only whitespace, case, formatting and punctuation outside numbers are cosmetic. Negations, numbers, dates and obligations are shown as markers that explain the change, never used to pass it. |
| **Email the team** | When a spec edit opens a new change on a work item, Jira itself emails the assignee and watchers (one email per item per edit, through Jira's own `/notify` API, so nothing leaves Atlassian). The email never quotes the spec, because a watcher may not be able to open the page: it gives the counts and links to the work item. Each email is a `CHANGE_NOTIFIED` event in the log, a refusal is `CHANGE_NOTIFY_REFUSED`, and Ship check shows **Email alerts: Off on this site** when the site has outgoing mail turned off. Turn it off per environment with `forge variables set SPECMOOR_EMAIL off`. |
| **Re-sync agents** | MCP is pull-based. `get-context-delta` returns only what changed since that agent's own last receipt, with a word diff against the exact version it read. The **agent guardrail** (five lines for `CLAUDE.md`, `AGENTS.md` or `.cursorrules`) tells the agent to pull context from Specmoor and to call the delta before every commit or pull request. |
| **Resolve and gate** | Each change is resolved with an outcome (code updated, no change needed, not relevant), a required note and an optional pull request or test reference; the lock is then rebased to the new version. Both are logged. The panel shows **Done readiness**, and the Jira workflow validator enforces the same check on the transition to Done. |
| **Ship check** | A project page lists every release with each item's context freshness, and flags work that **shipped on context that changed afterwards**. |
| **Evaluation set** | Ten work items and twelve scripted edits (two numbers, two negations, may to must, a table row, a deletion, a rename, three cosmetic edits, one unpinned edit), plus fourteen receipt-matches-lock stories (match, no receipt, attested, attestation outdated, stale with the change open, stale after a rebase, agent caught up, waived, cosmetic, two agents, partial read, deleted section, unpinned edit) and a reverse lookup per edit. All run as unit tests and as a scorecard on Ship check. |
| **Event log** | Every lock, pack, retrieval, acknowledgement, detected change, resolution and rebase is an event that stores the SHA-256 of the previous one. **Verify log** recomputes the chain and shows any event that was changed, reordered or removed. Tamper-evident, not signed: it backs up the gate, it is not the pitch. |
| **Explain** | The **Specmoor Steward** Rovo agent explains what changed, who built on the old version, and what to redo; it can post that as a comment, record a resolution, and verify the log. |

## Architecture

```
Confluence page edit ─┐                                     ┌─ Jira issue panel (UI Kit)
Jira issue edit ──────┼─► triggers + 5-min sweep ─► detect ─┤
In Progress ──────────┘        (always re-read live,         ├─ Confluence byline (UI Kit)
                                idempotent)                  ├─ Ship check project page
                               │                             ├─ Done validator
                               ▼                             └─ Rovo agent + MCP tools
                     Forge SQL: sm_lock, sm_pin, sm_drift,
                     sm_receipt, sm_event (hash chain)
```

- `src/lib/` is pure and unit-tested: storage-format and ADF section splitting with explicit section ids, hashing, link parsing (including tiny links and heading anchors), LCS word diff, material/cosmetic classification, drift computation, the event hash chain, the lockfile and the evaluation set.
- `src/services/` holds lock capture, detection and resolution, the event log, receipts (pack, delta, impact, status), Ship check and the one-click sample.
- `src/handlers/` maps Forge entry points (triggers, validator, resolvers, Rovo actions) onto the services.
- Everything runs on Atlassian: Forge functions, Forge SQL, Rovo. No egress, no external LLM, no API keys.

### Forge modules

`jira:issuePanel`, `jira:issueContext` (Done readiness on every work item), `jira:projectPage`, `confluence:contentBylineItem`, `jira:workflowValidator`, `trigger` (Jira issue updated, Confluence page updated, live-doc snapshot and publish, app installed), `scheduledTrigger` (5-minute sweep, migrations), `sql`, `rovo:agent`, `action` x8, `rovo:mcp` (6 tools).

The app is Jira-required and Confluence-optional (`app.compatibility`), so one installation, and one Forge SQL store, serves both products.

### Permission model

- Locks are captured as the app; anything shown to a person is checked against that person first. A page section is never shown to someone who cannot open the page, and the byline only lists work items the viewer can open.
- Rovo action inputs come from a language model, so the work item key is validated and checked against the caller's access, and the caller's identity always comes from the Forge context.
- When an external MCP client calls without a user consent entry, the per-user check cannot run; the tools then fall back to the app's access, which a site admin granted when enabling external MCP exposure for the app.

## Develop (Windows PowerShell)

Requires Node 22 or 24 and Forge CLI 16.1 or later.

```powershell
npm install -g @forge/cli@latest
forge --version                      # 16.1.0 or later
git clone https://github.com/SujitSaiY2007/Codegeist-2026.git
cd Codegeist-2026
npm install
npm test                             # unit tests for the pure core
forge register                       # first time only: writes your app id into manifest.yml
forge lint
forge eligibility                    # checks Runs on Atlassian eligibility
forge deploy
forge install --demo-site -p Jira
forge install --demo-site -p Confluence
```

No demo site yet? Run `forge site provision` first: it creates a 90-day site with Jira, Confluence and Rovo. Free developer sites do not have Rovo.

After changing scopes or modules, run `forge deploy` then `forge install --demo-site -p Jira --upgrade` (and the same for Confluence). For live logs: `forge logs -e development --since 15m`.

## Try it (testing steps for judges)

Install Specmoor on both Jira and Confluence. Rovo must be on for step 3 (it is on demo sites). No coding agent or MCP client is needed: the Specmoor Steward Rovo agent can play the coding agent. If the Ship check tab shows a Jira 404 right after installing, wait a minute and reload the page.

1. Make sure Confluence has at least one space (any name). Open any company-managed Jira project, then **Apps → Specmoor Ship check** and select **Create sample**. It creates a "Checkout spec" page in your first Confluence space and three work items: one depends on the whole spec, one only on its *Refunds* section, one only on *Receipts*. The first two start right away, so their context is locked.
2. Open the item that depends on *Refunds*. The **Specmoor** panel lists what it was built on, and Done readiness reads **Blocked (no agent receipt)**: no coding agent has read this context yet.
3. Open Rovo, choose the **Specmoor Steward** agent and ask: "Get the context pack for PAY-2 as agent Rovo" (use your item's key). Back in the panel, the receipts show Rovo read every section at the current version, and Done readiness reads **Ready**.
4. On Ship check, select **Change the sample spec**: the refund window changes from 30 to 14 days. The two items that depend on *Refunds* turn amber; the *Receipts* item does not.
5. Open the item again: **Done readiness: Blocked**, with the word diff (30 → 14), the "number" marker, and Rovo's receipt for *Refunds* now shown at the old version. The **Built on an old spec** table on Ship check, and the byline on the spec page, list that agent work.
6. Select **Resolve**, choose **Code updated** and add a note: the lock rebases, but Done stays blocked, because the agent's receipt is still for the old version. Ask the Steward: "Get the context delta for PAY-2 as agent Rovo", then "Verify the lock for PAY-2 as agent Rovo". The verdict is current and Done readiness reads **Ready**.
7. For an item no agent touched, select **No coding agent worked on this** instead. It holds only for the lock it was recorded against.
8. Open **specmoor.lock.json** and **Event log** (with chain verification) in the panel.
9. On Ship check, select **Run evaluation**: 12 of 12 edits, 14 of 14 receipt-matches-lock scenarios, 12 of 12 reverse lookups.
10. Optional: the panel and the **Specmoor** sidebar status show the gate on every item without any setup. To have Jira also refuse the move, a Jira admin adds the **Specmoor - context reviewed** validator to the transition to Done (company-managed project: Project settings → Workflows → edit → Done transition → Rules → Add). Ship check lists the same steps. Jira does not let apps attach validators themselves.

With a real coding agent (Claude Code, Cursor or any MCP client), the agent calls `get-context-pack`, `get-context-delta` and `verify-lock` over MCP instead of step 3 and 6; see below.

## Connect a coding agent (MCP)

A site admin enables external access in **Atlassian Administration → Apps → Sites → (site) → Connected apps → Specmoor**. The MCP endpoint is `https://mcp.atlassian.com/forge/<app id>` (the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`). Tools: `get-context-pack`, `get-context-delta`, `get-context-status`, `find-impacted-work`, `verify-context-log`, `verify-lock`. Copy the **Agent guardrail** from the issue panel into your repo so the agent knows to use them.

## Status and known limits

- `rovo:mcp` is a Preview module. From 5 Jan 2027, apps with `rovo:mcp` must declare `app.rovo` metadata; Forge CLI 16.1.0 still rejects that field, so it is ready but commented out in `manifest.yml`.
- `jira:workflowValidator` is Preview, works in company-managed projects, and must be added to a workflow by an admin. The panel's Done readiness shows the same check either way.
- Confluence live docs emit `snapshotted` at the end of an edit session rather than on every keystroke, so changes appear when the session ends. The 5-minute sweep and **Check now** cover late or missing events.

## Licence

MIT
