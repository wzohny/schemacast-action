import { describe, expect, it } from 'vitest';
import { cast, castDiff } from '@schemacast/core';
import {
  buildMarkdown,
  diffSummaryLine,
  escapeCell,
  fallbackSummary,
  FOOTER,
  stickyMarker,
} from './markdown.js';

const before = [
  { id: 'a', name: 'Alpha', score: 10 },
  { id: 'b', name: 'Beta', score: 20 },
  { id: 'c', name: 'Gamma', score: 30 },
];
const after = [
  { id: 'a', name: 'Alpha', score: 15 },
  { id: 'b', name: 'Beta', score: 20 },
  { id: 'd', name: 'Delta', score: 5 },
];

const LIGHT = 'https://raw.githubusercontent.com/o/r/abc/pr-1/default-light.svg';
const DARK = 'https://raw.githubusercontent.com/o/r/abc/pr-1/default-dark.svg';

describe('buildMarkdown', () => {
  it('starts with the sticky marker and ends with the footer', () => {
    const md = buildMarkdown(cast(after), { reportId: 'perf' });
    expect(md.startsWith('<!-- schemacast-action:perf -->')).toBe(true);
    expect(stickyMarker('perf')).toBe('<!-- schemacast-action:perf -->');
    expect(md.trimEnd().endsWith(FOOTER)).toBe(true);
  });

  it('renders a light/dark <picture> block when both URLs exist', () => {
    const md = buildMarkdown(cast(after), {
      reportId: 'default',
      title: 'Perf <diff>',
      lightUrl: LIGHT,
      darkUrl: DARK,
    });
    expect(md).toContain('### Perf &lt;diff&gt;');
    expect(md).toContain('<picture>');
    expect(md).toContain(`<source media="(prefers-color-scheme: dark)" srcset="${DARK}">`);
    expect(md).toContain(`<source media="(prefers-color-scheme: light)" srcset="${LIGHT}">`);
    expect(md).toContain(`<img alt="Perf &lt;diff&gt;" src="${LIGHT}">`);
    expect(md).toContain('<details>');
  });

  it('renders a single <img> when only one theme URL exists', () => {
    const md = buildMarkdown(cast(after), { reportId: 'default', darkUrl: DARK });
    expect(md).not.toContain('<picture>');
    expect(md).toContain(`<img alt="Schemacast visual" src="${DARK}">`);
  });

  it('shows the fallback table inline when no SVG is available (svg-storage none)', () => {
    const md = buildMarkdown(cast(after), { reportId: 'default' });
    expect(md).not.toContain('<img');
    expect(md).not.toContain('<details>');
    expect(md).toContain('| id | name | score |');
    expect(md).toContain('| a | Alpha | 15 |');
  });

  it('writes the compact diff summary line and diff details', () => {
    const spec = castDiff(before, after, { keyField: 'id' });
    const md = buildMarkdown(spec, { reportId: 'default', lightUrl: LIGHT, darkUrl: DARK });
    expect(diffSummaryLine(spec)).toBe('Diff: +1 added · ~1 changed · -1 removed');
    expect(md).toContain('Diff: +1 added · ~1 changed · -1 removed');
    expect(md).toContain('| Key | Change | Details |');
    expect(md).toContain('score: 10 → 15 (+5 · +50%)');
  });

  it('reports incompatible diffs', () => {
    const spec = castDiff(null, { revenue: 10, orders: 3, users: 2 });
    expect(spec.diff?.status).toBe('incompatible');
    const md = buildMarkdown(spec, { reportId: 'default' });
    expect(md).toContain('Schemas differ — showing latest snapshot');
  });

  it('lists up to 3 high/medium annotations', () => {
    const spec = cast(after);
    spec.annotations = [
      { id: '1', rule: 'iqr_outlier', severity: 'high', label: 'High one', target: {} },
      { id: '2', rule: 'iqr_outlier', severity: 'info', label: 'Info skip', target: {} },
      { id: '3', rule: 'iqr_outlier', severity: 'medium', label: 'Medium two', target: {} },
      { id: '4', rule: 'iqr_outlier', severity: 'medium', label: 'Medium three', target: {} },
      { id: '5', rule: 'iqr_outlier', severity: 'high', label: 'High four', target: {} },
    ];
    const md = buildMarkdown(spec, { reportId: 'default' });
    expect(md).toContain('- **high** · High one');
    expect(md).toContain('- **medium** · Medium two');
    expect(md).toContain('- **medium** · Medium three');
    expect(md).not.toContain('Info skip');
    expect(md).not.toContain('High four');
  });

  it('escapes table cell content', () => {
    expect(escapeCell('a|b')).toBe('a\\|b');
    expect(escapeCell('<b>')).toBe('&lt;b&gt;');
    expect(escapeCell('@team')).toBe('&#64;team');
    expect(escapeCell(null)).toBe('null');
    const md = buildMarkdown(
      cast([
        { name: 'x|y', v: 1 },
        { name: '<i>', v: 2 },
      ]),
      { reportId: 'default' },
    );
    expect(md).toContain('x\\|y');
    expect(md).toContain('&lt;i&gt;');
  });

  it('summarizes composite specs by panel', () => {
    const spec = cast({
      summary: { revenue: 100, orders: 4 },
      rows: [
        { month: 'Jan', sales: 10 },
        { month: 'Feb', sales: 14 },
        { month: 'Mar', sales: 9 },
      ],
    });
    if (spec.primaryView.archetype === 'composite') {
      expect(fallbackSummary(spec)).toMatch(/\*\*.+\*\* \(/);
    }
  });
});
