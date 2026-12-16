# Technical explanation (Devpost technical field)

**Platform.** Forge app, Runs on Atlassian (`forge eligibility` passes). Jira required, Confluence optional (`app.compatibility`), one install and one Forge SQL store for both.

**Integrated Atlassian products.** Jira (issue panel, issue context sidebar, project page, workflow validator, issue-updated trigger, `/notify` for email), Confluence (byline item, updated, snapshotted and published page triggers, section reads), Rovo (a `rovo:agent` with nine actions, plus `rovo:mcp` exposing seven tools).

**Data flow.**
1. Work item to In Progress: Specmoor splits each linked Confluence page (storage format or ADF) into sections with stable ids (explicit heading id such as `REF-01`, else heading path), hashes each with SHA-256 and writes `sm_lock`, `sm_pin` rows plus a deterministic `specmoor.lock.json` and lock hash.
2. A Confluence or Jira edit fires a trigger; an hourly sweep covers missed events. Detection re-reads live, diffs every lock that pins the changed content (LCS word diff), classifies every wording change as material unless it is whitespace, case, formatting or punctuation outside numbers, and writes `sm_drift`. Numbers, negations, dates and obligations are shown as markers, never used to pass a change.
3. An agent calls `get-context-pack` or `get-context-delta` (MCP or the Steward). Specmoor hands it the sections and writes an `sm_receipt` with the hashes it handed over. `verify-lock` is read-only and cannot refresh a receipt.
4. `record-assumptions` stores sentences copied exactly from the pack (`sm_assumption`); on change each is "holds" or "broke" by folded exact-text match, with word diff. It explains, and does not pass or block anything.
5. Done gate (`lib/receiptgate.js`): the latest agent's receipt hashes must equal the lock for every pin, or each difference has a human resolution (no change needed, not relevant) recorded after the read, or a "no coding agent worked on this" attestation bound to the lock hash. The same function serves the panel, sidebar, MCP and the workflow validator, so they cannot disagree.
6. Everything is appended to `sm_event`, each row storing the SHA-256 of the previous. Verify log recomputes the chain.

**Why it is dependable.** Pure, unit-tested core (`src/lib/`, 127 tests); the evaluation set (12 edits, 14 receipt stories, 12 reverse lookups, 8 assumption checks) is both test fixtures and an in-app scorecard.

**Security and privacy.** Locks are captured as the app, but anything shown to a person is checked against that person's access first; a section is never shown to someone who cannot open the page. Rovo action inputs are validated (work item key checked against the caller's access) and caller identity comes from the Forge context. Emails never quote the spec. No data leaves Atlassian; no external LLM or API.

**Cost.** Free to build and run: no Forge LLM calls, no external services.

**Preview and limits (honest).** `rovo:mcp` and `jira:workflowValidator` are Preview modules. `app.rovo`, required from 5 Jan 2027 for MCP apps, is still rejected by CLI 16.1.0 and manifest 13.11.0-next.4 (checked 12 Dec); the block is ready, commented out. Apps cannot attach a validator (ECO-911), so it is an optional admin step and the app flags any Done-while-blocked move. MCP is pull-based and the log covers Specmoor-mediated retrievals and explicit human actions only.
