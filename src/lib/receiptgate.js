import { WHOLE_KEY } from './drift.js';

/**
 * Receipt matches lock. A work item is ready for Done only when the coding
 * agent's latest receipts carry the same SHA-256 as the current lock
 * for every pinned section, or a person resolved each difference after the
 * agent's read. The same pure rules drive the workflow validator, the Done
 * readiness banner, the verify-lock MCP tool and the "Built on an old spec"
 * view, so all four always agree. Rows are the sm_pin, sm_drift and
 * sm_receipt rows as stored.
 */

export const REMOVED_HASH = 'removed';

export function sectionId(row) {
  return `${row.source_type}:${row.source_id}#${row.section_key}`;
}

/**
 * What each pinned section is now. With no open change, the lock is the
 * current text. An open material change means the spec moved on and a person
 * still has to resolve it, so only the new text counts as current. A
 * cosmetic change (formatting, case or punctuation) leaves both versions
 * acceptable.
 */
export function currentSections(pins, drift) {
  const open = new Map(drift.filter((d) => d.status === 'open').map((d) => [sectionId(d), d]));
  const sections = new Map();
  for (const pin of pins) {
    if (pin.section_key === WHOLE_KEY) continue;
    const id = sectionId(pin);
    const change = open.get(id);
    const accepted = new Set();
    if (!change) accepted.add(pin.content_hash);
    else if (change.severity === 'material') accepted.add(change.to_hash || REMOVED_HASH);
    else accepted.add(pin.content_hash).add(change.to_hash);
    sections.set(id, {
      id,
      sourceType: pin.source_type,
      sourceId: pin.source_id,
      sectionKey: pin.section_key,
      source: pin.source_title,
      title: pin.section_title,
      lockHash: pin.content_hash,
      lockVersion: pin.version_label,
      currentVersion: change && change.severity === 'material' ? change.to_label : pin.version_label,
      accepted,
      openChange: change || null,
    });
  }
  return sections;
}

/**
 * Outcomes that say the agent's older read is still good enough. "Code
 * updated" is not one of them: the code had to change, so the agent that
 * wrote it must read the new version (get-context-delta) before Done.
 */
export const WAIVING_OUTCOMES = new Set(['no-change-needed', 'not-relevant']);

/**
 * A person resolved a change to this section as needing no code change (or
 * the change was cosmetic), rebasing the lock to its current hash, after the given time.
 */
export function resolutionAfter(drift, section, since) {
  return (
    drift.find(
      (d) =>
        d.status === 'resolved' &&
        (WAIVING_OUTCOMES.has(d.resolution) || d.severity !== 'material') &&
        sectionId(d) === section.id &&
        d.to_hash === section.lockHash &&
        Number(d.reviewed_at || 0) >= Number(since || 0),
    ) || null
  );
}

