import React, { useEffect, useState } from 'react';
import { Box, Button, Inline, Lozenge, Spinner, Stack, Text, xcss } from '@forge/react';
import { rovo } from '@forge/bridge';

/*
 * One look for every Specmoor surface, from Atlassian Design System tokens
 * only: cards are bordered surfaces with the 8px radius, quiet boxes are
 * neutral fills, and spacing stays on the 8px scale (space.100 to space.300).
 */
export const cardStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.large',
});

export const quietCardStyle = xcss({
  padding: 'space.150',
  backgroundColor: 'color.background.neutral.subtle',
  borderRadius: 'radius.large',
});

const noticeStyle = xcss({
  paddingBlock: 'space.100',
  paddingInline: 'space.150',
  backgroundColor: 'color.background.success',
  borderRadius: 'radius.large',
});

const spotlightStyle = xcss({
  padding: 'space.150',
  backgroundColor: 'color.background.discovery',
  borderColor: 'color.border.discovery',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.large',
});

const spotlightDoneStyle = xcss({
  padding: 'space.150',
  backgroundColor: 'color.background.success',
  borderRadius: 'radius.large',
});

/**
 * The highlight for "what is happening now" in the demo and the guide: a
 * purple (discovery) box, the colour Atlassian uses for onboarding and
 * spotlights, or green once it is done.
 */
export function Spotlight({ label, title, text, busy = false, done = false }) {
  return (
    <Box xcss={done ? spotlightDoneStyle : spotlightStyle}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={done ? 'success' : 'new'} isBold>{label}</Lozenge>
          {busy ? <Spinner size="small" label="Working" /> : null}
          {title ? <Text weight="semibold">{title}</Text> : null}
        </Inline>
        {text ? <Text>{text}</Text> : null}
      </Stack>
    </Box>
  );
}

/** A short confirmation after an action, the same on every surface. */
export function Notice({ text }) {
  if (!text) return null;
  return (
    <Box xcss={noticeStyle}>
      <Text>{text}</Text>
    </Box>
  );
}

const TONE = { good: 'success', bad: 'removed', warn: 'moved', info: 'new' };

/** Result lines from the demo and the guide: a status lozenge, then one sentence. */
export function ResultLines({ lines }) {
  return (
    <Stack space="space.075">
      {lines.map((line, i) => (
        <Inline key={`l-${i}`} space="space.100" alignBlock="baseline">
          {line.badge ? <Lozenge appearance={TONE[line.tone] || 'default'}>{line.badge}</Lozenge> : null}
          <Text size="small">{line.text}</Text>
        </Inline>
      ))}
    </Stack>
  );
}

export function formatWhen(ms) {
  if (!ms) return '';
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  if (diff < 60 * 1000) return 'just now';
  if (diff < 60 * 60 * 1000) return `${Math.round(diff / 60000)} min ago`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)} h ago`;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Word diff: removed words struck through in red, added words bold in green.
 * UI Kit renders each Text as its own block, so the diff is laid out word by
 * word in a wrapping Inline to read as one sentence.
 */
export function Diff({ ops }) {
  if (!ops || !ops.length) return null;
  const words = [];
  ops.forEach((entry, index) => {
    String(entry.text)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((word, i) => words.push({ op: entry.op, word, key: `${index}-${i}` }));
  });
  return (
    <Inline space="space.050" rowSpace="space.025" alignBlock="baseline" shouldWrap>
      {words.map(({ op, word, key }) =>
        op === 'del' ? (
          <Text key={key} as="strike" color="color.text.danger">
            {word}
          </Text>
        ) : op === 'add' ? (
          <Text key={key} weight="bold" color="color.text.success">
            {word}
          </Text>
        ) : (
          <Text key={key} color="color.text.subtle">
            {word}
          </Text>
        ),
      )}
    </Inline>
  );
}

export function SeverityLozenge({ severity }) {
  return severity === 'material' ? <Lozenge appearance="moved">Material</Lozenge> : <Lozenge>Cosmetic</Lozenge>;
}

export function FreshnessLozenge({ freshness }) {
  switch (freshness) {
    case 'fresh':
      return <Lozenge appearance="success">Context current</Lozenge>;
    case 'drifted':
      return <Lozenge appearance="moved">Context changed</Lozenge>;
    case 'shipped-stale':
      return <Lozenge appearance="removed">Shipped on old context</Lozenge>;
    default:
      return <Lozenge>Not locked</Lozenge>;
  }
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <Box xcss={quietCardStyle}>
      <Text color="color.text.danger">{error}</Text>
    </Box>
  );
}

/** The Specmoor Steward Rovo agent, as rovo.open expects it (agentKey is the rovo:agent module key). */
export const STEWARD = { type: 'forge', agentKey: 'specmoor-steward', agentName: 'Specmoor Steward' };

/** true, false, or null while checking: whether this site has Rovo. Free sites do not. */
export function useRovo() {
  const [enabled, setEnabled] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => rovo.isEnabled())
      .then((on) => live && setEnabled(Boolean(on)))
      .catch(() => live && setEnabled(false));
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}

/**
 * Opens Rovo chat with the Specmoor Steward and a ready prompt. If the
 * product cannot open Rovo from here, onFallback gets the words to type.
 */
export function StewardButton({ prompt, children, appearance = 'default', isDisabled = false, shouldFitContainer = false, onFallback, onOpened }) {
  const open = async () => {
    try {
      await rovo.open({ ...STEWARD, prompt });
      if (onOpened) onOpened();
    } catch (error) {
      if (onFallback) onFallback(`Open Rovo, choose Specmoor Steward and ask: "${prompt}"`);
    }
  };
  return (
    <Button appearance={appearance} isDisabled={isDisabled} shouldFitContainer={shouldFitContainer} onClick={open}>
      {children}
    </Button>
  );
}
