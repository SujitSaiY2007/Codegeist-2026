import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  ProgressTracker,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { cardStyle, Diff, ErrorBox, formatWhen, FreshnessLozenge, Notice, ResultLines, Spotlight, StewardButton, useRovo } from './shared.jsx';
import { Guide } from './guide.jsx';
import { DEMO_STEPS } from '../lib/demo.js';

// Two columns: the page on the left, the guide docked on the right.
const mainColumn = xcss({ flexGrow: '1', minWidth: '0' });
const guideColumn = xcss({ width: '320px', minWidth: '320px' });

const demoStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border.discovery',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.large',
});

const SHORT = { create: 'Sample', agent: 'Agent reads', change: 'Spec changes', explain: 'Explain', resolve: 'Resolve', catchup: 'Catch up', cosmetic: 'Cosmetic', done: 'Done', proof: 'Proof' };
const VISIBLE_LINES = 3;
// Each step stays on screen at least this long, so a viewer can follow it.
const STEP_MIN_MS = 4000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function Release({ release }) {
  const { counts } = release;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Heading size="small">{release.name}</Heading>
            {release.released ? <Lozenge appearance="success">Released</Lozenge> : <Lozenge appearance="inprogress">Unreleased</Lozenge>}
            {release.releaseDate ? <Text size="small" color="color.text.subtlest">{release.releaseDate}</Text> : null}
          </Inline>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance="success">{counts.fresh} current</Lozenge>
            <Lozenge appearance="moved">{counts.drifted} changed</Lozenge>
            <Lozenge appearance="removed">{counts.shippedStale} shipped on old context</Lozenge>
            <Lozenge>{counts.unlocked} not locked</Lozenge>
            {counts.doneWhileBlocked ? <Lozenge appearance="removed">{`${counts.doneWhileBlocked} moved to Done while blocked`}</Lozenge> : null}
          </Inline>
        </Inline>
        {release.confidence !== null ? (
          <Stack space="space.050">
            <Text size="small">Context confidence: {release.confidence}% of locked work is built on current context</Text>
            <ProgressBar value={release.confidence / 100} appearance={release.confidence === 100 ? 'success' : 'default'} />
          </Stack>
        ) : null}
        <DynamicTable
          rowsPerPage={10}
          emptyView={<Text>No work items in this release.</Text>}
          head={{
            cells: [
              { key: 'key', content: 'Work item' },
              { key: 'status', content: 'Status' },
              { key: 'context', content: 'Context' },
              { key: 'changes', content: 'Open changes' },
              { key: 'readers', content: 'Readers' },
              { key: 'assignee', content: 'Assignee' },
            ],
          }}
          rows={release.items.map((item) => ({
            key: item.key,
            cells: [
              {
                key: 'key',
                content: (
                  <Link href={`/browse/${item.key}`} openNewTab>
                    {`${item.key} ${item.summary || ''}`}
                  </Link>
                ),
              },
              { key: 'status', content: <Text size="small">{item.status}</Text> },
              {
                key: 'context',
                content: item.doneWhileBlocked ? (
                  <Inline space="space.050" shouldWrap>
                    <FreshnessLozenge freshness={item.freshness} />
                    <Lozenge appearance="removed">Done while blocked</Lozenge>
                  </Inline>
                ) : (
                  <FreshnessLozenge freshness={item.freshness} />
                ),
              },
              {
                key: 'changes',
                content: <Text size="small">{item.openChanges ? `${item.materialChanges} material, ${item.openChanges - item.materialChanges} cosmetic` : '–'}</Text>,
              },
              { key: 'readers', content: <Text size="small">{item.readers || '–'}</Text> },
              { key: 'assignee', content: item.assignee ? <User accountId={item.assignee} /> : <Text size="small">Unassigned</Text> },
            ],
          }))}
        />
      </Stack>
    </Box>
  );
}