/** Latest receipt per section for each agent, newest agent first. */
export function agentReceipts(receipts) {
  const agents = new Map();
  for (const r of receipts) {
    if (r.reader_kind !== 'agent') continue;
    const name = r.reader_name || 'Agent';
    if (!agents.has(name)) agents.set(name, { name, lastRead: 0, sections: new Map() });
    const agent = agents.get(name);
    const id = sectionId(r);
    const prior = agent.sections.get(id);
    if (!prior || Number(r.read_at) > Number(prior.read_at) || (Number(r.read_at) === Number(prior.read_at) && Number(r.id || 0) > Number(prior.id || 0))) {
      agent.sections.set(id, r);
    }
    agent.lastRead = Math.max(agent.lastRead, Number(r.read_at));
  }
  return [...agents.values()].sort((a, b) => b.lastRead - a.lastRead);
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function label(section) {
  return [section.source, section.title].filter(Boolean).join(' › ') || section.sectionKey;
}

/** The resolved change that moved the lock to its current text, newest first. */
function latestResolvedTo(drift, section) {
  return (
    drift
      .filter((d) => d.status === 'resolved' && sectionId(d) === section.id && d.to_hash === section.lockHash)
      .sort((a, b) => Number(b.reviewed_at || 0) - Number(a.reviewed_at || 0))[0] || null
  );
}

/**
 * An open material change stops an earlier waiver from counting, because the
 * spec moved again. An open cosmetic change does not: the earlier resolution
 * still covers the agent's read, so cosmetic edits never make agent work look old.
 */
function blocksWaiver(section) {
  return Boolean(section.openChange) && section.openChange.severity === 'material';
}

/**
 * Compares one agent's receipts with the lock, section by section. Each
 * section is current, stale (read another version), missing (never read)
 * or resolved (a person handled the difference after the agent's read).
 */
export function compareAgent(agent, sections, drift) {
  const rows = [];
  for (const section of sections.values()) {
    const receipt = agent.sections.get(section.id) || null;
    let state;
    let resolution = null;
    if (receipt && section.accepted.has(receipt.content_hash)) {
      state = 'current';
    } else {
      resolution = blocksWaiver(section) ? null : resolutionAfter(drift, section, receipt ? receipt.read_at : agent.lastRead);
      state = resolution ? 'resolved' : receipt ? 'stale' : 'missing';
    }
    rows.push({
      id: section.id,
      source: section.source,
      section: section.title,
      label: label(section),
      state,
      readVersion: receipt ? receipt.version_label : null,
      readHash: receipt ? receipt.content_hash : null,
      readAt: receipt ? Number(receipt.read_at) : null,
      lockVersion: section.lockVersion,
      currentVersion: section.currentVersion,
      lockHash: section.lockHash,
      resolvedBy: resolution ? resolution.reviewed_by : null,
      resolution: resolution ? resolution.resolution : null,
    });
  }
  const blocking = rows.filter((row) => row.state === 'stale' || row.state === 'missing');
  return { agent: agent.name, lastRead: agent.lastRead, current: blocking.length === 0, sections: rows, blocking };
}

/**
 * The Done gate. Returns { ready, status, agent, reason, sections, otherAgents }.
 *   status: current | stale | no-receipt | attested | no-context
 * attestation: { lockHash } from a person's "no coding agent worked on this",
 * which only counts for the lock it was given for.
 * agentName: check this agent instead of the most recent one (verify-lock).
 */
export function evaluateReceiptGate({ pins, drift = [], receipts = [], lockHash = null, attestation = null, agentName = null }) {
  const sections = currentSections(pins, drift);
  if (!sections.size) {
    return { ready: true, status: 'no-context', agent: null, reason: 'Nothing is pinned, so there is no context to match.', sections: [], otherAgents: [] };
  }
  const agents = agentReceipts(receipts);
  const chosen = agentName ? agents.find((a) => a.name === agentName) : agents[0];

  if (!chosen) {
    if (!agentName && attestation && lockHash && attestation.lockHash === lockHash) {
      return {
        ready: true,
        status: 'attested',
        agent: null,
        reason: 'A person recorded that no coding agent worked on this, for the current lock.',
        sections: [],
        otherAgents: [],
      };
    }
    const who = agentName ? `${agentName} has` : 'No coding agent has';
    return {
      ready: false,
      status: 'no-receipt',
      agent: agentName || null,
      reason: `${who} a receipt for this work yet. The agent must call get-context-pack and then verify-lock${agentName ? '' : ', or a person records that no coding agent worked on it'}.`,
      sections: [],
      otherAgents: agents.map((a) => a.name),
      attestationOutdated: Boolean(attestation && attestation.lockHash !== lockHash),
    };
  }

  const result = compareAgent(chosen, sections, drift);
  const others = agents
    .filter((a) => a.name !== chosen.name)
    .map((a) => ({ agent: a.name, current: compareAgent(a, sections, drift).current }));
  if (result.current) {
    const resolved = result.sections.filter((s) => s.state === 'resolved').length;
    return {
      ready: true,
      status: 'current',
      agent: chosen.name,
      reason: `${chosen.name}'s receipts match the lock for ${result.sections.length === 1 ? 'its one section' : `all ${plural(result.sections.length, 'section')}`}${resolved ? ` (${resolved} after a person resolved the difference)` : ''}.`,
      sections: result.sections,
      otherAgents: others,
    };
  }
  const stale = result.blocking.filter((s) => s.state === 'stale');
  const missing = result.blocking.filter((s) => s.state === 'missing');
  const parts = [];
  if (stale.length) {
    parts.push(
      `built on an old version of ${stale
        .slice(0, 3)
        .map((s) => `${s.label} (read ${s.readVersion || '?'}, now ${s.currentVersion || '?'})`)
        .join('; ')}${stale.length > 3 ? ` and ${stale.length - 3} more` : ''}`,
    );
  }
  if (missing.length) {
    parts.push(`never read ${missing.slice(0, 3).map((s) => s.label).join('; ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}`);
  }
  return {
    ready: false,
    status: 'stale',
    agent: chosen.name,
    reason: `${chosen.name}'s receipts do not match the lock: ${parts.join(', and ')}. The agent must call get-context-delta, update its work and call verify-lock, or a person resolves each difference as needing no code change.`,
    sections: result.sections,
    otherAgents: others,
  };
}

/**
 * Reverse lookup from a spec edit to agent work: every agent whose latest
 * receipt for a section carries a hash that is no longer current, across
 * many work items. Differences a person resolved after the agent's read are
 * left out, because the gate treats them as handled. Sections the lock no
 * longer has (removed and resolved) are left out too.
 */
export function findStaleAgentWork({ locks = [], pins, drift = [], receipts }) {
  const lockBy = new Map(locks.map((l) => [l.issue_key, l]));
  const byIssue = new Map();
  const bucket = (key) => {
    if (!byIssue.has(key)) byIssue.set(key, { pins: [], drift: [], receipts: [] });
    return byIssue.get(key);
  };
  pins.forEach((p) => bucket(p.issue_key).pins.push(p));
  drift.forEach((d) => bucket(d.issue_key).drift.push(d));
  receipts.forEach((r) => bucket(r.issue_key).receipts.push(r));

  const rows = [];
  for (const [issueKey, data] of byIssue) {
    const sections = currentSections(data.pins, data.drift);
    for (const agent of agentReceipts(data.receipts)) {
      for (const [id, receipt] of agent.sections) {
        const section = sections.get(id);
        if (!section || section.accepted.has(receipt.content_hash)) continue;
        if (!blocksWaiver(section) && resolutionAfter(data.drift, section, receipt.read_at)) continue;
        // The agent is behind the lock itself when the lock was rebased to a
        // newer version after its read. An open cosmetic change on top of that
        // is not the reason, so report the change that moved the lock.
        const behindLock = !section.accepted.has(receipt.content_hash) && receipt.content_hash !== section.lockHash;
        const change = section.openChange && section.openChange.severity === 'material' ? section.openChange : behindLock ? null : section.openChange;
        const lockChange = change ? null : latestResolvedTo(data.drift, section);
        const lock = lockBy.get(issueKey);
        rows.push({
          issueKey,
          summary: lock ? lock.summary : null,
          done: lock ? lock.state === 'closed' : false,
          agent: agent.name,
          source: section.source,
          sourceType: section.sourceType,
          sourceId: section.sourceId,
          section: section.title,
          readVersion: receipt.version_label,
          currentVersion: change ? (change.to_hash ? change.to_label : 'removed') : section.lockVersion,
          readAt: Number(receipt.read_at),
          changedBy: change ? change.changed_by : null,
          openChangeId: change ? String(change.id) : null,
          severity: change ? change.severity : lockChange ? lockChange.severity : 'material',
          why: change ? change.severity_reason : lockChange && lockChange.severity_reason ? lockChange.severity_reason : 'Lock rebased after the agent read it',
        });
      }
    }
  }
  const rank = (row) => (row.done ? 0 : 2) + (row.severity === 'material' ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || b.readAt - a.readAt);
}
