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
import { cardStyle, ErrorBox, FreshnessLozenge } from './shared.jsx';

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
                content: <Text size="small">{item.openChanges ? `${item.materialChanges} material, ${item.openChanges - item.materialChanges} minor` : '–'}</Text>,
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

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = async () => {
    setError(null);
    try {
      setData(await invoke('getShipCheck', {}));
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
        <SectionMessage title="See ContextLock in two minutes" appearance="discovery">
          <Text>
            Create a sample: a checkout spec page in Confluence and three work items in this project that depend on different sections of it. Two start right away, so their context is locked. Then change the spec and watch the right items, and only those, turn amber.
          </Text>
        </SectionMessage>
      ) : null}

      <ButtonGroup>
        <Button appearance={hasLocks ? 'default' : 'primary'} isDisabled={busy} onClick={() => act('createSample', (r) => `Created ${r.issues.join(', ')} and the page "${r.pageTitle}".`)}>
          Create sample
        </Button>
        <Button isDisabled={busy} onClick={() => act('simulateChange', (r) => `Spec edited: the refund window changed. ${r.changes} pinned section(s) flagged.`)}>
          Change the sample spec
        </Button>
        <Button appearance="subtle" isDisabled={busy} onClick={() => act('getShipCheck', () => 'Refreshed.')}>
          Refresh
        </Button>
      </ButtonGroup>

      {notice ? <Text color="color.text.success">{notice}</Text> : null}
      <ErrorBox error={error} />

      {data?.releases?.map((release) => (
        <Release key={release.id} release={release} />
      ))}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
