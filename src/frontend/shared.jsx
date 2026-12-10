import React from 'react';
import { Box, Lozenge, Text, xcss } from '@forge/react';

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

/** Word diff: removed words struck through in red, added words bold in green. */
export function Diff({ ops }) {
  if (!ops || !ops.length) return null;
  return (
    <Text>
      {ops.map((entry, index) => {
        if (entry.op === 'del') {
          return (
            <Text key={index} as="strike" color="color.text.danger">
              {entry.text}
            </Text>
          );
        }
        if (entry.op === 'add') {
          return (
            <Text key={index} weight="bold" color="color.text.success">
              {entry.text}
            </Text>
          );
        }
        return (
          <Text key={index} color="color.text.subtle">
            {entry.text}
          </Text>
        );
      })}
    </Text>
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
