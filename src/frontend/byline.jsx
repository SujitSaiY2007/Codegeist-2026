import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Heading, Inline, Link, Lozenge, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { ErrorBox, quietCardStyle, StewardButton, useRovo } from './shared.jsx';
import { Guide } from './guide.jsx';

/** Confluence byline: which work is built on this page, and on which version. */
function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [hint, setHint] = useState(null);
  const rovoOn = useRovo();

  useEffect(() => {
    invoke('getByline', {})
      .then(setData)
      .catch((e) => setError(e.message || String(e)));
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner label="Loading" />;

  const items = data.items || [];
  const inFlight = items.filter((item) => item.state !== 'done');
  const stale = items.filter((item) => item.openChanges > 0);

  return (
    <Stack space="space.200">
      <Guide />
      <Heading size="xsmall">
        {items.length ? `Built on by ${items.length} work item${items.length > 1 ? 's' : ''}` : 'No work is pinned to this page yet'}
      </Heading>
      {items.length ? (
        <Text size="small" color="color.text.subtle">
          {inFlight.length} in progress · {stale.length} with unresolved changes · page now {data.source?.version || ''}
        </Text>
      ) : (
        <Text size="small" color="color.text.subtle">
          Link this page from a Jira work item. When the work starts, Specmoor pins this page's sections, and edits here will flag that work.
        </Text>
      )}
      {items.map((item) => (
        <Box key={item.issueKey} xcss={quietCardStyle}>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Link href={`/browse/${item.issueKey}`} openNewTab>
              {item.issueKey}
            </Link>
            <Text size="small">{item.summary}</Text>
            <Lozenge appearance={item.openChanges ? 'moved' : 'success'}>
              {item.openChanges ? `${item.openChanges} to resolve` : `on ${item.pinnedVersion || 'current'}`}
            </Lozenge>
            {item.state === 'done' ? <Lozenge>Done</Lozenge> : null}
          </Inline>
        </Box>
      ))}
      {data.staleAgentWork?.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Agent work built on an older version of this page</Heading>
          {data.staleAgentWork.slice(0, 10).map((row, index) => (
            <Inline key={`a-${index}`} space="space.075" alignBlock="center" shouldWrap>
              <Link href={`/browse/${row.issueKey}`} openNewTab>
                {row.issueKey}
              </Link>
              <Text size="small">{`Agent ${row.agent} read ${row.section || 'a section'} at ${row.readVersion || '?'}, now ${row.currentVersion || '?'}`}</Text>
              {row.done ? <Lozenge appearance="removed">Done</Lozenge> : null}
            </Inline>
          ))}
        </Stack>
      ) : null}
      {items.length && rovoOn ? (
        <StewardButton prompt="Which work is built on this page, and which agent work is on an old version of it?" onFallback={setHint}>
          Ask the Specmoor Steward
        </StewardButton>
      ) : null}
      {hint ? <Text size="small">{hint}</Text> : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
