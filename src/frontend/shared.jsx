import React, { useEffect, useState } from 'react';
import { Box, Button, Inline, Lozenge, Text, xcss } from '@forge/react';
import { rovo } from '@forge/bridge';

export const cardStyle = xcss({
  padding: 'space.150',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
});

export const quietCardStyle = xcss({
  padding: 'space.100',
  backgroundColor: 'color.background.neutral.subtle',
  borderRadius: 'border.radius',
});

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
    <Inline space="space.050" rowSpace="space.025" shouldWrap>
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
export function StewardButton({ prompt, children, appearance = 'default', isDisabled = false, onFallback }) {
  const open = async () => {
    try {
      await rovo.open({ ...STEWARD, prompt });
    } catch (error) {
      if (onFallback) onFallback(`Open Rovo, choose Specmoor Steward and ask: "${prompt}"`);
    }
  };
  return (
    <Button appearance={appearance} isDisabled={isDisabled} onClick={open}>
      {children}
    </Button>
  );
}
