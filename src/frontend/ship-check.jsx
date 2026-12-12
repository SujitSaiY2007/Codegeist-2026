import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { cardStyle, Diff, ErrorBox, formatWhen, FreshnessLozenge, StewardButton, useRovo } from './shared.jsx';
import { DEMO_STEPS } from '../lib/demo.js';

// A compact "notch": one line with the current step, expanding to every step on request.
const notchStyle = xcss({
  paddingBlock: 'space.100',
  paddingInline: 'space.200',
  backgroundColor: 'color.background.discovery',
  borderRadius: 'border.radius.300',
});

const notchStepStyle = xcss({
  padding: 'space.100',
  backgroundColor: 'elevation.surface',
  borderRadius: 'border.radius.200',
});

const noticeStyle = xcss({
  paddingBlock: 'space.075',
  paddingInline: 'space.150',
  backgroundColor: 'color.background.success',
  borderRadius: 'border.radius.200',
});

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
                { key: 'agent', content: <Text size="small">🤖 {row.agent}</Text> },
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
              Ten work items pinned to different sections of the sample spec, and twelve scripted edits: numbers, negations, may to must, a table row, a deletion, a rename, three cosmetic edits and an unpinned one. Each must flag exactly the right work with the right severity. Then fourteen receipt-matches-lock stories must reach the right Done verdict, every edit must list exactly the agent work it made stale, and eight assumption checks must say whether the sentence the code relied on still holds.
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


const TONE = { good: 'success', bad: 'removed', warn: 'moved', info: 'new' };

const demoStyle = xcss({
  padding: 'space.200',
  borderColor: 'color.border.discovery',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius.300',
});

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
        const result = await invoke('demoStep', { step: step.id });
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
        <Inline spread="space-between" alignBlock="center" shouldWrap space="space.200">
          <Stack space="space.050">
            <Heading size="small">See Specmoor work in about a minute</Heading>
            <Text>
              One click plays the whole story on a fresh sample: a coding agent reads the spec, the spec changes, Specmoor flags exactly the work built on it, the agent catches up, and Done opens again. Every line comes from the real result.
            </Text>
            <Text size="small" color="color.text.subtlest">Creates a new sample page in Confluence and three work items in this project.</Text>
          </Stack>
          <Button appearance="primary" onClick={() => play(0)}>
            Play the demo
          </Button>
        </Inline>
      </Box>
    );
  }

  const doneCount = DEMO_STEPS.filter((step) => results[step.id]).length;
  return (
    <Box xcss={demoStyle}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Heading size="small">{finished ? 'The whole story, from real results' : 'Playing the demo'}</Heading>
            <Lozenge appearance={finished ? 'success' : 'inprogress'}>{`${doneCount} of ${DEMO_STEPS.length}`}</Lozenge>
          </Inline>
          <Inline space="space.150" alignBlock="center">
            {focus ? (
              <Link href={`/browse/${focus}`} openNewTab>
                {`Open ${focus}`}
              </Link>
            ) : null}
            {finished || failed ? (
              <Button appearance="subtle" onClick={() => play(0)}>
                Play again
              </Button>
            ) : null}
          </Inline>
        </Inline>
        {DEMO_STEPS.map((step, index) => {
          const result = results[step.id];
          const isRunning = running === step.id;
          const isFailed = failed?.id === step.id;
          if (!result && !isRunning && !isFailed) {
            return (
              <Text key={step.id} color="color.text.subtlest">{`○ ${index + 1}. ${step.who}: ${step.title}`}</Text>
            );
          }
          return (
            <Box key={step.id} xcss={result ? undefined : notchStepStyle}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  {isRunning ? <Spinner size="small" label={`Running ${step.title}`} /> : null}
                  <Text weight="bold">{`${result ? '✓ ' : ''}${index + 1}. ${step.title}`}</Text>
                  <Lozenge>{step.who}</Lozenge>
                </Inline>
                {result
                  ? result.lines.map((line, i) => (
                      <Inline key={`${step.id}-${i}`} space="space.100" alignBlock="start">
                        {line.badge ? <Lozenge appearance={TONE[line.tone] || 'default'}>{line.badge}</Lozenge> : null}
                        <Text size="small">{line.text}</Text>
                      </Inline>
                    ))
                  : null}
                {result?.diff ? <Diff ops={result.diff} /> : null}
                {result?.note ? <Text size="small" color="color.text.subtlest">{result.note}</Text> : null}
                {isFailed ? (
                  <Stack space="space.050">
                    <Text color="color.text.danger">{failed.message}</Text>
                    <ButtonGroup>
                      <Button onClick={() => play(index)}>Try this step again</Button>
                    </ButtonGroup>
                  </Stack>
                ) : null}
              </Stack>
            </Box>
          );
        })}
        {finished && focus ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small">{`Next: open ${focus} to see the Specmoor panel, sidebar lozenge, event log and lockfile, or ask the Steward to explain it.`}</Text>
            {rovoOn ? (
              <StewardButton prompt={`What changed in the context of ${focus}, who built on the old version, and what should we redo?`} onFallback={onNotice}>
                Ask the Steward about it
              </StewardButton>
            ) : null}
          </Inline>
        ) : null}
      </Stack>
    </Box>
  );
}

