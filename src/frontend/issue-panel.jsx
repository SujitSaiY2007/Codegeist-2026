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
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { cardStyle, Diff, ErrorBox, formatWhen, quietCardStyle, SeverityLozenge } from './shared.jsx';

const RELATION_LABEL = { spec: 'Spec', parent: 'Parent', criteria: 'Acceptance criteria' };

function relationLabel(relation) {
  if (!relation) return 'Context';
  if (relation.startsWith('linked:')) return relation.slice(7).trim() || 'Linked';
  return RELATION_LABEL[relation] || relation;
}

function Reader({ receipt }) {
  if (receipt.kind === 'agent') return <Tag text={`${receipt.reader} · ${receipt.version || ''}`} color={receipt.current ? 'blueLight' : 'yellowLight'} />;
  return <Tag text={`${receipt.reader} · ${receipt.version || ''}`} color={receipt.current ? 'greenLight' : 'yellowLight'} />;
}

function ChangeCard({ change, busy, onReview }) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <SeverityLozenge severity={change.severity} />
          {change.sourceLink ? (
            <Link href={change.sourceLink} openNewTab>
              {change.source}
            </Link>
          ) : (
            <Text weight="medium">{change.source}</Text>
          )}
          <Text>›</Text>
          <Text weight="bold">{change.section}</Text>
        </Inline>
        <Text size="small" color="color.text.subtlest">
          {change.changeType === 'MODIFIED' ? 'Changed' : change.changeType === 'ADDED' ? 'Added' : 'Removed'} {change.from ? `${change.from} → ` : ''}
          {change.to || ''} · {change.severityReason} · {formatWhen(change.detectedAt)}
          {change.afterDone ? ' · after this work was done' : ''}
        </Text>
        {change.diff ? <Diff ops={change.diff} /> : null}
        {change.addedText ? <Text color="color.text.success">{change.addedText}</Text> : null}
        {change.staleReaders?.length ? (
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text size="small">Built on the old version:</Text>
            <TagGroup>
              {change.staleReaders.map((reader) => (
                <Tag key={reader} text={reader} color="yellowLight" />
              ))}
            </TagGroup>
          </Inline>
        ) : null}
        <ButtonGroup>
          <Button appearance="primary" isDisabled={busy} onClick={() => onReview([change.id], 'rebase')}>
            Work updated
          </Button>
          <Button isDisabled={busy} onClick={() => onReview([change.id], 'dismiss')}>
            Not relevant
          </Button>
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function SourceList({ sources }) {
  return (
    <Stack space="space.100">
      {sources.map((source) => (
        <Box key={`${source.type}:${source.id}`} xcss={quietCardStyle}>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={source.type === 'page' ? 'inprogress' : 'new'}>{relationLabel(source.relation)}</Lozenge>
              {source.link ? (
                <Link href={source.link} openNewTab>
                  {source.title}
                </Link>
              ) : (
                <Text>{source.title}</Text>
              )}
              {source.pinnedVersion ? <Text size="small" color="color.text.subtlest">pinned {source.pinnedVersion}</Text> : null}
            </Inline>
            {source.sections.map((section) => (
              <Inline key={section.key} space="space.075" alignBlock="center" shouldWrap>
                <Text size="small" color={section.openDrift ? 'color.text.warning' : 'color.text'}>
                  {section.openDrift ? '● ' : '○ '}
                  {section.title}
                </Text>
                {section.receipts
                  .filter((r) => r.kind === 'agent')
                  .slice(0, 3)
                  .map((receipt) => (
                    <Reader key={`${receipt.reader}-${receipt.at}`} receipt={receipt} />
                  ))}
              </Inline>
            ))}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

function ReceiptsTable({ sources }) {
  const rows = [];
  for (const source of sources) {
    for (const section of source.sections) {
      for (const receipt of section.receipts) {
        rows.push({ source, section, receipt });
      }
    }
  }
  rows.sort((a, b) => b.receipt.at - a.receipt.at);
  if (!rows.length) return <Text color="color.text.subtlest">No receipts yet. Agents create them when they call get-context-pack.</Text>;
  return (
    <DynamicTable
      rowsPerPage={8}
      head={{
        cells: [
          { key: 'reader', content: 'Reader' },
          { key: 'section', content: 'Section' },
          { key: 'version', content: 'Version' },
          { key: 'when', content: 'When' },
        ],
      }}
      rows={rows.map(({ source, section, receipt }, index) => ({
        key: `r-${index}`,
        cells: [
          {
            key: 'reader',
            content:
              receipt.kind === 'agent' ? (
                <Text>🤖 {receipt.reader}</Text>
              ) : receipt.accountId ? (
                <User accountId={receipt.accountId} />
              ) : (
                <Text>{receipt.reader}</Text>
              ),
          },
          { key: 'section', content: <Text size="small">{`${source.title} › ${section.title}`}</Text> },
          {
            key: 'version',
            content: receipt.current ? <Lozenge appearance="success">{receipt.version || 'current'}</Lozenge> : <Lozenge appearance="moved">{receipt.version || 'old'}</Lozenge>,
          },
          { key: 'when', content: <Text size="small">{formatWhen(receipt.at)}</Text> },
        ],
      }))}
    />
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [showReceipts, setShowReceipts] = useState(false);

  const run = async (name, payload, after) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await invoke(name, payload);
      setData(result.panel || result);
      if (after) setNotice(after(result));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    run('getPanel', {});
  }, []);

  if (!data && !error) return <Spinner label="Loading ContextLock" />;
  if (!data) return <ErrorBox error={error} />;

  if (!data.locked) {
    return (
      <Stack space="space.150">
        <SectionMessage title="No context lock yet" appearance="information">
          <Text>
            ContextLock pins the exact version of every spec section, parent and linked item this work is built on when it moves to In Progress. Link a Confluence page in the description, then lock it now or start the work.
          </Text>
        </SectionMessage>
        <ButtonGroup>
          <Button appearance="primary" isDisabled={busy} onClick={() => run('lockNow', {}, (r) => `Pinned ${r.result.sections} section(s) from ${r.result.sources} source(s).`)}>
            Lock context now
          </Button>
        </ButtonGroup>
        <ErrorBox error={error} />
      </Stack>
    );
  }

  const open = data.openChanges || [];
  const material = open.filter((c) => c.severity === 'material');

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {material.length ? (
          <Lozenge appearance="moved">{material.length} material change{material.length > 1 ? 's' : ''}</Lozenge>
        ) : open.length ? (
          <Lozenge appearance="inprogress">{open.length} minor change{open.length > 1 ? 's' : ''}</Lozenge>
        ) : (
          <Lozenge appearance="success">Context current</Lozenge>
        )}
        <Text size="small" color="color.text.subtlest">
          {data.counts.sections} sections from {data.counts.sources} sources locked {formatWhen(data.lockedAt)}
          {data.counts.agentReaders ? ` · read by ${data.counts.agentReaders} agent${data.counts.agentReaders > 1 ? 's' : ''}` : ''}
        </Text>
      </Inline>

      {data.validatorBlocks ? (
        <SectionMessage appearance="warning" title="Done is blocked until these changes are reviewed">
          <Text>The context changed after this work started. Check each change, then mark it as worked in or not relevant.</Text>
        </SectionMessage>
      ) : null}

      {open.length ? (
        <Stack space="space.150">
          {open.map((change) => (
            <ChangeCard key={change.id} change={change} busy={busy} onReview={(ids, decision) => run('review', { ids, decision }, () => 'Review recorded.')} />
          ))}
          {open.length > 1 ? (
            <ButtonGroup>
              <Button isDisabled={busy} onClick={() => run('review', { ids: open.map((c) => c.id), decision: 'rebase' }, () => 'All changes recorded as worked in.')}>
                Mark all as worked in
              </Button>
            </ButtonGroup>
          ) : null}
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">Built on</Heading>
        <SourceList sources={data.sources} />
      </Stack>

      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="xsmall">Context receipts</Heading>
          <Button appearance="subtle" onClick={() => setShowReceipts(!showReceipts)}>
            {showReceipts ? 'Hide' : 'Show'}
          </Button>
        </Inline>
        {showReceipts ? <ReceiptsTable sources={data.sources} /> : null}
      </Stack>

      {data.history?.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Reviewed</Heading>
          {data.history.slice(0, 5).map((change) => (
            <Inline key={change.id} space="space.075" alignBlock="center" shouldWrap>
              <Lozenge appearance={change.status === 'rebased' ? 'success' : 'default'}>
                {change.status === 'rebased' ? 'Worked in' : change.status === 'reverted' ? 'Reverted' : 'Not relevant'}
              </Lozenge>
              <Text size="small">{`${change.section} (${change.from || '?'} → ${change.to || '?'})`}</Text>
              {change.reviewedBy ? <User accountId={change.reviewedBy} /> : null}
            </Inline>
          ))}
        </Stack>
      ) : null}

      {notice ? <Text color="color.text.success">{notice}</Text> : null}
      <ErrorBox error={error} />

      <ButtonGroup>
        <Button isDisabled={busy} onClick={() => run('checkNow', {}, (r) => (r.warnings?.length ? `Checked, with ${r.warnings.length} source(s) not readable.` : 'Checked against the latest versions.'))}>
          Check now
        </Button>
        <Button isDisabled={busy} appearance="subtle" onClick={() => run('markRead', {}, () => 'Receipt recorded: you have read the pinned context.')}>
          I have read the context
        </Button>
        <Button isDisabled={busy} appearance="subtle" onClick={() => run('resetLock', {}, () => 'Lock removed.')}>
          Reset lock
        </Button>
      </ButtonGroup>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
