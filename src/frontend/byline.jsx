import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Heading, Inline, Link, Lozenge, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { ErrorBox, quietCardStyle } from './shared.jsx';

/** Confluence byline: which work is built on this page, and on which version. */
function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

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
    <Stack space="space.150">
      <Heading size="xsmall">
        {items.length ? `Built on by ${items.length} work item${items.length > 1 ? 's' : ''}` : 'No work is pinned to this page yet'}
      </Heading>
      {items.length ? (
        <Text size="small" color="color.text.subtle">
          {inFlight.length} in progress · {stale.length} with unresolved changes · page now {data.source?.version || ''}
        </Text>
      ) : (
        <Text size="small" color="color.text.subtle">
          Link this page from a Jira work item. When the work starts, ContextLock pins this page's sections, and edits here will flag that work.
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
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
