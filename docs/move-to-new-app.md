# Moving Specmoor to a fresh app ID

Why: Forge meters its free allowance **per app, per month** (100,000 SQL requests, 1 hour SQL compute), and enforces an unpaid overage on **every app in the developer space**. A fresh app ID in a **new developer space** starts at zero and is isolated from the old app's December usage. See [usage.md](usage.md).

**Done 16 Dec 2026.** The new app (id `5cfa5ab9-e8a2-44f3-8c44-5840338619ee`) lives in the developer space **Specmoor-Space**. Its **production** environment is installed on the demo site; development is deployed but not installed, so it uses no SQL. The old app is uninstalled everywhere and kept, not deleted. The steps below are kept for reference.

Run in Windows cmd from the repo folder, one command at a time. Nothing here changes code: `forge register` only rewrites `app.id` in `manifest.yml`.

## 1. Get the latest code

```
git checkout main
```

```
git pull
```

```
npm install
```

## 2. Write down what the old app has

```
forge install list
```

```
forge variables list -e development
```

```
forge variables list -e production
```

Keep the output: every site and product, and any variables (`SPECMOOR_EMAIL`, `SPECMOOR_GUIDE`).

## 3. Uninstall the old app everywhere (first, so its usage stops)

Run this once per row of `forge install list`, picking that installation when asked, until the list is empty:

```
forge uninstall
```

```
forge install list
```

For a site installed through the sharing link (the judge test site), also check Jira settings, Apps, Manage apps; uninstall Specmoor there if it is still listed.

Do not delete the old app in the console. Uninstalled, it uses nothing, and deleting cannot be undone.

## 4. Register the new app in a new developer space

```
git checkout -b new-app-id
```

```
forge register Specmoor
```

When asked for a developer space, choose **create a new developer space** (for example "Specmoor Codegeist"). Then confirm the new ID landed:

```
findstr /C:"ari:cloud:ecosystem::app/" manifest.yml
```

## 5. Restore variables (only the ones step 2 showed)

```
forge variables set -e development SPECMOOR_EMAIL on
```

## 6. Lint and deploy

```
forge lint
```

```
forge deploy -e development
```

```
forge deploy -e production
```

## 7. Install on the demo site (production)

The demo site runs the same production build the judges get, and leaving development uninstalled keeps it from using SQL.

```
forge install -e production -s one-atlas-xypz.atlassian.net -p Jira
```

```
forge install -e production -s one-atlas-xypz.atlassian.net -p Confluence
```

## 8. Developer console (new app)

1. developer.atlassian.com/console/myapps, open the new Specmoor.
2. **Settings**: display name Specmoor (it is the email sender name), avatar `docs/brand/specmoor-mark.png`.
3. **Distribution, Sharing** for production: Anyone with the link, support URL = the repo's GitHub issues page, privacy = `PRIVACY.md`. Copy the **new installation link**.

## 9. Site setup on the demo site

1. Re-attach the validator **Specmoor - context reviewed** to Any to Done in the PAY workflow.
2. Admin, Connected apps, Specmoor: turn on **Expose tools to MCP-compatible apps**. Reconnect your MCP client.
3. Ship check, **Create sample**, **Play the demo**: expect 9 of 9.

## 10. Judge test (the real judge path)

On `specmoor-judge-test.atlassian.net`, signed in as a site admin: open the new installation link, install on Jira and Confluence, **Create sample**, **Play the demo** to 9 of 9, one MCP pack and verify-lock, then Event log shows "Chain verified".

## 11. Commit the new app ID

```
git add manifest.yml
```

```
git commit -m "Move Specmoor to a new app ID"
```

```
git push -u origin new-app-id
```

Open a pull request for `new-app-id` and merge it.

## 12. Devpost (before 22 Dec 2026, 12:00 pm PT)

Paste the new installation link into the submission's installation link field. Keep it out of this public repo: anyone with the link can install the app, and every installation costs SQL requests (see usage.md). The video shows no install URL, so it needs no change.

## 13. Watch usage

Check console, Specmoor, Usage once a day to 31 Dec, and again on 2 Jan. Never add a payment method.
