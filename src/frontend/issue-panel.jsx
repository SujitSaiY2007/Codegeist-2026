import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  Textfield,
  User,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import { nextStepFor } from '../lib/nextstep.js';
import { cardStyle, Diff, ErrorBox, formatWhen, Notice, quietCardStyle, SeverityLozenge, StewardButton, useRovo } from './shared.jsx';
import { Guide } from './guide.jsx';

const OUTCOMES = [
  { label: 'Code updated', value: 'code-updated' },
  { label: 'No change needed', value: 'no-change-needed' },
  { label: 'Not relevant to this work', value: 'not-relevant' },
];
const OUTCOME_LABEL = Object.fromEntries(OUTCOMES.map((o) => [o.value, o.label]));
const CHANGE_LABEL = { MODIFIED: 'Changed', ADDED: 'Added', REMOVED: 'Removed', RENAMED: 'Renamed' };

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

function ResolveForm({ ids, busy, onResolve, onCancel }) {
  const [outcome, setOutcome] = useState(null);
  const [note, setNote] = useState('');
  const [ref, setRef] = useState('');
  return (
    <Stack space="space.100">
      <Select placeholder="What did you do about it?" options={OUTCOMES} onChange={(option) => setOutcome(option?.value || null)} />
      <Textfield placeholder="Note (required): why" value={note} onChange={(e) => setNote(e.target.value)} />
      <Textfield placeholder="Pull request, commit or test (optional)" value={ref} onChange={(e) => setRef(e.target.value)} />
      <ButtonGroup>
        <Button appearance="primary" isDisabled={busy || !outcome || note.trim().length < 3} onClick={() => onResolve(ids, outcome, note, ref)}>
          Resolve and rebase
        </Button>
        <Button appearance="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </ButtonGroup>
    </Stack>
  );
}

function ChangeCard({ change, busy, onResolve }) {
  const [resolving, setResolving] = useState(false);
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
          {CHANGE_LABEL[change.changeType] || change.changeType} {change.from ? `${change.from} → ` : ''}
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
        {resolving ? (
          <ResolveForm ids={[change.id]} busy={busy} onResolve={onResolve} onCancel={() => setResolving(false)} />
        ) : (
          <ButtonGroup>
            <Button appearance="primary" isDisabled={busy} onClick={() => setResolving(true)}>
              Resolve
            </Button>
          </ButtonGroup>
        )}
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
  if (!rows.length) {
    return <Text color="color.text.subtlest">No receipts yet. An agent gets one for every section it pulls with get-context-pack or get-context-delta; a person gets one by acknowledging or resolving.</Text>;
  }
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
                <Text>{`${receipt.reader} (agent)`}</Text>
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

function EventLog() {
  const [log, setLog] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    invoke('getEventLog', {})
      .then(setLog)
      .catch((e) => setError(e.message || String(e)));
  }, []);
  if (error) return <ErrorBox error={error} />;
  if (!log) return <Spinner label="Verifying log" />;
  const { verification } = log;
  return (
    <Stack space="space.100">
      {verification.valid ? (
        <Lozenge appearance="success">{`Chain verified: ${verification.events} events, none changed or missing`}</Lozenge>
      ) : (
        <Lozenge appearance="removed">{`Chain broken at event ${verification.brokenAt}: ${verification.reason}`}</Lozenge>
      )}
      <DynamicTable
        rowsPerPage={10}
        head={{ cells: [{ key: 'seq', content: '#' }, { key: 'type', content: 'Event' }, { key: 'who', content: 'By' }, { key: 'when', content: 'When' }, { key: 'hash', content: 'SHA-256' }] }}
        rows={log.events.map((event) => ({
          key: `e-${event.seq}`,
          cells: [
            { key: 'seq', content: <Text size="small">{event.seq}</Text> },
            { key: 'type', content: <Text size="small">{event.type}</Text> },
            {
              key: 'who',
              content:
                event.actorKind === 'agent' ? (
                  <Text size="small">{`${event.actorName || 'Agent'} (agent)`}</Text>
                ) : event.accountId ? (
                  <User accountId={event.accountId} />
                ) : (
                  <Text size="small">{event.actorKind}</Text>
                ),
            },
            { key: 'when', content: <Text size="small">{formatWhen(event.at)}</Text> },
            { key: 'hash', content: <Text size="small">{event.hash.slice(0, 12)}</Text> },
          ],
        }))}
      />
    </Stack>
  );
}

