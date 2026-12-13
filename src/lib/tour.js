/**
 * The judge tour on Ship check: every Specmoor feature in one ordered list,
 * ticked off from what the sample's event log already records, so a judge
 * always sees the next thing to try. Pure, so it is unit-tested.
 *
 * events: rows of { issue_key, event_type, data, created_at } for the
 * sample's work items. data is the stored JSON string.
 */

function parse(data) {
  if (data && typeof data === 'object') return data;
  try {
    return JSON.parse(data || '{}');
  } catch {
    return {};
  }
}

export function tourState({ hasSample, events = [], lockStates = [] }) {
  const rows = events.map((e) => ({ type: e.event_type, at: Number(e.created_at || 0), data: parse(e.data) }));
  const of = (type) => rows.filter((r) => r.type === type);
  const firstMaterial = of('DRIFT_DETECTED')
    .filter((r) => r.data.severity === 'material')
    .reduce((min, r) => (min === null || r.at < min ? r.at : min), null);

  return {
    sample: Boolean(hasSample),
    agentRead: of('CONTEXT_PACK_ISSUED').length > 0,
    specChanged: firstMaterial !== null,
    explained: firstMaterial !== null && of('CHANGE_EXPLAINED').some((r) => r.at >= firstMaterial),
    caughtUp: firstMaterial !== null && of('LOCK_VERIFIED').some((r) => r.at > firstMaterial && r.data.verdict === 'current'),
    resolved: of('DRIFT_RESOLVED').some((r) => r.data.outcome && r.data.outcome !== 'reverted'),
    cosmetic: of('DRIFT_DETECTED').some((r) => r.data.severity && r.data.severity !== 'material'),
    done: lockStates.includes('closed'),
    proof: of('PROOF_CHECKED').length > 0,
    attested: of('NO_AGENT_ATTESTED').length > 0,
  };
}

export const TOUR_ORDER = ['sample', 'agentRead', 'specChanged', 'explained', 'resolved', 'caughtUp', 'cosmetic', 'done', 'proof'];

/**
 * True when a step can no longer be done in this run: the Steward can only
 * explain a change while it is open, so once it is resolved the explain step
 * is passed over (it stays unticked).
 */
export function passedOver(key, state) {
  return key === 'explained' && Boolean(state.resolved);
}

/** The next step a judge should take, as the key of the first unfinished tracked step. */
export function nextStep(state) {
  return TOUR_ORDER.find((key) => !state[key] && !passedOver(key, state)) || null;
}