/**
 * The judge tour: every Specmoor feature in order, ticked off from what the
 * sample's event log already records, so the next thing to try is always
 * at the top of Ship check.
 */
function Tour({ tour, busy, onAct, onNotice, evaluated }) {
  const rovoOn = useRovo();
  const [open, setOpen] = useState(false);
  if (!tour) return null;
  const { state, focus } = tour;
  const item = focus ? (
    <Link href={`/browse/${focus}`} openNewTab>
      {focus}
    </Link>
  ) : (
    <Text>the Refunds work item</Text>
  );
  const agentHow =
    rovoOn === false
      ? 'Rovo is not on this site, so select Run the sample agent there (or connect a coding agent over MCP).'
      : 'Select Ask the Steward to read it as the coding agent: Rovo opens with the Specmoor Steward, which pulls the context pack as agent Rovo.';
  const steps = [
    { key: 'sample', title: 'Create the sample', text: 'Create a checkout spec page in your first Confluence space and three work items in this project that depend on different sections of it. Two start right away, so their context is locked.', done: state.sample, action: { label: 'Create sample', name: 'createSample' } },
    { key: 'agentRead', title: 'A coding agent reads the spec', text: `Open the item, look at the Specmoor panel (Done readiness: Blocked, no agent receipt), then: ${agentHow} It also records the sentence the work relies on. Done readiness turns Ready.`, done: state.agentRead, link: true },
    { key: 'specChanged', title: 'The spec changes', text: 'Select Change the sample spec (refund window 30 to 14 days). Only the work built on Refunds turns amber, the agent’s receipt goes stale, What the code relies on shows the sentence that broke (30 to 14), Built on an old spec lists it, and Jira emails the assignee and watchers.', done: state.specChanged, action: { label: 'Change the sample spec', name: 'simulateChange' } },
    { key: 'explained', title: 'Ask the Steward why it matters', text: 'In the panel, select Ask the Steward what changed: it names the section, both versions, the exact words, who built on the old version and what to redo. It can post that as a comment when you ask.', done: state.explained ?? null, link: true },
    { key: 'resolved', title: 'Resolve the change', text: 'Select Resolve, choose Code updated and add a note. The lock rebases, but Done stays blocked: the agent still has the old version.', done: state.resolved, link: true },
    { key: 'caughtUp', title: 'The agent catches up', text: 'Ask the Steward for the delta (only what changed, with a word diff), then to verify the lock. verify-lock says current and Done readiness reads Ready.', done: state.caughtUp, link: true },
    { key: 'cosmetic', title: 'The contrast: a cosmetic edit', text: 'Select Make a cosmetic edit (refund to Refund). It shows as cosmetic, Done readiness does not move, and no email goes out.', done: state.cosmetic, action: { label: 'Make a cosmetic edit', name: 'simulateCosmetic' } },
    { key: 'done', title: 'Move it to Done', text: 'Move the item to Done. Without the optional validator (steps at the bottom), a move past a Blocked gate is still recorded and flagged red here and in the sidebar.', done: state.done, link: true },
    { key: 'proof', title: 'Check the proof', text: 'In the panel, open Event log (the hash chain is verified) and specmoor.lock.json. Below, select Run evaluation: 12 of 12 edits, 14 of 14 scenarios, 12 of 12 reverse lookups, 8 of 8 assumption checks.', done: evaluated || null },
  ];
  // The Steward can only explain a change while it is open, so once it is
  // resolved that step is passed over instead of holding the tour back.
  const next = steps.find((step) => step.done === false && !(step.key === 'explained' && state.resolved));
  const nextIndex = steps.indexOf(next);
  // An untracked step right before the next tracked one is part of "do this now".
  const doNow = nextIndex > 0 && steps[nextIndex - 1].done === null ? steps[nextIndex - 1] : null;
  const current = doNow || next;
  const doneCount = steps.filter((step) => step.done).length;
  const mark = (step) => (step.done ? '✓' : step.done === null ? '•' : '○');
  const affected =
    state.specChanged && rovoOn && tour.pageId ? (
      <StewardButton prompt={`Which work is built on Confluence page ${tour.pageId}, and which agent work is on an old version of it?`} onFallback={onNotice}>
        Ask the Steward which work is affected
      </StewardButton>
    ) : null;
  const actionFor = (step) =>
    step && step.action ? (
      <Button appearance="primary" isDisabled={busy} onClick={() => onAct(step.action.name)}>
        {step.action.label}
      </Button>
    ) : null;

  return (
    <Box xcss={notchStyle}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={current ? 'new' : 'success'}>{`Step by step ${doneCount} of ${steps.length}`}</Lozenge>
            {current ? (
              <Text weight="bold">{`Next: ${steps.indexOf(current) + 1}. ${current.title}`}</Text>
            ) : (
              <Text weight="bold">{doneCount === steps.length ? 'Tour complete. Every feature has been shown.' : 'Tour finished. Open All steps to see any step you skipped.'}</Text>
            )}
            {current && current.link && focus ? item : null}
          </Inline>
          <ButtonGroup>
            {actionFor(current)}
            {current && current.key === 'explained' ? affected : null}
            <Button appearance="subtle" onClick={() => setOpen(!open)}>
              {open ? 'Hide steps' : 'All steps'}
            </Button>
          </ButtonGroup>
        </Inline>
        {current && !open ? <Text size="small">{current.text}</Text> : null}
        {current && doNow && !open ? <Text size="small" color="color.text.subtle">{`Then: ${nextIndex + 1}. ${next.title}`}</Text> : null}
        {open ? (
          <Stack space="space.075">
            {steps.map((step, index) => {
              const isCurrent = step === doNow || step === next;
              return (
                <Box key={step.key} xcss={isCurrent ? notchStepStyle : undefined}>
                  <Stack space="space.050">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text weight={isCurrent ? 'bold' : 'regular'} color={step.done ? 'color.text.subtle' : 'color.text'}>{`${mark(step)} ${index + 1}. ${step.title}`}</Text>
                      {isCurrent && step.link && focus ? item : null}
                    </Inline>
                    {isCurrent ? <Text size="small">{step.text}</Text> : null}
                    {isCurrent && step !== current ? <ButtonGroup>{actionFor(step)}</ButtonGroup> : null}
                    {step.key === 'specChanged' && affected ? <ButtonGroup>{affected}</ButtonGroup> : null}
                  </Stack>
                </Box>
              );
            })}
            <Text size="small" color="color.text.subtlest">
              A {'•'} step has no tick: do it when you reach it. Ticks come from the sample&apos;s own event log. A real coding agent (Claude Code, Cursor) can do steps 2 and 6 over MCP with get-context-pack, get-context-delta and verify-lock, and the spec page byline in Confluence lists the work built on it.
            </Text>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}

function EnforceDone() {
  const [open, setOpen] = useState(false);
  return (
    <Stack space="space.100">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">Have Jira enforce Done (optional)</Heading>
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
  );
}

const DESCRIBE = {
  createSample: (r) => `Created ${r.issues.join(', ')} and the page "${r.pageTitle}".`,
  simulateChange: (r) => r.message || `Spec edited: ${r.changes} pinned section(s) flagged.`,
  simulateCosmetic: (r) => r.message,
};

function App() {
  const [data, setData] = useState(null);
  const [stale, setStale] = useState(null);
  const [tour, setTour] = useState(null);
  const [evaluated, setEvaluated] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = async () => {
    setError(null);
    try {
      const [ship, old, steps] = await Promise.all([
        invoke('getShipCheck', {}),
        invoke('getStaleAgentWork', {}),
        invoke('getTour', {}).catch(() => null),
      ]);
      setData(ship);
      setStale(old);
      setTour(steps);
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  const act = async (name, describe) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await invoke(name, {});
      setNotice(describe ? describe(result) : result?.message || 'Done.');
      await load();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="start" space="space.200">
        <Stack space="space.050">
          <Heading size="medium">Ship check</Heading>
          <Text color="color.text.subtle">
            Every release, and whether its work was built on context that is still current. Work turns amber when a spec section, parent or linked item it was built on changes, and red when that happened after it was done.
          </Text>
        </Stack>
        <Button appearance="subtle" isDisabled={busy} onClick={() => act('getShipCheck', () => 'Refreshed.')}>
          Refresh
        </Button>
      </Inline>

      <Demo onNotice={setNotice} onFinished={load} />

      <Tour tour={tour} busy={busy} evaluated={evaluated} onNotice={setNotice} onAct={(name) => act(name, DESCRIBE[name])} />

      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">Sample:</Text>
          <Button spacing="compact" isDisabled={busy} onClick={() => act('createSample', DESCRIBE.createSample)}>
            Create
          </Button>
          <Button spacing="compact" isDisabled={busy} onClick={() => act('simulateChange', DESCRIBE.simulateChange)}>
            Change the spec
          </Button>
          <Button spacing="compact" isDisabled={busy} onClick={() => act('simulateCosmetic', DESCRIBE.simulateCosmetic)}>
            Cosmetic edit
          </Button>
        </Inline>
        {data?.emailAlerts ? (
          <Inline space="space.075" alignBlock="center">
            <Text size="small" color="color.text.subtle">Email alerts</Text>
            <Lozenge appearance={data.emailAlerts.state === 'on' ? 'success' : data.emailAlerts.state === 'off' ? 'default' : 'moved'}>{data.emailAlerts.label}</Lozenge>
          </Inline>
        ) : null}
      </Inline>
      {data?.emailAlerts && data.emailAlerts.state !== 'on' ? <Text size="small" color="color.text.subtle">{data.emailAlerts.text}</Text> : null}

      {!data && !error ? <Spinner label="Loading releases" /> : null}
      {notice ? (
        <Box xcss={noticeStyle}>
          <Text>{notice}</Text>
        </Box>
      ) : null}
      <ErrorBox error={error} />

      <BuiltOnOldSpec data={stale} />

      {data?.releases?.map((release) => (
        <Release key={release.id} release={release} />
      ))}

      <Evaluation onRun={() => setEvaluated(true)} />

      <EnforceDone />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