function Drawer({ title, open, onToggle, children }) {
  return (
    <Stack space="space.100">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">{title}</Heading>
        <Button appearance="subtle" onClick={onToggle}>
          {open ? 'Hide' : 'Show'}
        </Button>
      </Inline>
      {open ? children : null}
    </Stack>
  );
}

const STATE_TAG = {
  current: { text: 'matches', color: 'greenLight' },
  resolved: { text: 'resolved by a person', color: 'greyLight' },
  stale: { text: 'old version', color: 'yellowLight' },
  missing: { text: 'never read', color: 'redLight' },
};

/** Receipt matches lock: the coding agent's receipts against the lock, section by section. */
function ReceiptCheck({ gate, busy, onAttest }) {
  if (!gate || gate.status === 'no-context') return null;
  if (gate.status === 'no-receipt' || gate.status === 'attested') {
    return (
      <Box xcss={quietCardStyle}>
        <Stack space="space.100">
          <Heading size="xsmall">Receipt matches lock</Heading>
          <Text size="small">
            {gate.status === 'attested'
              ? gate.reason
              : 'No coding agent has pulled this context, so Done waits for one. If a coding agent works on it, it calls get-context-pack and verify-lock. If nobody used one, record that below; the record only holds for the current lock.'}
          </Text>
          {gate.status === 'no-receipt' ? (
            <ButtonGroup>
              <Button isDisabled={busy} onClick={onAttest}>
                No coding agent worked on this
              </Button>
            </ButtonGroup>
          ) : null}
        </Stack>
      </Box>
    );
  }
  return (
    <Box xcss={quietCardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Receipt matches lock</Heading>
          <Lozenge appearance={gate.ready ? 'success' : 'moved'}>{gate.ready ? `${gate.agent}: current` : `${gate.agent}: built on an old version`}</Lozenge>
        </Inline>
        <Stack space="space.050">
          {gate.sections.map((section) => (
            <Inline key={section.id} space="space.075" alignBlock="center" shouldWrap>
              <Tag text={STATE_TAG[section.state].text} color={STATE_TAG[section.state].color} />
              <Text size="small">{section.label}</Text>
              <Text size="small" color="color.text.subtlest">
                {section.state === 'missing' ? `lock ${section.currentVersion || ''}` : `read ${section.readVersion || '?'} · lock ${section.currentVersion || '?'}`}
              </Text>
            </Inline>
          ))}
        </Stack>
        {gate.otherAgents?.filter((a) => !a.current).length ? (
          <Text size="small" color="color.text.subtlest">
            {`Also built on an old version: ${gate.otherAgents.filter((a) => !a.current).map((a) => a.agent).join(', ')}.`}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

/**
 * Assumption check: the spec sentences the agent said its work relies on,
 * and whether each still holds. Explains a change; never passes one.
 */
function ReliesOn({ assumptions }) {
  if (!assumptions || !assumptions.total) return null;
  return (
    <Box xcss={quietCardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="xsmall">What the code relies on</Heading>
          <Lozenge appearance={assumptions.broke ? 'removed' : 'success'}>
            {assumptions.broke ? `${assumptions.broke} of ${assumptions.total} broke` : `all ${assumptions.total} hold`}
          </Lozenge>
        </Inline>
        {assumptions.items.map((a) => (
          <Stack key={a.id} space="space.050">
            <Inline space="space.075" alignBlock="center" shouldWrap>
              <Tag text={a.state === 'broke' ? 'broke' : 'holds'} color={a.state === 'broke' ? 'redLight' : 'greenLight'} />
              <Text size="small">{`\u201c${a.quote}\u201d`}</Text>
            </Inline>
            <Text size="small" color="color.text.subtlest">{`${a.agent} · ${a.section || ''} · recorded at ${a.readVersion || '?'}${a.state === 'broke' ? ` · ${a.why}` : ''}`}</Text>
            {a.state === 'broke' && a.diff ? <Diff ops={a.diff} /> : null}
          </Stack>
        ))}
        <Text size="small" color="color.text.subtlest">The agent records these with record-assumptions. They say what to redo; only a person resolves a change.</Text>
      </Stack>
    </Box>
  );
}

/**
 * The next thing to do on this work item, with one click to the Specmoor
 * Steward in Rovo. Sites without Rovo (free sites) get the built-in sample
 * agent on the sample work items, or the MCP route for a real coding agent.
 */
function NextStep({ data, busy, onSample, onNotice }) {
  const rovoOn = useRovo();
  const step = nextStepFor(data);
  if (!step) return null;
  const showSample = data.isSample && step.sample.length > 0;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Heading size="xsmall">{step.title}</Heading>
        <Text size="small">{step.text}</Text>
        <ButtonGroup>
          {rovoOn !== false
            ? step.steward.map((s) => (
                <StewardButton key={s.label} prompt={s.prompt} appearance={s.primary ? 'primary' : 'default'} isDisabled={busy} onFallback={onNotice}>
                  {s.label}
                </StewardButton>
              ))
            : null}
          {showSample
            ? step.sample.map((s) => (
                <Button key={s.step} appearance={rovoOn === false && s === step.sample[0] ? 'primary' : 'subtle'} isDisabled={busy} onClick={() => onSample(s.step)}>
                  {s.label}
                </Button>
              ))
            : null}
        </ButtonGroup>
        {rovoOn !== false ? (
          <Text size="small" color="color.text.subtlest">{`Opens Rovo with the Specmoor Steward and asks: “${step.steward[0].prompt}” When the Steward has answered, select Refresh above to see the new state.`}</Text>
        ) : (
          <Text size="small" color="color.text.subtlest">
            {data.isSample
              ? 'Rovo is not on this site, so the sample agent stands in for a coding agent: it calls the same code as the get-context-pack, get-context-delta and verify-lock MCP tools, and its receipts are labelled Sample agent.'
              : 'Rovo is not on this site. Connect a coding agent such as Claude Code or Cursor over MCP (see the README), or record below that no coding agent worked on this.'}
          </Text>
        )}
      </Stack>
    </Box>
  );
}

/**
 * The right-hand sidebar (jira:issueContext): the short version of the
 * panel, Done readiness first, with the judge guide docked under it on the
 * sample work items.
 */
function Sidebar({ data, onRefresh }) {
  if (!data.locked) {
    return (
      <Stack space="space.150">
        <Lozenge>No context lock</Lozenge>
        <Text size="small" color="color.text.subtle">Specmoor locks the spec and linked work this item is built on when it moves to In Progress. The Specmoor panel below can lock it now.</Text>
      </Stack>
    );
  }
  const ready = data.doneReadiness.ready;
  const gate = data.receiptGate;
  const a = data.assumptions;
  return (
    <Stack space="space.150">
      <Stack space="space.075">
        <Text size="small" color="color.text.subtlest">Done readiness</Text>
        <Inline>
          <Lozenge appearance={ready ? 'success' : 'removed'}>{ready ? 'Ready' : 'Blocked'}</Lozenge>
        </Inline>
        <Text size="small">{data.doneReadiness.label.replace(/^(Ready|Blocked) ?/, '').replace(/^\((.*)\)$/, '$1') || data.doneReadiness.label}</Text>
      </Stack>
      {data.doneWhileBlocked ? <Lozenge appearance="removed">Moved to Done while blocked</Lozenge> : null}
      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">{`${data.counts.sections} section${data.counts.sections === 1 ? '' : 's'} locked from ${data.counts.sources} source${data.counts.sources === 1 ? '' : 's'}`}</Text>
        <Text size="small" color="color.text.subtle">{data.counts.open ? `${data.counts.open} open change${data.counts.open > 1 ? 's' : ''}, ${data.counts.material} material` : 'No open changes'}</Text>
        {gate && gate.agent ? <Text size="small" color="color.text.subtle">{`Agent ${gate.agent}: ${gate.ready ? 'receipts match the lock' : 'built on an old version'}`}</Text> : null}
        {a && a.total ? <Text size="small" color={a.broke ? 'color.text.danger' : 'color.text.subtle'}>{a.broke ? `${a.broke} of ${a.total} assumptions broke` : `All ${a.total} assumptions hold`}</Text> : null}
      </Stack>
      {data.isSample ? <Guide onAdvance={onRefresh} /> : null}
    </Stack>
  );
}

function App() {
  const [moduleKey, setModuleKey] = useState(null);
  const [guideOn, setGuideOn] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const toggle = (name) => setDrawer(drawer === name ? null : name);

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
    view
      .getContext()
      .then((context) => setModuleKey(context?.moduleKey || ''))
      .catch(() => setModuleKey(''));
  }, []);

  // Quiet refresh when the guide sees a step finish (here, in Rovo or over MCP).
  const quietRefresh = () =>
    invoke('getPanel', {})
      .then((next) => setData(next))
      .catch(() => null);

  if (!data && !error) return <Spinner label="Loading Specmoor" />;
  if (!data) return <ErrorBox error={error} />;
  if (moduleKey === 'specmoor-issue-context') return <Sidebar data={data} onRefresh={quietRefresh} />;

  if (!data.locked) {
    return (
      <Stack space="space.150">
        <SectionMessage title="No context lock yet" appearance="information">
          <Text>
            Specmoor pins the exact version of every spec section, parent and linked item this work is built on when it moves to In Progress. Link a Confluence page in the description, then lock it now or start the work.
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
  const resolve = (ids, outcome, note, ref) => run('resolve', { ids, outcome, note, ref }, () => 'Resolved. The lock now points at the new version.');

  return (
    <Stack space="space.200">
      <SectionMessage
        appearance={data.doneReadiness.ready ? 'success' : 'warning'}
        title={`Done readiness: ${data.doneReadiness.label}`}
      >
        <Text>
          {data.doneReadiness.reason === 'drift'
            ? 'The context changed after this work started. Resolve each material change below.'
            : data.doneReadiness.ready
              ? [data.doneReadiness.detail, `${data.counts.sections} section${data.counts.sections === 1 ? '' : 's'} from ${data.counts.sources} source${data.counts.sources === 1 ? '' : 's'}, locked ${formatWhen(data.lockedAt)}.`, open.length ? `${open.length} cosmetic change${open.length === 1 ? '' : 's'} to look at, none blocking.` : ''].filter(Boolean).join(' ')
              : data.doneReadiness.detail}
        </Text>
        {data.doneReadiness.ready ? null : <Text size="small">With the optional Specmoor validator on the Done transition, Jira refuses the move until this is Ready. Without it, a move past Blocked is recorded and flagged.</Text>}
      </SectionMessage>

      {data.doneWhileBlocked ? (
        <SectionMessage appearance="error" title="Moved to Done while blocked">
          <Text>
            {`Moved to Done ${formatWhen(data.doneWhileBlocked.at)} while Specmoor showed ${data.doneWhileBlocked.readiness || 'Blocked'}. This is recorded in the event log and flagged on Ship check. To have Jira refuse the move instead, add the Specmoor validator to the Done transition (Ship check lists the steps).`}
          </Text>
        </SectionMessage>
      ) : null}

      {data.isSample ? <Guide onAdvance={quietRefresh} onData={(g) => setGuideOn(Boolean(g?.enabled))} /> : null}
      {data.isSample && guideOn !== false ? null : (
        <NextStep
          data={data}
          busy={busy}
          onNotice={setNotice}
          onSample={(step) => run('sampleAgent', { step }, (r) => r.message)}
        />
      )}

      <ReceiptCheck gate={data.receiptGate} busy={busy} onAttest={() => run('attestNoAgent', {}, () => 'Recorded: no coding agent worked on this, for the current lock.')} />

      <ReliesOn assumptions={data.assumptions} />

      <Inline spread="space-between" alignBlock="center">
        <Text size="small" color="color.text.subtlest">
          {`Lock ${data.lockHash.slice(0, 12)}`}
          {data.counts.agentReaders ? ` · pulled by ${data.counts.agentReaders} agent${data.counts.agentReaders > 1 ? 's' : ''}` : ' · no agent has pulled this context yet'}
        </Text>
        <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => run('getPanel', {}, () => 'Refreshed.')}>
          Refresh
        </Button>
      </Inline>

      {open.length ? (
        <Stack space="space.150">
          {open.map((change) => (
            <ChangeCard key={change.id} change={change} busy={busy} onResolve={resolve} />
          ))}
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">Built on</Heading>
        <SourceList sources={data.sources} />
      </Stack>

      <Drawer title="Receipts" open={drawer === 'receipts'} onToggle={() => toggle('receipts')}>
        <ReceiptsTable sources={data.sources} />
      </Drawer>

      <Drawer title="specmoor.lock.json" open={drawer === 'lockfile'} onToggle={() => toggle('lockfile')}>
        <CodeBlock language="json" text={JSON.stringify(data.lockfile, null, 2)} />
      </Drawer>

      <Drawer title="Event log" open={drawer === 'log'} onToggle={() => toggle('log')}>
        <EventLog />
      </Drawer>

      <Drawer title="Agent guardrail" open={drawer === 'guardrail'} onToggle={() => toggle('guardrail')}>
        <Text size="small">Paste this into CLAUDE.md, AGENTS.md or .cursorrules so coding agents pull context from Specmoor and check for changes before they commit.</Text>
        <CodeBlock language="markdown" text={data.guardrail} shouldWrapLongLines />
      </Drawer>

      {data.history?.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Resolved</Heading>
          {data.history.slice(0, 5).map((change) => (
            <Inline key={change.id} space="space.075" alignBlock="center" shouldWrap>
              <Lozenge appearance={change.resolution === 'code-updated' ? 'success' : 'default'}>
                {change.status === 'reverted' ? 'Reverted' : OUTCOME_LABEL[change.resolution] || change.status}
              </Lozenge>
              <Text size="small">{`${change.section} (${change.from || '?'} → ${change.to || '?'})`}</Text>
              {change.reviewedBy ? <User accountId={change.reviewedBy} /> : null}
              {change.reviewNote ? <Text size="small" color="color.text.subtlest">{`“${change.reviewNote}”`}</Text> : null}
              {change.resolutionRef ? <Text size="small" color="color.text.subtlest">{change.resolutionRef}</Text> : null}
            </Inline>
          ))}
        </Stack>
      ) : null}

      <Notice text={notice} />
      <ErrorBox error={error} />

      <ButtonGroup>
        <Button isDisabled={busy} onClick={() => run('checkNow', {}, (r) => (r.warnings?.length ? `Checked, with ${r.warnings.length} source(s) not readable.` : 'Checked against the latest versions.'))}>
          Check now
        </Button>
        <Button isDisabled={busy} appearance="subtle" onClick={() => run('markRead', {}, () => 'Acknowledged: you have a receipt for the pinned context.')}>
          Acknowledge context
        </Button>
        {confirmReset ? null : (
          <Button isDisabled={busy} appearance="subtle" onClick={() => setConfirmReset(true)}>
            Reset lock
          </Button>
        )}
      </ButtonGroup>
      {confirmReset ? (
        <SectionMessage appearance="warning" title="Reset the lock?">
          <Text>This deletes the lock, its receipts, open changes and event log for this work item, and cannot be undone. The next lock pins whatever the context says then.</Text>
          <ButtonGroup>
            <Button appearance="danger" isDisabled={busy} onClick={() => { setConfirmReset(false); run('resetLock', {}, () => 'Lock removed.'); }}>
              Reset lock
            </Button>
            <Button appearance="subtle" onClick={() => setConfirmReset(false)}>
              Cancel
            </Button>
          </ButtonGroup>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