/**
 * Built on an old spec: the reverse lookup from a spec edit to agent work.
 * Every agent whose latest receipt for a section is not the current version,
 * done work first.
 */
function BuiltOnOldSpec({ data }) {
  if (!data) return null;
  const { counts, rows } = data;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Stack space="space.050">
            <Heading size="small">Built on an old spec</Heading>
            <Text size="small" color="color.text.subtle">
              Agent work whose latest receipt has a section hash that is no longer current. Done stays blocked until the agent reads the new version or a person resolves the difference as needing no code change.
            </Text>
          </Stack>
          <Lozenge appearance={rows.length ? 'moved' : 'success'}>
            {rows.length ? `${counts.workItems} work item(s), ${counts.agents} agent(s)` : 'All agent work is current'}
          </Lozenge>
        </Inline>
        {rows.length ? (
          <DynamicTable
            rowsPerPage={10}
            head={{
              cells: [
                { key: 'item', content: 'Work item' },
                { key: 'agent', content: 'Agent' },
                { key: 'section', content: 'Section' },
                { key: 'versions', content: 'Read → now' },
                { key: 'why', content: 'Change' },
                { key: 'when', content: 'Read' },
              ],
            }}
            rows={rows.map((row, index) => ({
              key: `s-${index}`,
              cells: [
                {
                  key: 'item',
                  content: (
                    <Inline space="space.050" alignBlock="center" shouldWrap>
                      <Link href={`/browse/${row.issueKey}`} openNewTab>
                        {row.issueKey}
                      </Link>
                      {row.done ? <Lozenge appearance="removed">Done</Lozenge> : null}
                    </Inline>
                  ),
                },
                { key: 'agent', content: <Text size="small">{row.agent}</Text> },
                { key: 'section', content: <Text size="small">{`${row.source || ''} › ${row.section || ''}`}</Text> },
                { key: 'versions', content: <Text size="small">{`${row.readVersion || '?'} → ${row.currentVersion || '?'}`}</Text> },
                { key: 'why', content: <Text size="small">{row.why || ''}</Text> },
                { key: 'when', content: <Text size="small">{formatWhen(row.readAt)}</Text> },
              ],
            }))}
          />
        ) : null}
      </Stack>
    </Box>
  );
}

