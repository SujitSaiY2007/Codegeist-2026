/*
 * How often the guide checks whether a step was done somewhere else (Rovo,
 * MCP, another tab). Each check costs a few Forge SQL requests, so it checks
 * every 6 seconds only for two minutes after the page opens, a step moves or
 * a button is pressed, then every 30 seconds, then every minute after 15
 * quiet minutes or once the tour is complete. It stops while the browser tab
 * is hidden (and checks again the moment it is shown), and on real work items
 * and pages, where the guide is off.
 */
export const FAST_MS = 6000;
export const SLOW_MS = 30000;
export const IDLE_MS = 60000;
const FAST_WINDOW_MS = 2 * 60 * 1000;
const IDLE_AFTER_MS = 15 * 60 * 1000;

const WAITING_WINDOW_MS = 10 * 60 * 1000;

/** Delay before the next check. While the Steward is working on a step (waiting), it stays fast for longer. */
export function nextPollDelay(sinceActivityMs, waiting = false) {
  if (sinceActivityMs < (waiting ? WAITING_WINDOW_MS : FAST_WINDOW_MS)) return FAST_MS;
  if (sinceActivityMs < IDLE_AFTER_MS) return SLOW_MS;
  return IDLE_MS;
}
