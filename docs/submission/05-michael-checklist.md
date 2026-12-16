# What only Michael can do (Windows cmd, one command per block)

Dates: bonus + category choice due **18 Dec**; app.rovo recheck **19 Dec**; target submit **21 Dec**; deadline 22 Dec 12:00 pm PT = 23 Dec 1:30 am IST.

## 1. Merge this PR, then deploy production
Production does not yet have PRs 14 to 18 (judge tour, assumption check, Play the demo, Guide). Do this after merging.

```
cd Codegeist-2026
```
```
git checkout main
```
```
git pull
```
```
npm install
```
```
npm test
```
```
forge lint
```
```
forge eligibility
```
```
forge deploy -e production
```
Then upgrade the judge test site installs (repeat per product):
```
forge install --upgrade -e production -s specmoor-judge-test.atlassian.net -p Jira
```
```
forge install --upgrade -e production -s specmoor-judge-test.atlassian.net -p Confluence
```
The demo site now runs production too (since the move to the new app on 16 Dec), so upgrade it as well:
```
forge install --upgrade -e production -s one-atlas-xypz.atlassian.net -p Jira
```
```
forge install --upgrade -e production -s one-atlas-xypz.atlassian.net -p Confluence
```
Also run the same `--upgrade` for any other site you installed production on. A production deploy reaches judges' installs at once, so do not deploy production during judging (5 Jan to 3 Feb) unless something is broken. If Forge asks about new scopes or modules, accept.

## 2. Production installation link (Distribution > Sharing)
The move to the new app is done (16 Dec, see [../move-to-new-app.md](../move-to-new-app.md)). Sharing is on and the new installation link exists; it is kept out of this public repo. Use only the new link: the old app's link no longer installs anything useful.

1. developer.atlassian.com/console/myapps, open Specmoor, **Distribution**, **Sharing**.
2. Set to **Anyone with the link**, copy the installation link. Do not submit to Marketplace (a Marketplace-submitted app cannot be shared by link).
3. Test it on a different free site, signed out of the developer account: install Jira, install Confluence, **Create sample**, **Play the demo** until 9 of 9. Check the Jira 404 note, and email alerts if mail is on.
4. Console, **Settings**: upload `docs/brand/specmoor-mark.png` as the app avatar and confirm the display name is Specmoor (the email sender still showed "ContextLock").

## 3. Quick live sanity on the demo site
Open `one-atlas-xypz.atlassian.net`, run **Play the demo** (not yet seen live after PR 18: spotlight, 4 s per step, Move to Done fix, Get-verb assumptions) and a manual guide run. Tell me anything odd and I will fix it before you record.

## 4. Record the video
Follow `04-video-script.md`. Windows: Xbox Game Bar (press Win+G, record) or OBS Studio (free). Save as MP4, check it is under 5:00 and the 30 to 14 moment is before 1:30.

## 5. Upload to YouTube
1. studio.youtube.com, Create, Upload videos.
2. Title and description from the script file, visibility **Public**, "No, it's not made for kids".
3. Copy the video URL for Devpost.

## 6. Choose category and bonus (by 18 Dec)
Category: **Software Teams**. Bonus: **Atlassian MCP** by default. Switch to **Best Agents** if the 19 Dec recheck still shows no `app.rovo` support in the CLI and you would rather not depend on Preview MCP being counted; the Steward (`rovo:agent` plus nine actions) is the stronger entry there. Only one bonus per submission.

## 7. 19 Dec app.rovo recheck
```
npm view @forge/manifest dist-tags
```
```
npm install -g @forge/cli@latest
```
```
forge --version
```
If it accepts `app.rovo`, tell me and I will uncomment the block in `manifest.yml` for a PR, then you redeploy production once, before 5 Jan, with no redeploys during judging.

## 8. Devpost (devpost.com, codegeist2026)
Paste: description from `01`, technical explanation from `02`, testing steps from `03`, the installation link, the YouTube URL. Gallery: `specmoor-logo.png` first, thumbnail `devpost-thumbnail-3x2.png`, plus 3 to 4 screenshots you capture (Done readiness Blocked, the broke sentence word diff, Built on an old spec, proof screen). Choose the category and bonus, then click **Submit** yourself.
