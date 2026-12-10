# ContextLock

**Context receipts for Jira work.** ContextLock pins the exact version of every piece of context a work item is built on, records which person or AI agent read which version, and tells each of them, precisely, what changed since.

> PAY-142 was built against version 3 of the checkout spec. The spec is on version 5. Nobody told the developer, or the coding agent that wrote half the code.

Built on Atlassian Forge for [Codegeist 2026](https://codegeist2026.devpost.com/) (Apps for Software Teams). Theme: *Build with context. Ship with confidence.*

## What it does

| | |
|---|---|
| **Lock** | When a work item moves to In Progress, ContextLock pins every section of the Confluence pages it links (or only the linked heading, for `#anchor` links), its parent epic, its linked work items and its acceptance criteria: version, content hash and text, in Forge SQL. |
| **Context Receipts** | Every read is recorded per actor: the person who started the work, a Rovo agent, or a coding agent such as Claude Code or Cursor calling the MCP tools. Each receipt says which version of which section that reader built on. |
| **Detect** | A Confluence page edit (or a Jira edit to a pinned epic or linked item) is diffed section by section against every lock that pins it. Only sections a work item actually depends on raise a change, and each change is classified as **material** (numbers, obligations, negations, new or removed rules) or **minor** (wording, typos). |
| **Re-sync agents** | `get-context-delta` returns only what changed since *this* agent's last receipt, with a word diff against the exact version it read. Agents call it before finishing, so they catch changes made while they worked. |
| **Gate** | A Jira workflow validator blocks Done while a material change is unreviewed. A reviewer marks each change *Work updated* (rebase) or *Not relevant* (dismiss); both move the pin and keep the audit trail. |
| **Ship check** | A project page lists every release with each item's context freshness, and flags work that **shipped on context that changed afterwards**. |
| **Explain** | The **Context Steward** Rovo agent explains what changed, who built on the old version, and what to redo, and can post that as a comment. |

## Architecture

```
Confluence page edit ─┐                                     ┌─ Jira issue panel (UI Kit)
Jira issue edit ──────┼─► triggers + 5-min sweep ─► detect ─┤
In Progress ──────────┘        (always re-read live,         ├─ Confluence byline (UI Kit)
                                idempotent)                  ├─ Ship check project page
                               │                             ├─ Done validator
                               ▼                             └─ Rovo agent + MCP tools
                     Forge SQL: cl_lock, cl_pin,
                     cl_drift, cl_receipt
```

- `src/lib/` is pure and unit-tested: storage-format and ADF section splitting, hashing, link parsing (including tiny links and heading anchors), LCS word diff, material/minor classification, drift computation.
- `src/services/` holds lock capture, detection and review, receipts (pack, delta, impact, status), Ship check and the one-click sample.
- `src/handlers/` maps Forge entry points (triggers, validator, resolvers, Rovo actions) onto the services.
- Everything runs on Atlassian: Forge functions, Forge SQL, Rovo. No egress, no external LLM, no API keys.

### Forge modules

`jira:issuePanel`, `jira:projectPage`, `confluence:contentBylineItem`, `jira:workflowValidator`, `trigger` (Jira issue updated, Confluence page updated, live-doc snapshot and publish, app installed), `scheduledTrigger` (5-minute sweep, migrations), `sql`, `rovo:agent`, `action` x6, `rovo:mcp` (4 tools).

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
forge deploy
forge install --demo-site -p Jira
forge install --demo-site -p Confluence
```

No demo site yet? Run `forge site provision` first: it creates a 90-day site with Jira, Confluence and Rovo. Free developer sites do not have Rovo.

After changing scopes or modules, run `forge deploy` then `forge install --demo-site -p Jira --upgrade` (and the same for Confluence). For live logs: `forge logs -e development --since 15m`.

## Try it (testing steps for judges)

1. Open any company-managed Jira project, then **Apps → ContextLock Ship check** and select **Create sample**. It creates a "Checkout spec" page in your first Confluence space and three work items: one depends on the whole spec, one only on its *Refunds* section, one only on *Receipts*. The first two start right away, so their context is locked.
2. Open one of the started items. The **ContextLock** panel lists what it was built on.
3. Back on Ship check, select **Change the sample spec**: the refund window changes from 30 to 14 days. The two items that depend on *Refunds* turn amber; the *Receipts* item does not.
4. Open an amber item: the panel shows the word diff (30 → 14), classifies it as material, and names who built on the old version.
5. Ask Rovo, with the **Context Steward** agent: "What changed in the context of this work item?"
6. Optional, to see the gate: in the project's workflow, add the **ContextLock - context reviewed** validator to the transition to Done. Moving the amber item to Done is then blocked until the change is reviewed in the panel.

## Connect a coding agent (MCP)

A site admin enables external access in **Atlassian Administration → Apps → Sites → (site) → Connected apps → ContextLock**. The MCP endpoint is `https://mcp.atlassian.com/forge/<app id>` (the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`). Tools: `get-context-pack`, `get-context-delta`, `get-context-status`, `find-impacted-work`.

## Status and known limits

- `rovo:mcp` is a Preview module. From 5 Jan 2027, apps with `rovo:mcp` must declare `app.rovo` metadata; Forge CLI 16.1.0 still rejects that field, so it is ready but commented out in `manifest.yml`.
- `jira:workflowValidator` must be added to a workflow by an admin; the panel shows the blocked state either way.
- Confluence live docs emit `snapshotted` at the end of an edit session rather than on every keystroke, so changes appear when the session ends. The 5-minute sweep and **Check now** cover late or missing events.

## Licence

MIT
