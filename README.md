<p align="center"><img src="docs/brand/specmoor-logo.png" alt="Specmoor" width="560"></p>

# Specmoor

**Done means built on today's spec.**

**Done means the code was built against the spec as it stands.** Specmoor locks a Jira work item to the exact version and SHA-256 of every spec section it depends on, keeps a receipt of which version each coding agent read, and lets the item reach Done only when the agent's latest receipt matches the current lock, or a person has resolved each difference.

> PAY-142 was built against version 3 of the checkout spec. The spec is on version 5. The coding agent that wrote half the code read version 3. Specmoor keeps PAY-142 out of Done, names the section and both versions, and lists every other piece of agent work built on the old spec.

Built on Atlassian Forge for [Codegeist 2026](https://codegeist2026.devpost.com/) (Apps for Software Teams). Theme: *Build with context. Ship with confidence.* Specmoor connects Confluence specs, Jira work, the people on it and the coding agents writing it, so a team can ship knowing which version of the spec each change was built on.

## What it does

| | |
|---|---|
| **Receipt matches lock** | Besides every material change being resolved, Done needs the coding agent's latest receipts to carry the same SHA-256 as the current lock for every pinned section. No receipt, a section read at an old version, or a section never read blocks Done with the exact section and both versions. A person can resolve a difference as *no change needed* or *not relevant* (after the agent's read), or record that no coding agent worked on the item, which only holds for the lock hash it was given for. *Code updated* never waives: the agent must read the new version. |
| **verify-lock** | MCP tool an agent calls before it says it is done. Read-only (it never refreshes a receipt, so calling it cannot make stale work pass), logged, and it tells the agent exactly what to re-read. |
| **What the code relies on** | The agent records the one to three spec sentences its work relies on (`record-assumptions`, copied exactly from the context pack). When the spec changes, Specmoor checks each against the section's current text: it *holds* while the sentence is still there, and *broke* when its words changed or the section went, with a word diff against what the spec says now. Case, formatting and punctuation never break one. So the panel and the Steward say "the code relied on 30 days, the spec now says 14", not only "this section changed". It explains; it never passes a change, and the Done gate does not read it. Plain text matching, no model. |
| **Built on an old spec** | The reverse lookup from a spec edit to agent work: on Ship check for the project, and on the Confluence page byline for that page, every agent whose latest receipt for a section is no longer current, done work first. |
| **Lock** | When a work item moves to In Progress, Specmoor pins every section of the Confluence pages it links (or only the linked heading, for `#anchor` links), its parent epic, its linked work items and its acceptance criteria: version, SHA-256 and text, in Forge SQL. The result is a deterministic `specmoor.lock.json` with a lock hash. |
| **Receipts** | Verified agent reads plus explicit human acknowledgements. An agent gets a receipt for every section Specmoor hands it through `get-context-pack` or `get-context-delta`; a person gets one by acknowledging or resolving. Specmoor does not claim to see people reading Confluence in another tab. |
| **Detect** | A Confluence edit (or a Jira edit to a pinned epic or linked item) is diffed section by section against every lock that pins it. Sections keep their identity through an explicit heading id (such as `REF-01`), else the heading path; renames are matched by unchanged text. **Every wording change is material.** Only whitespace, case, formatting and punctuation outside numbers are cosmetic. Negations, numbers, dates and obligations are shown as markers that explain the change, never used to pass it. |
| **Email the team** | When a spec edit opens a new material change on a work item, Jira itself emails the assignee and watchers (one email per item per edit, through Jira's own `/notify` API, so nothing leaves Atlassian). The email never quotes the spec, because a watcher may not be able to open the page: it gives the counts and links to the work item. Each email is a `CHANGE_NOTIFIED` event in the log, a refusal is `CHANGE_NOTIFY_REFUSED`, and Ship check shows **Email alerts: Off on this site** when the site has outgoing mail turned off. Turn it off per environment with `forge variables set SPECMOOR_EMAIL off`. |
| **Re-sync agents** | MCP is pull-based. `get-context-delta` returns only what changed since that agent's own last receipt, with a word diff against the exact version it read. The **agent guardrail** (six lines for `CLAUDE.md`, `AGENTS.md` or `.cursorrules`) tells the agent to pull context from Specmoor and to call the delta before every commit or pull request. |
| **Resolve and gate** | Each change is resolved with an outcome (code updated, no change needed, not relevant), a required note and an optional pull request or test reference; the lock is then rebased to the new version. Both are logged. The panel shows **Done readiness**, and the Jira workflow validator enforces the same check on the transition to Done. |
| **Ship check** | A project page lists every release with each item's context freshness, and flags work that **shipped on context that changed afterwards**. |
| **Evaluation set** | Ten work items and twelve scripted edits (two numbers, two negations, may to must, a table row, a deletion, a rename, three cosmetic edits, one unpinned edit), plus fourteen receipt-matches-lock stories (match, no receipt, attested, attestation outdated, stale with the change open, stale after a rebase, agent caught up, waived, cosmetic, two agents, partial read, deleted section, unpinned edit) and a reverse lookup per edit, and eight assumption checks (a number, a negation, a deletion, cosmetic edits, and a section that changed elsewhere while the relied-on sentence held). All run as unit tests and as a scorecard on Ship check. |
| **Event log** | Every lock, pack, retrieval, acknowledgement, detected change, resolution and rebase is an event that stores the SHA-256 of the previous one. **Verify log** recomputes the chain and shows any event that was changed, reordered or removed. Tamper-evident, not signed: it backs up the gate, it is not the pitch. |
| **Specmoor Steward** | The Rovo agent explains what changed, who built on the old version, and what to redo; it can post that as a comment, record a resolution, and verify the log. It can also play the coding agent (pack, delta and verify-lock as agent Rovo). The panel's **Next step** card opens it with the right question for the item's state. |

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

`jira:issuePanel`, `jira:issueContext` (Done readiness on every work item), `jira:projectPage`, `confluence:contentBylineItem`, `jira:workflowValidator`, `trigger` (Jira issue updated, Confluence page updated, live-doc snapshot and publish, app installed), `scheduledTrigger` (5-minute sweep, migrations), `sql`, `rovo:agent`, `action` x9, `rovo:mcp` (7 tools).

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

Install Specmoor on Jira and on Confluence from the installation link, then open any company-managed Jira project and select **Apps → Specmoor Ship check**.

**Fastest: one click, about a minute.** Select **Play the demo**. On a fresh sample it plays the whole story and shows what each step really returned: a coding agent reads the spec and records what its code relies on, the product manager changes the refund window from 30 to 14 days, Specmoor flags exactly the work built on it (with the word diff, the broken sentence, Done readiness and the email result), explains what to redo, a developer resolves it, the agent catches up and `verify-lock` says current, a cosmetic edit changes nothing, the blocked item is refused or flagged at Done while the ready one moves, and the event log and evaluation numbers close it. Then select **Open** to see the result on the work item itself, or **Ask the Steward** where Rovo is on.

**Step by step with the guide, about ten minutes.** The **Guide** card docked on the right of Ship check shows one step at a time: what to do, where, and the button that does it. When the step is on another page, the button takes you there (**Go to PAY-14**), and the same guide sits in the work item's Specmoor panel and right-hand sidebar and in the spec page's byline in Confluence. It checks the sample's event log every few seconds, so it moves on by itself when a step is done, including steps done in Rovo or over MCP.

1. **Create the sample.** On Ship check, select **Create sample**. It makes a "Checkout spec" page in your first Confluence space and three work items: one built on the whole spec, one only on its *Refunds* section, one only on *Receipts*. The first two start at once, so their context is locked.
2. **A coding agent reads the spec.** Select **Go to** the *Refunds* item. The panel says **Done readiness: Blocked (no agent receipt)**. Select **Ask the Steward to read it**: Rovo opens with the **Specmoor Steward**, which pulls the context pack as agent Rovo and records the sentences its work relies on. Done readiness turns **Ready** and **What the code relies on** lists the sentences.
3. **The spec changes.** Select **Change the spec** (refund window 30 → 14 days), or edit the page in Confluence yourself. The two items built on *Refunds* turn amber and the *Receipts* item does not. **What the code relies on** shows the sentence that broke, **Built on an old spec** on Ship check and the page byline list the agent's work, and Jira emails the assignee and watchers (if the site has outgoing mail on).
4. **See what changed.** Select **Ask the Steward** (or **Show what changed**): the section, both versions, the exact words, who built on the old version and what to redo.
5. **Resolve.** In the panel, select **Resolve** under the change, choose **Code updated** and add a note. The lock rebases, but Done stays **Blocked**: the agent's receipt is still for the old version.
6. **The agent catches up.** Select **Ask the Steward to catch up**: it pulls only the changed section, with a word diff, then `verify-lock` says *current* and Done readiness reads **Ready**.
7. **The contrast.** Select **Make a cosmetic edit** (refund → Refund). It shows as cosmetic, Done readiness does not move, and no email goes out.
8. **Done.** Select **Move to Done** (or use Jira's status button). Optional: to have Jira refuse a blocked move, add the **Specmoor - context reviewed** validator to the Done transition (Ship check, **Have Jira enforce Done**). Without it, a move past a Blocked gate is recorded in the event log and flagged red on Ship check and in the sidebar.
9. **The proof.** Select **Check the proof**: the hash chain of the item's event log is verified and the evaluation set runs (12 of 12 edits, 14 of 14 receipt-matches-lock scenarios, 12 of 12 reverse lookups, 8 of 8 assumption checks). The panel's **Event log** and **specmoor.lock.json** show the same record.

Recording the sentences the code relies on (`record-assumptions`) runs without a Rovo confirmation card: it writes only Specmoor's own record, never Jira or Confluence, so the Steward records them and says which, and you can ask it to change them. The guide and the demo exist only for the sample: real work items and pages never show them, and `forge variables set SPECMOOR_GUIDE off` hides both everywhere.

**No Rovo on your site?** Free Jira sites do not include Rovo. On the sample work items the guide then offers **Run the sample agent** instead: it calls the same code as the `get-context-pack`, `get-context-delta` and `verify-lock` MCP tools, and its receipts are labelled *Sample agent*, so steps 2 and 6 work the same. It only works on the sample's work items. A real coding agent can do the same over MCP (below).

### Where each feature is

| Feature | Where to see it | Guide step |
|---|---|---|
| Receipt matches lock (the Done gate) | Panel: Done readiness and Receipt matches lock; sidebar lozenge on every work item | 2, 5, 6 |
| Specmoor Steward (Rovo agent) | Guide buttons; panel Next step on real work; the demo; Confluence byline; or pick it in Rovo | 2, 4, 6 |
| Lock and specmoor.lock.json | Panel: Built on, specmoor.lock.json | 1, 9 |
| Detect and classify changes | Panel: word diff and markers; Ship check releases | 3, 7 |
| Built on an old spec | Ship check table; spec page byline in Confluence | 3 |
| Spec-change emails | The assignee's and watchers' inbox; Ship check, Email alerts | 3 |
| Resolve and rebase | Panel: Resolve | 5 |
| verify-lock and get-context-delta | Steward, sample agent, or MCP | 6 |
| Done enforcement | Optional validator; Done while blocked flag on Ship check and in the sidebar | 8 |
| Hash-chained event log | Guide: Check the proof; panel: Event log | 9 |
| Evaluation set | Guide: Check the proof; Ship check: Run evaluation | 9 |
| What the code relies on (assumption check) | Panel card under Receipt matches lock; Steward and verify-lock name what broke | 2, 3 |
| MCP server (7 tools) | Claude Code, Cursor or MCP Inspector (below) | 2, 6 |

### If something looks wrong

| What you see | Why, and what to do |
|---|---|
| Ship check shows a Jira 404 right after installing | Jira is still registering the page. Wait a minute and reload. |
| No Steward buttons | The site has no Rovo. The guide offers **Run the sample agent**; real agents use MCP. |
| No guide on a work item | The guide shows only on the sample's work items and spec page, and not when `SPECMOOR_GUIDE` is off. |
| A Steward button does nothing | Open Rovo, choose **Specmoor Steward** and type the prompt shown under the buttons. |
| Create sample says there is no Confluence space | Create any space in Confluence, then select Create sample again. |
| Email alerts: Off on this site | Outgoing mail is off in the site's Jira settings. Everything else works. |
| The move to Done was not refused | The validator is optional and added by a Jira admin (Ship check lists the steps). Jira does not let apps add it themselves. The move is still recorded and flagged. |

## Connect a coding agent (MCP)

A site admin enables external access in **Atlassian Administration → Apps → Sites → (site) → Connected apps → Specmoor**. The MCP endpoint is `https://mcp.atlassian.com/forge/<app id>` (the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`). Tools: `get-context-pack`, `get-context-delta`, `get-context-status`, `find-impacted-work`, `verify-context-log`, `verify-lock`, `record-assumptions`. Copy the **Agent guardrail** from the issue panel into your repo so the agent knows to use them.

## Status and known limits

| Limit | What Specmoor does about it |
|---|---|
| Jira does not let apps attach a workflow validator ([ECO-911](https://jira.atlassian.com/browse/ECO-911)) | Done readiness shows on every work item (panel and sidebar) without setup. Ship check gives the admin the three steps to attach **Specmoor - context reviewed**. Without the validator, any move to Done past a Blocked gate is a `DONE_WHILE_BLOCKED` event in the hash-chained log and is flagged red on Ship check and in the sidebar. |
| Free Jira sites have no Rovo | The Steward buttons hide themselves when Rovo is off. The sample work items offer the built-in **sample agent**, and real coding agents use the MCP server. |
| `jira:workflowValidator` and `rovo:mcp` are Preview modules | The panel's Done readiness is the same check either way, and nothing depends on MCP being enabled. |
| From 5 Jan 2027, `rovo:mcp` apps must declare `app.rovo` | Forge CLI 16.1.0 and `@forge/manifest` 13.10.0 (and 13.11.0-next.4, checked 12 Dec 2026) still reject the field, so the block is ready but commented out in `manifest.yml`. |
| A fresh install can show a Jira 404 on Ship check | Jira registers the page a little after the install. Reload after a minute. |
| Confluence live docs emit `snapshotted` at the end of an edit session | Changes appear when the session ends. The 5-minute sweep and **Check now** cover late or missing events. |

## Licence

MIT
