# Testing steps for judges (Devpost field)

Use the production installation link. Needs a Jira site (any plan); Confluence on the same site is needed for the sample page. Rovo is optional.

**Fastest (about a minute)**
1. Install Specmoor on Jira and on Confluence from the installation link.
2. In any company-managed Jira project, open **Apps, Specmoor Ship check**. If it shows a Jira 404 right after install, wait a minute and reload.
3. Select **Create sample**. It makes a "Checkout spec" Confluence page and three work items.
4. Select **Play the demo**. It runs the whole story on a fresh sample and shows what each step really returned: an agent reads the spec and records what its code relies on, the refund window changes from 30 to 14 days, Specmoor flags exactly the work built on it with the word diff, a developer resolves it, the agent catches up and `verify-lock` says current, a cosmetic edit changes nothing, Done is refused or flagged, then the event log chain and evaluation numbers close it.

**Guided (about ten minutes).** The **Guide** card on the right of Ship check shows one step at a time and follows you to the work item and the Confluence byline: create sample, agent reads, spec changes, see what changed, resolve (Done stays Blocked), agent catches up (Ready), cosmetic edit, Done, **Check the proof** (hash chain plus evaluation 12/12, 14/14, 12/12, 8/8).

**No Rovo on your site?** The guide offers **Run the sample agent**, which calls the same code as the MCP tools (receipts labelled "Sample agent"). With Rovo, the **Specmoor Steward** buttons do it instead.

**Optional: a real coding agent over MCP.** A site admin enables Administration, Apps, Sites, (site), Connected apps, Specmoor, Expose tools. Endpoint `https://mcp.atlassian.com/forge/<app id>`. Call `get-context-pack`, change the spec, then `get-context-delta` and `verify-lock`.

**Optional: Jira enforces Done.** Ship check, **Have Jira enforce Done** lists three steps to add the **Specmoor - context reviewed** validator. Without it, a move to Done past a Blocked gate is recorded and flagged red.

Email alerts need outgoing mail on in the site's Jira settings; Ship check says "Email alerts: Off on this site" otherwise. Full guide: README on GitHub.
