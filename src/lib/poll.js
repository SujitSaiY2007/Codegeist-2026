/*
 * How often the guide checks whether a step was done somewhere else (Rovo,
 * MCP, a Confluence edit in another tab). Steps done with the guide's own
 * buttons update at once, so polling is only a fallback, and every check is
 * a Forge function call plus one Forge SQL request (two when something
 * changed). So:
 *  - while the Steward works on a step in Rovo (waiting), every 8 seconds
 *    for up to ten minutes;
 *  - after the page opens, a step moves or a button is pressed, every 30
 *    seconds for two minutes, then every two minutes until 15 quiet minutes;
 *  - after that, and once the tour is complete, it stops. It checks again
 *    the moment the tab is shown again or a button is pressed.
 * It never checks while the browser tab is hidden, and never on real work
 * items and pages, where the guide is off.
 */
export const WAITING_MS = 8000;
export const FAST_MS = 30000;
export const SLOW_MS = 2 * 60 * 1000;
const FAST_WINDOW_MS = 2 * 60 * 1000;
const WAITING_WINDOW_MS = 10 * 60 * 1000;
export const STOP_AFTER_MS = 15 * 60 * 1000;

/** Delay before the next check, or null to stop until the tab is shown again or a button is pressed. */
export function nextPollDelay(sinceActivityMs, waiting = false) {
  if (waiting && sinceActivityMs < WAITING_WINDOW_MS) return WAITING_MS;
  if (sinceActivityMs < FAST_WINDOW_MS) return FAST_MS;
  if (sinceActivityMs < STOP_AFTER_MS) return SLOW_MS;
  return null;
}

/** Most checks one open tab can make in an hour with no activity (for the usage estimate). */
export function idleChecksPerHour() {
  return FAST_WINDOW_MS / FAST_MS + (STOP_AFTER_MS - FAST_WINDOW_MS) / SLOW_MS;
}
