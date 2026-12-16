# Forge usage and the free allowance

Specmoor must stay free to run. Forge meters usage per app, per month, across every environment (development, staging, production) and every installation. The allowances that matter for Specmoor:

| Resource | Free per month | What Specmoor uses |
|---|---|---|
| SQL requests | 100,000 | Every query below |
| SQL compute duration | 1 hour | Short indexed reads; no scans on hot paths |
| Functions compute | 200,000 GB-seconds | 256 MB functions, under a second each |
| KVS, Object Store, LLM, Containers | various | Not used |

Without a payment method, going over leads to an invoice, then enforcement on every app in the Developer Space. So the app is built to stay well under.

## SQL requests per operation

| Operation | SQL requests |
|---|---|
| Guide check, nothing changed | 1 |
| Guide check after a change (Ship check / work item / sample page) | 4 / 5 / 7 |
| Specmoor panel or sidebar load (locked item) | 6 (7 when the item is Done) |
| Sidebar Done readiness lozenge | 5 locked, 1 not locked |
| Ship check load | 10, plus the guide |
| Confluence byline popup | 6 |
| Jira or Confluence edit on content nobody locked | 1 to 2 |
| get-context-pack / get-context-delta / verify-lock | 7 / 6 / about 9 |
| Hourly sweep, per installation | 1, plus a re-check only for sources that moved |
| Daily migrations, per installation | about 2 |

Events are written in one request per batch (a pack used to write one request per section), and re-locking an item whose links did not change writes nothing.

## The guide's polling

The judge guide is the only thing that polls, and only on the sample. Its own buttons update at once; polling only notices steps done elsewhere (Rovo, MCP, a Confluence edit).

- While the Steward works on a step in Rovo: every 8 seconds, for up to 10 minutes.
- After the page opens or a step moves: every 30 seconds for 2 minutes, then every 2 minutes.
- After 15 quiet minutes, or once the tour is complete: it stops, and checks again when the tab is shown or a button is pressed.
- Never in a hidden tab, never on real work items or pages.

An open, idle tab makes at most 10 checks, at 1 SQL request each, and then none.

## Estimates per hour

| Scenario | SQL requests per hour |
|---|---|
| Idle, per installation (sweep and migrations) | about 1 |
| Michael demoing: one-click demo plus browsing | 300 to 450 |
| One judge session (about 45 minutes, step by step with the Steward) | 450 to 650 |

A month with 4 installations idle, 10 demo hours and 40 judge sessions comes to roughly 3,000 + 4,500 + 26,000 = about 34,000 requests, a third of the allowance. Each extra installation adds about 800 a month.

## Before this was fixed

Up to 15 Dec 2026 the guide polled every 6 seconds in every open sample tab (about 2,400 requests an hour per tab), the sweep ran every 5 minutes and migrations hourly on every installation, and each cold start ran 2 schema checks. That spent most of December's allowance.
