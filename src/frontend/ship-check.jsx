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
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { cardStyle, ErrorBox, formatWhen, FreshnessLozenge } from './shared.jsx';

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
              { key: 'context', content: <FreshnessLozenge freshness={item.freshness} /> },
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

function Evaluation() {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await invoke('runEvaluation', {}));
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
              Ten work items pinned to different sections of the sample spec, and twelve scripted edits: numbers, negations, may to must, a table row, a deletion, a rename, three cosmetic edits and an unpinned one. Each must flag exactly the right work with the right severity. Then fourteen receipt-matches-lock stories must reach the right Done verdict, and every edit must list exactly the agent work it made stale.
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

function App() {
  const [data, setData] = useState(null);
  const [stale, setStale] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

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

  const act = async (name, describe) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await invoke(name, {});
      setNotice(describe(result));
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

  const hasLocks = data?.releases?.some((release) => release.counts.total > release.counts.unlocked);

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="medium">Ship check</Heading>
        <Text color="color.text.subtle">
          Every release, and whether its work was built on context that is still current. Work turns amber when a spec section, parent or linked item it was built on changes, and red when that happened after it was done.
        </Text>
      </Stack>

      {!data && !error ? <Spinner label="Loading releases" /> : null}

      {data && !hasLocks ? (
        <SectionMessage title="See Specmoor in two minutes" appearance="discovery">
          <Text>
            Create a sample: a checkout spec page in Confluence and three work items in this project that depend on different sections of it. Two start right away, so their context is locked. Then change the spec (refund window 30 to 14 days) and watch the right items, and only those, turn amber.
          </Text>
        </SectionMessage>
      ) : null}

      <ButtonGroup>
        <Button appearance={hasLocks ? 'default' : 'primary'} isDisabled={busy} onClick={() => act('createSample', (r) => `Created ${r.issues.join(', ')} and the page "${r.pageTitle}".`)}>
          Create sample
        </Button>
        <Button isDisabled={busy} onClick={() => act('simulateChange', (r) => r.message || `Spec edited: ${r.changes} pinned section(s) flagged.`)}>
          Change the sample spec
        </Button>
        <Button appearance="subtle" isDisabled={busy} onClick={() => act('getShipCheck', () => 'Refreshed.')}>
          Refresh
        </Button>
      </ButtonGroup>

      {data?.emailAlerts ? (
        <Inline space="space.100" alignBlock="center">
          <Text>Email alerts</Text>
          <Lozenge appearance={data.emailAlerts.state === 'on' ? 'success' : data.emailAlerts.state === 'off' ? 'default' : 'moved'}>{data.emailAlerts.label}</Lozenge>
          <Text color="color.text.subtle">{data.emailAlerts.text}</Text>
        </Inline>
      ) : null}

      {notice ? <Text color="color.text.success">{notice}</Text> : null}
      <ErrorBox error={error} />

      <BuiltOnOldSpec data={stale} />

      {data?.releases?.map((release) => (
        <Release key={release.id} release={release} />
      ))}

      <Evaluation />

      <EnforceDone />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
