# Specmoor privacy policy

Last updated: 12 December 2026

Specmoor is a Forge app for Jira and Confluence, built for Atlassian Codegeist 2026. It is free and has no paid tiers.

## Where your data lives

Specmoor runs entirely on Atlassian's Forge platform ("Runs on Atlassian"). It declares no external network access (no egress), calls no third-party services and uses no external AI or language model. Everything it stores is kept in the app's Forge SQL database, hosted by Atlassian, in your site's data residency region where Forge supports it.

## What Specmoor stores

For each Jira work item whose context is locked:

- **Lock and pins**: the Confluence page sections, parent epic, linked items and acceptance criteria the work was built on, with their version, SHA-256 hash and the section text at that version.
- **Changes**: detected differences between the pinned text and the current text, and how a person resolved each one (outcome, note and optional reference).
- **Receipts**: which sections an AI agent (by the name it gives, such as "Rovo" or "Claude Code") or a person (by Atlassian account ID) retrieved or acknowledged, and at which version.
- **Event log**: a hash-chained record of the events above, with the Atlassian account ID or agent name that caused each one.

Specmoor reads Jira and Confluence content only through Atlassian's APIs, as the app or as the signed-in user, and only content that user can already see.

## What Specmoor sends

When a spec change opens, Specmoor can ask Jira to email the work item's assignee and watchers through Jira's own notification service. Emails never quote the spec text. The app owner can turn this off with the Forge variable `SPECMOOR_EMAIL=off`.

Nothing else leaves Atlassian's platform. Specmoor does not sell, share or analyse your data, and has no analytics or tracking.

## Deleting data

**Reset lock** in the Specmoor panel deletes the lock, receipts, changes and event log for that work item. Uninstalling the app removes its access; Atlassian deletes Forge app data after uninstall under its own Forge data retention policy.

## Contact

Questions or requests: open an issue at https://github.com/SujitSaiY2007/Codegeist-2026/issues
