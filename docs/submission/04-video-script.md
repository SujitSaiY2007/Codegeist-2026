# Demo video: script and shot list (target 3:20, hard limit under 5:00)

Rules baked in: the 30 to 14 days moment lands before 1:30; the agent receipt visibly goes stale; no "first" or "only" claims; MCP is pull-based (never "push"); a retrieval is not compliance; agents named in speech only (Claude Code, Cursor), no logos; every number is from the app. Record 1080p, mic close, screen at 125 percent browser zoom so the panel text is readable. Use the one-click **Play the demo** for take safety, but do the 30 to 14 moment live and by hand so the viewer sees the receipt go stale.

Before recording: fresh **Create sample**, a clean second tab on the Confluence page, notifications off.

| Time | On screen | Voiceover |
|---|---|---|
| 0:00 to 0:12 | Title card `docs/brand/specmoor-logo.png`, then cut to a Jira item "Refunds" at Done, green. | "This work item is Done. The checkout spec changed on Wednesday. The code was built on Monday's spec. Nothing in Jira knows that." |
| 0:12 to 0:30 | Ship check page, sample created. Item PAY panel: **Built on** Checkout spec v3, lock hash. | "Specmoor locks a Jira work item to the exact version and SHA-256 of every spec section it depends on, and keeps a receipt of what each coding agent was handed." |
| 0:30 to 0:55 | Panel: **Done readiness: Blocked (no agent receipt)**. Select **Ask the Steward to read it** (or **Run the sample agent**). Readiness flips to **Ready**; **What the code relies on** lists "Refunds are allowed within 30 days." | "A coding agent, here the Rovo agent Specmoor Steward, pulls the context pack. That is a receipt. It also records the sentence its code relies on: refunds within 30 days. Done readiness is Ready." |
| 0:55 to 1:25 | **Signature moment.** Split screen: Confluence page, edit "30 days" to "14 days", Publish. Switch to the panel: lock turns amber, **Receipt: old version** stale, **What the code relies on: broke**, word diff "30 to 14", **Built on an old spec** lists the agent work. Show the email arriving in the inbox. | "Now the product manager changes the refund window from 30 days to 14. The receipt goes stale: the agent read version 3, the spec is on 5. Specmoor names the section, both versions, and the exact sentence the code relied on: thirty days, now fourteen. Jira emails the assignee and watchers." |
| 1:25 to 1:45 | Ship check: **Built on an old spec** table, done work first. Confluence byline listing work items. | "The same lookup runs in reverse: from any spec edit to every piece of agent work built on the old version, on Ship check and on the Confluence page." |
| 1:45 to 2:15 | Panel **Resolve**: choose **Code updated**, add a note. Banner stays **Blocked**. Steward: **catch up** returns only the changed section with word diff, then `verify-lock` says current; **Ready**. | "A developer resolves the change. Notice it stays blocked: code updated never waives the gate, because the agent's receipt is still for the old version. The agent pulls only what changed since its own last read, verify-lock says current, and now Done is Ready. A retrieval is not compliance, so a person still resolves each difference." |
| 2:15 to 2:30 | Cosmetic edit button (refund to Refund): shows cosmetic, nothing moves, no email. | "Case, formatting and punctuation never raise an alarm." |
| 2:30 to 2:55 | MCP Inspector or Claude Code terminal calling `get-context-pack`, `verify-lock`. Show the guardrail lines in `CLAUDE.md`. | "Outside Rovo, Claude Code or Cursor connects over the Atlassian MCP server. MCP is pull-based, so a six-line guardrail in the repo tells the agent to call the delta before every commit." |
| 2:55 to 3:15 | **Check the proof**: Chain verified, evaluation 12 of 12 edits, 14 of 14 receipt stories, 12 of 12 reverse lookups, 8 of 8 assumption checks. Flash `npm test` 120 passing. | "Every lock, read and resolution is a hash-chained event, tamper-evident, not signed. Our scripted evaluation: twelve of twelve edits, fourteen of fourteen receipt stories. Those are results on our own test set, not customer data." |
| 3:15 to 3:25 | Logo card, install link text, "Forge. Runs on Atlassian. Free to run." | "Specmoor: Done means the code was built against the spec as it stands. Built on Forge, Jira, Confluence and Rovo. Install link and steps are in the submission." |

Total about 3:25. If over 3:45, cut the 2:15 to 2:30 cosmetic beat first, then shorten MCP.

## Do not say
"first", "only", "push" (about MCP), "every read is logged", "signed", "compliance", "drift detection" as the pitch, anything about customers or measured time saved.

## Thumbnail and YouTube text
Thumbnail: `docs/brand/devpost-thumbnail-3x2.png` cropped to 16:9 or the logo PNG. Title: "Specmoor: Done means built on the spec as it stands (Atlassian Codegeist 2026)". Description: one line what it does, GitHub link, and "Built for Atlassian Codegeist 2026". Visibility **Public** (not Unlisted), not made for kids.
