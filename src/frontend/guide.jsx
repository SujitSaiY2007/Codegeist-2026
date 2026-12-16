import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Heading, Inline, Lozenge, ProgressBar, Spinner, Stack, Text, xcss } from '@forge/react';
import { invoke, router } from '@forge/bridge';
import { guideFor } from '../lib/guide.js';
import { nextPollDelay } from '../lib/poll.js';
import { Diff, ResultLines, Spotlight, StewardButton, useRovo } from './shared.jsx';

/**
 * The Specmoor guide: a docked card that shows one step at a time on every
 * Specmoor surface, takes the judge to the right page, and moves on by
 * itself when the sample's event log shows the step is done. It renders
 * nothing on real work items and pages, or when SPECMOOR_GUIDE is off.
 */

const guideStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border.discovery',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
});

const resultStyle = xcss({
  padding: 'space.100',
  backgroundColor: 'color.background.neutral.subtle',
  borderRadius: 'radius.medium',
});

const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function describe(name, result) {
  if (!result) return null;
  if (result.lines) return result;
  if (name === 'createSample') return { message: `Created ${result.issues.join(', ')} and the page "${result.pageTitle}".` };
  return { message: result.message || 'Done.' };
}

export function Guide({ onAdvance, onHide, onData }) {
  const rovoOn = useRovo();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const lastKey = useRef(null);
  const busyRef = useRef(false);
  const timerRef = useRef(null);
  const activityRef = useRef(Date.now());
  const mountedRef = useRef(true);
  const waitingRef = useRef(false);
  const stampRef = useRef(null);
  const dataRef = useRef(null);
  const checkedRef = useRef(0);

  const load = async () => {
    checkedRef.current = Date.now();
    try {
      // With the stamp of the last answer, an unchanged sample costs one SQL request and returns no data.
      const answer = await invoke('getGuide', stampRef.current ? { since: stampRef.current, projectKey: dataRef.current?.projectKey } : {});
      if (answer?.unchanged && dataRef.current) return lastKey.current;
      const next = answer;
      stampRef.current = next?.stamp || null;
      dataRef.current = next;
      setData(next);
      if (onData) onData(next);
      const key = next?.enabled ? guideFor({ place: next.place, data: next, rovoOn }).key || 'complete' : null;
      if (lastKey.current && key !== lastKey.current) {
        // The step changed, here or elsewhere (Rovo, MCP, another tab): let the page catch up.
        setResult(null);
        setWaiting(false);
        waitingRef.current = false;
        if (onAdvance) onAdvance();
      }
      if (key !== lastKey.current) activityRef.current = Date.now();
      lastKey.current = key;
      return key;
    } catch (e) {
      setError(e.message || String(e));
      if (onData) onData({ enabled: false });
      // Keep checking at the current pace: a failed check is not a finished tour.
      return lastKey.current || 'error';
    }
  };

  const schedule = (key) => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    // Nothing can move on a real work item, in a hidden tab or after the last step.
    if (!mountedRef.current || !key || key === 'complete' || pageHidden()) return;
    const delay = nextPollDelay(Date.now() - activityRef.current, waitingRef.current);
    // null: quiet for 15 minutes, so stop until the tab is shown again or a button is pressed.
    if (delay !== null) timerRef.current = setTimeout(poll, delay);
  };

  const poll = async () => {
    if (busyRef.current) return schedule(lastKey.current);
    schedule(await load());
  };

  useEffect(() => {
    mountedRef.current = true;
    poll();
    const onVisible = () => {
      if (pageHidden()) {
        clearTimeout(timerRef.current);
        return;
      }
      activityRef.current = Date.now();
      // Focus can fire on every click: check at most once every 10 seconds, otherwise just restart the pace.
      if (Date.now() - checkedRef.current < 10000) schedule(lastKey.current);
      else poll();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    // Coming back to the guide (a click into it after working in another app) also checks at once.
    if (typeof window !== 'undefined') window.addEventListener('focus', onVisible);
    return () => {
      mountedRef.current = false;
      clearTimeout(timerRef.current);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      if (typeof window !== 'undefined') window.removeEventListener('focus', onVisible);
    };
  }, []);

  if (!data) return null;
  if (!data.enabled) return null;

  const guide = guideFor({ place: data.place, data, rovoOn });

  // The Steward does this step in Rovo: check quickly until the log shows it done.
  const onStewardOpened = () => {
    setWaiting(true);
    waitingRef.current = true;
    activityRef.current = Date.now();
    schedule(lastKey.current);
  };

  const act = async (action) => {
    setError(null);
    if (action.kind === 'go') {
      try {
        if (action.to.issueKey) {
          if (data.place.kind === 'page') await router.navigate(`${data.siteUrl || ''}/browse/${action.to.issueKey}`);
          else await router.navigate({ target: 'issue', issueKey: action.to.issueKey });
        } else if (action.to.shipCheck) {
          await router.navigate({ target: 'module', moduleKey: 'specmoor-ship-check', projectKey: data.projectKey });
        }
      } catch (e) {
        setError(action.to.issueKey ? `Open ${action.to.issueKey} to continue.` : 'Open the project and select Specmoor Ship check to continue.');
      }
      return;
    }
    busyRef.current = true;
    activityRef.current = Date.now();
    setBusy(true);
    setResult(null);
    try {
      const out = await invoke(action.name, action.payload || {});
      setResult(describe(action.name, out));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
      activityRef.current = Date.now();
      schedule(await load());
    }
  };

  return (
    <Box xcss={guideStyle}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="new" isBold>Demo guide</Lozenge>
            <Text size="small" color="color.text.subtle">
              {guide.complete ? `All ${guide.total} steps done` : `Step ${guide.index} of ${guide.total} · sample data`}
            </Text>
          </Inline>
          {onHide ? (
            <Button appearance="subtle" spacing="compact" onClick={onHide}>
              Hide
            </Button>
          ) : null}
        </Inline>
        <ProgressBar ariaLabel="Guide progress" value={guide.doneCount / guide.total} appearance={guide.complete ? 'success' : 'default'} />

        {guide.complete ? (
          <Stack space="space.100">
            <Heading size="small">You have seen every feature</Heading>
            <Text>
              The spec changed, Specmoor flagged exactly the work built on it, the agent caught up and Done opened again, with every step in a verified event log.
            </Text>
            {data.place.kind === 'project' ? (
              <Button appearance="default" isDisabled={busy} shouldFitContainer onClick={() => act({ kind: 'invoke', name: 'createSample', label: 'Start again on a fresh sample' })}>
                Start again on a fresh sample
              </Button>
            ) : null}
          </Stack>
        ) : (
          <Stack space="space.100">
            <Spotlight label={guide.here ? 'Do this now' : `Next: ${guide.whereLabel}`} title={guide.title} text={guide.text} />
            <Stack space="space.075">
              {guide.actions.map((action) =>
                action.kind === 'steward' ? (
                  <StewardButton key={action.label} prompt={action.prompt} appearance={action.primary ? 'primary' : 'default'} isDisabled={busy} shouldFitContainer onFallback={setError} onOpened={onStewardOpened}>
                    {action.label}
                  </StewardButton>
                ) : (
                  <Button key={action.label} appearance={action.primary ? 'primary' : 'default'} isDisabled={busy} shouldFitContainer onClick={() => act(action)}>
                    {action.label}
                  </Button>
                ),
              )}
            </Stack>
            {busy ? <Spinner size="small" label="Working" /> : null}
            {waiting ? (
              <Spotlight
                busy
                label="Waiting for the Steward"
                text="The Specmoor Steward is working in the Rovo panel. Let it finish its answer there; this guide moves on by itself as soon as the step is recorded. Nothing after a minute? Use the other button here instead."
              />
            ) : null}
          </Stack>
        )}

        {result ? (
          <Box xcss={resultStyle}>
            <Stack space="space.075">
              {result.lines ? <ResultLines lines={result.lines} /> : <Text size="small">{result.message}</Text>}
              {result.diff ? <Diff ops={result.diff} /> : null}
            </Stack>
          </Box>
        ) : null}
        {error ? <Text size="small" color="color.text.danger">{error}</Text> : null}

        {guide.complete ? null : (
          <Text size="small" color="color.text.subtlest">
            The guide moves to the next step by itself once this one is done, wherever you do it, including in Rovo.
          </Text>
        )}

        <Stack space="space.050">
          <Inline>
            <Button appearance="subtle" spacing="compact" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Hide all steps' : 'All steps'}
            </Button>
          </Inline>
          {showAll
            ? guide.steps.map((step) => (
                <Text key={step.key} size="small" weight={step.current ? 'bold' : 'regular'} color={step.done ? 'color.text.subtle' : 'color.text'}>
                  {`${step.done ? '✓' : step.current ? '▸' : '○'} ${step.index}. ${step.title}`}
                </Text>
              ))
            : null}
        </Stack>
      </Stack>
    </Box>
  );
}