function Evaluation({ onRun }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await invoke('runEvaluation', {}));
      if (onRun) onRun();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };
  const describe = (map) => {
    const entries = Object.entries(map);
    return entries.length ? entries.map(([key, severity]) => `${key} ${severity}`).join(', ') : 'nothing flagged';
  };
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Stack space="space.050">
            <Heading size="small">Evaluation set</Heading>
            <Text size="small" color="color.text.subtle">
              Published tests anyone can rerun: twelve scripted spec edits must flag exactly the right work with the right severity, fourteen receipt-matches-lock stories must reach the right Done verdict, twelve reverse lookups must list exactly the stale agent work, and eight assumption checks must say whether the sentence still holds.
            </Text>
          </Stack>
          <Button isDisabled={busy} onClick={run}>
            Run evaluation
          </Button>
        </Inline>
        <ErrorBox error={error} />
        {result ? (
          <Stack space="space.100">
            <Inline space="space.100" shouldWrap>
              <Lozenge appearance={result.passed === result.edits ? 'success' : 'removed'}>{`${result.passed} of ${result.edits} edits as expected`}</Lozenge>
              {result.receipts ? (
                <Lozenge appearance={result.receipts.scenariosPassed === result.receipts.scenarios ? 'success' : 'removed'}>
                  {`${result.receipts.scenariosPassed} of ${result.receipts.scenarios} receipt-matches-lock scenarios`}
                </Lozenge>
              ) : null}
              {result.receipts ? (
                <Lozenge appearance={result.receipts.reversePassed === result.receipts.reverseEdits ? 'success' : 'removed'}>
                  {`${result.receipts.reversePassed} of ${result.receipts.reverseEdits} reverse lookups exact`}
                </Lozenge>
              ) : null}
              {result.assumptions ? (
                <Lozenge appearance={result.assumptions.passed === result.assumptions.cases ? 'success' : 'removed'}>
                  {`${result.assumptions.passed} of ${result.assumptions.cases} assumption checks`}
                </Lozenge>
              ) : null}
            </Inline>
            <DynamicTable
              head={{ cells: [{ key: 'id', content: 'Edit' }, { key: 'kind', content: 'Kind' }, { key: 'what', content: 'Change' }, { key: 'flagged', content: 'Flagged' }, { key: 'pass', content: 'Result' }] }}
              rows={result.results.map((r) => ({
                key: r.id,
                cells: [
                  { key: 'id', content: <Text size="small">{r.id}</Text> },
                  { key: 'kind', content: <Text size="small">{r.kind}</Text> },
                  { key: 'what', content: <Text size="small">{r.description}</Text> },
                  { key: 'flagged', content: <Text size="small">{describe(r.actual)}</Text> },
                  { key: 'pass', content: r.pass ? <Lozenge appearance="success">Pass</Lozenge> : <Lozenge appearance="removed">{`Fail: ${r.mismatches.join(', ')}`}</Lozenge> },
                ],
              }))}
            />
            {result.receipts ? (
              <DynamicTable
                head={{ cells: [{ key: 'id', content: 'Scenario' }, { key: 'what', content: 'Story' }, { key: 'verdict', content: 'Done' }, { key: 'pass', content: 'Result' }] }}
                rows={result.receipts.results.map((r) => ({
                  key: r.id,
                  cells: [
                    { key: 'id', content: <Text size="small">{`${r.id} ${r.kind}`}</Text> },
                    { key: 'what', content: <Text size="small">{r.description}</Text> },
                    { key: 'verdict', content: <Text size="small">{`${r.actual.done ? 'allowed' : 'blocked'} (${r.actual.gate})`}</Text> },
                    { key: 'pass', content: r.pass ? <Lozenge appearance="success">Pass</Lozenge> : <Lozenge appearance="removed">{`Fail: ${r.mismatches.join(', ')}`}</Lozenge> },
                  ],
                }))}
              />
            ) : null}
            {result.assumptions ? (
              <DynamicTable
                head={{ cells: [{ key: 'id', content: 'Check' }, { key: 'what', content: 'Story' }, { key: 'got', content: 'Assumption' }, { key: 'pass', content: 'Result' }] }}
                rows={result.assumptions.results.map((r) => ({
                  key: r.id,
                  cells: [
                    { key: 'id', content: <Text size="small">{`${r.id} (${r.edit})`}</Text> },
                    { key: 'what', content: <Text size="small">{r.description}</Text> },
                    { key: 'got', content: <Text size="small">{r.actual}</Text> },
                    { key: 'pass', content: r.pass ? <Lozenge appearance="success">Pass</Lozenge> : <Lozenge appearance="removed">{`Fail: expected ${r.expected}`}</Lozenge> },
                  ],
                }))}
              />
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}



function DemoStep({ step, index, result, running, failed, onRetry }) {
  const [more, setMore] = useState(false);
  const lines = result?.lines || [];
  const shown = more ? lines : lines.slice(0, VISIBLE_LINES);
  return (
    <Stack space="space.075">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {running ? <Spinner size="small" label={`Running ${step.title}`} /> : null}
        <Text weight="semibold" color={result || running || failed ? 'color.text' : 'color.text.subtlest'}>{`${index + 1}. ${step.title}`}</Text>
        <Text size="small" color="color.text.subtlest">{step.who}</Text>
      </Inline>
      {result ? <ResultLines lines={shown} /> : null}
      {lines.length > VISIBLE_LINES ? (
        <Inline>
          <Button appearance="subtle" spacing="compact" onClick={() => setMore(!more)}>
            {more ? 'Show less' : `Show ${lines.length - VISIBLE_LINES} more`}
          </Button>
        </Inline>
      ) : null}
      {result?.diff && step.id === 'change' ? <Diff ops={result.diff} /> : null}
      {failed ? (
        <Stack space="space.075">
          <Text size="small" color="color.text.danger">{failed.message}</Text>
          <Inline>
            <Button onClick={onRetry}>Try this step again</Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
}

/**
 * One click plays the whole story on a fresh sample, one server step at a
 * time, and shows what each step really returned as it happens.
 */
function Demo({ onFinished, onNotice }) {
  const rovoOn = useRovo();
  const [results, setResults] = useState({});
  const [running, setRunning] = useState(null);
  const [failed, setFailed] = useState(null);
  const [focus, setFocus] = useState(null);
  const started = Object.keys(results).length > 0 || running || failed;
  const finished = DEMO_STEPS.every((step) => results[step.id]);

  const play = async (fromIndex = 0) => {
    setFailed(null);
    if (fromIndex === 0) setResults({});
    for (const step of DEMO_STEPS.slice(fromIndex)) {
      setRunning(step.id);
      try {
        const [result] = await Promise.all([invoke('demoStep', { step: step.id }), pause(STEP_MIN_MS)]);
        if (result.focus) setFocus(result.focus);
        setResults((prev) => ({ ...prev, [step.id]: result }));
      } catch (e) {
        setFailed({ id: step.id, message: e.message || String(e) });
        setRunning(null);
        return;
      }
    }
    setRunning(null);
    onFinished();
  };

  if (!started) {
    return (
      <Box xcss={demoStyle}>
        <Inline spread="space-between" alignBlock="center" space="space.200">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance="new" isBold>Demo</Lozenge>
              <Heading size="small">Watch the whole story in about a minute</Heading>
            </Inline>
            <Text size="small" color="color.text.subtle">
              Plays every step on a fresh sample and shows what each one really returned. Creates a sample page and three work items.
            </Text>
          </Stack>
          <Button appearance="primary" onClick={() => play(0)}>
            Play the demo
          </Button>
        </Inline>
      </Box>
    );
  }

  const runningIndex = DEMO_STEPS.findIndex((step) => step.id === (running || failed?.id));
  const current = runningIndex >= 0 ? { index: runningIndex, step: DEMO_STEPS[runningIndex] } : null;

  const stages = DEMO_STEPS.map((step) => ({
    id: step.id,
    label: SHORT[step.id],
    percentageComplete: results[step.id] ? 100 : 0,
    status: results[step.id] ? 'visited' : running === step.id || failed?.id === step.id ? 'current' : 'unvisited',
  }));

  return (
    <Box xcss={demoStyle}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="new" isBold>Demo</Lozenge>
            <Heading size="small">{finished ? 'The whole story, from real results' : 'Playing the demo on sample data'}</Heading>
          </Inline>
          <Inline space="space.150" alignBlock="center">
            {focus ? (
              <Link href={`/browse/${focus}`} openNewTab>
                {`Open ${focus}`}
              </Link>
            ) : null}
            {finished && focus && rovoOn ? (
              <StewardButton prompt={`What changed in the context of ${focus}, who built on the old version, and what should we redo?`} onFallback={onNotice}>
                Ask the Steward
              </StewardButton>
            ) : null}
            {finished || failed ? (
              <Button appearance="subtle" onClick={() => play(0)}>
                Play again
              </Button>
            ) : null}
          </Inline>
        </Inline>
        <ProgressTracker label="Demo progress" items={stages} spacing="compact" />
        {current ? <Spotlight label={`Now · ${current.index + 1} of ${DEMO_STEPS.length}`} title={`${current.step.who}: ${current.step.title}`} text={current.step.now} busy={Boolean(running)} /> : null}
        {finished ? <Spotlight done label="Finished" title="Every step ran on real data" text={`Open ${focus || 'the work item'} to see the same story in the Specmoor panel, the sidebar and the event log.`} /> : null}
        <Stack space="space.200">
          {DEMO_STEPS.map((step, index) => (
            <DemoStep
              key={step.id}
              step={step}
              index={index}
              result={results[step.id]}
              running={running === step.id}
              failed={failed?.id === step.id ? failed : null}
              onRetry={() => play(index)}
            />
          ))}
        </Stack>
      </Stack>
    </Box>
  );
}

function EnforceDone() {
  const [open, setOpen] = useState(false);
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Have Jira enforce Done (optional)</Heading>
          <Button appearance="subtle" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show steps'}
          </Button>
        </Inline>
        {open ? (
          <Stack space="space.050">
            <Text>The panel and the sidebar already show Done readiness on every work item. To make Jira refuse the move to Done as well, a Jira admin adds the validator once per workflow (company-managed projects):</Text>
            <Text>1. Project settings, then Workflows, then edit the workflow.</Text>
            <Text>2. Select the transition into Done, then Rules (or Validators), then Add.</Text>
            <Text>3. Choose Specmoor - context reviewed, then publish the workflow.</Text>
            <Text>Jira does not let apps add validators to a workflow themselves, so this one step stays manual.</Text>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}


function App() {
  const [data, setData] = useState(null);
  const [stale, setStale] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [guideOn, setGuideOn] = useState(false);
  const [guideHidden, setGuideHidden] = useState(false);

  const load = async () => {
    setError(null);
    try {
      const [ship, old] = await Promise.all([invoke('getShipCheck', {}), invoke('getStaleAgentWork', {})]);
      setData(ship);
      setStale(old);
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  const refresh = async () => {
    setBusy(true);
    setNotice(null);
    await load();
    setBusy(false);
    setNotice('Refreshed.');
  };

  useEffect(() => {
    load();
  }, []);

  const alerts = data?.emailAlerts;

  return (
    <Inline space="space.300" alignBlock="start">
      <Box xcss={mainColumn}>
        <Stack space="space.300">
          <Inline spread="space-between" alignBlock="start" space="space.200">
            <Stack space="space.075">
              <Text color="color.text.subtle">
                Every release, and whether its work was built on context that is still current. Work turns amber when a spec section, parent or linked item it was built on changes, and red when that happened after it was done.
              </Text>
              {alerts ? (
                <Inline space="space.075" alignBlock="center">
                  <Text size="small" color="color.text.subtlest">Email alerts</Text>
                  <Lozenge appearance={alerts.state === 'on' ? 'success' : alerts.state === 'off' ? 'default' : 'moved'}>{alerts.label}</Lozenge>
                  {alerts.state === 'on' ? null : <Text size="small" color="color.text.subtlest">{alerts.text}</Text>}
                </Inline>
              ) : null}
            </Stack>
            <Inline space="space.100" alignBlock="center">
              {guideOn && guideHidden ? (
                <Button appearance="subtle" onClick={() => setGuideHidden(false)}>
                  Show guide
                </Button>
              ) : null}
              <Button appearance="subtle" isDisabled={busy} onClick={refresh}>
                Refresh
              </Button>
            </Inline>
          </Inline>

          {guideOn ? <Demo onNotice={setNotice} onFinished={load} /> : null}

          <Notice text={notice} />
          <ErrorBox error={error} />
          {!data && !error ? <Spinner label="Loading releases" /> : null}

          <BuiltOnOldSpec data={stale} />

          {data?.releases?.map((release) => (
            <Release key={release.id} release={release} />
          ))}

          <Evaluation />

          <EnforceDone />
        </Stack>
      </Box>
      {guideHidden ? null : (
        <Box xcss={guideOn ? guideColumn : undefined}>
          <Guide onAdvance={load} onHide={() => setGuideHidden(true)} onData={(g) => setGuideOn(Boolean(g?.enabled))} />
        </Box>
      )}
    </Inline>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
