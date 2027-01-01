import type { VisualSpec } from '@schemacast/core';
import type { DiffFieldDelta, DiffRowEntry } from '@schemacast/core';
import { sanitizeReportId } from './inputs.js';

export interface MarkdownOptions {
  reportId: string;
  title?: string | undefined;
  lightUrl?: string | undefined;
  darkUrl?: string | undefined;
  /** True when SVG images are shown; the fallback table is then collapsed into <details>. */
  maxAnnotations?: number;
  maxRows?: number;
}

export function stickyMarker(reportId: string): string {
  return '<!-- schemacast-action:' + escapeHtml(sanitizeReportId(reportId)) + ' -->';
}

export const FOOTER =
  '<sub>Visualized with <a href="https://schemacast.yosr.ai">Schemacast</a></sub>';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MAX_TEXT_LENGTH = 500;

/** Escapes untrusted text for Markdown: no HTML, links, images, mentions, or new blocks. */
function escapeMarkdown(value: string): string {
  const text = value.length > MAX_TEXT_LENGTH ? value.slice(0, MAX_TEXT_LENGTH - 1) + '…' : value;
  return escapeHtml(text)
    .replace(/[\\`[\]!*_~]/g, (c) => '\\' + c)
    .replace(/\|/g, '\\|')
    .replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')
    .replace(/@/g, '&#64;');
}

/** Escapes text for use inside a Markdown table cell or inline text. */
export function escapeCell(value: unknown): string {
  if (value === undefined) return '';
  let text: string;
  if (value === null) text = 'null';
  else if (typeof value === 'object') {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  } else text = String(value);
  return escapeMarkdown(text);
}

function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const abs = Math.abs(n);
  const digits = abs !== 0 && abs < 1 ? 3 : 2;
  return Number(n.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: digits });
}

function fmtDelta(d: DiffFieldDelta): string {
  const parts: string[] = [];
  if (typeof d.delta === 'number') parts.push(`${d.delta > 0 ? '+' : ''}${fmtNumber(d.delta)}`);
  if (typeof d.deltaPct === 'number')
    parts.push(`${d.deltaPct > 0 ? '+' : ''}${fmtNumber(d.deltaPct * 100)}%`);
  return parts.length > 0 ? parts.join(' · ') : '';
}

export function diffSummaryLine(spec: VisualSpec): string | undefined {
  const diff = spec.diff;
  if (!diff) return undefined;
  if (diff.status === 'incompatible') return 'Schemas differ — showing latest snapshot';
  const s = diff.summary;
  return `Diff: +${s.added} added · ~${s.changed} changed · -${s.removed} removed`;
}

/** Only absolute HTTPS URLs are allowed as image sources. */
function safeImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return escapeHtml(url);
  } catch {
    return undefined;
  }
}

function imageBlock(alt: string, rawLightUrl?: string, rawDarkUrl?: string): string | undefined {
  const a = escapeHtml(alt).replace(/\r\n|[\r\n\u2028\u2029]/g, ' ');
  const lightUrl = safeImageUrl(rawLightUrl);
  const darkUrl = safeImageUrl(rawDarkUrl);
  if (lightUrl && darkUrl) {
    return [
      '<picture>',
      '  <source media="(prefers-color-scheme: dark)" srcset="' + darkUrl + '">',
      '  <source media="(prefers-color-scheme: light)" srcset="' + lightUrl + '">',
      '  <img alt="' + a + '" src="' + lightUrl + '">',
      '</picture>',
    ].join('\n');
  }
  const single = lightUrl ?? darkUrl;
  if (single) return '<img alt="' + a + '" src="' + single + '">';
  return undefined;
}

function annotationLines(spec: VisualSpec, max: number): string[] {
  const list = (spec.annotations ?? [])
    .filter((a) => a.severity === 'high' || a.severity === 'medium')
    .slice(0, max);
  return list.map((a) => `- **${a.severity}** · ${escapeCell(a.label)}`);
}

function table(headers: string[], rows: string[][]): string[] {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ];
}

function fieldDeltaTable(fields: DiffFieldDelta[]): string[] {
  return table(
    ['Field', 'Change', 'Before', 'After', 'Δ'],
    fields.map((f) => [
      escapeCell(f.field),
      f.kind,
      escapeCell(f.before),
      escapeCell(f.after),
      fmtDelta(f),
    ]),
  );
}

function rowDeltaTable(rows: DiffRowEntry[], maxRows: number): string[] {
  const interesting = rows.filter((r) => r.kind !== 'unchanged');
  const shown = (interesting.length > 0 ? interesting : rows).slice(0, maxRows);
  const lines = table(
    ['Key', 'Change', 'Details'],
    shown.map((r) => {
      const details = r.changes
        .filter((c) => c.kind !== 'unchanged')
        .slice(0, 6)
        .map((c) => {
          if (c.kind === 'added') return `${escapeCell(c.field)}: ${escapeCell(c.after)}`;
          if (c.kind === 'removed') return `${escapeCell(c.field)}: ${escapeCell(c.before)}`;
          const delta = fmtDelta(c);
          return `${escapeCell(c.field)}: ${escapeCell(c.before)} → ${escapeCell(c.after)}${delta ? ` (${delta})` : ''}`;
        })
        .join('; ');
      return [escapeCell(r.key), r.kind, details];
    }),
  );
  const total = interesting.length > 0 ? interesting.length : rows.length;
  if (total > shown.length) lines.push('', `_Showing ${shown.length} of ${total} rows._`);
  return lines;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function snapshotTable(spec: VisualSpec, maxRows: number): string[] {
  if (spec.panels && spec.panels.length > 0) {
    const lines: string[] = [];
    for (const panel of spec.panels) {
      lines.push(`**${escapeCell(panel.label)}** (${panel.spec.primaryView.archetype})`, '');
      lines.push(...snapshotTable(panel.spec, Math.min(maxRows, 6)), '');
    }
    return lines;
  }
  const rows = (spec.primaryView.data ?? spec.data) as unknown[];
  if (!Array.isArray(rows) || rows.length === 0) {
    return [`_No tabular data (${spec.primaryView.archetype})._`];
  }
  if (rows.every(isRecord)) {
    const cols: string[] = [];
    for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
    const shownCols = cols.slice(0, 8);
    const shown = rows.slice(0, maxRows);
    const lines = table(
      shownCols.map(escapeCell),
      shown.map((r) => shownCols.map((c) => escapeCell(r[c]))),
    );
    if (rows.length > shown.length)
      lines.push('', `_Showing ${shown.length} of ${rows.length} rows._`);
    if (cols.length > shownCols.length)
      lines.push(`_${cols.length - shownCols.length} more column(s) omitted._`);
    return lines;
  }
  const shown = rows.slice(0, maxRows);
  const lines = table(
    ['#', 'Value'],
    shown.map((v, i) => [String(i), escapeCell(v)]),
  );
  if (rows.length > shown.length)
    lines.push('', `_Showing ${shown.length} of ${rows.length} rows._`);
  return lines;
}

/** Builds the compact Markdown/KPI fallback summary for a spec. */
export function fallbackSummary(spec: VisualSpec, maxRows = 12): string {
  const diff = spec.diff;
  const lines: string[] = [];
  if (diff && diff.status === 'aligned') {
    if (diff.fields && diff.fields.length > 0) lines.push(...fieldDeltaTable(diff.fields));
    if (diff.rows && diff.rows.length > 0) {
      if (lines.length > 0) lines.push('');
      lines.push(...rowDeltaTable(diff.rows, maxRows));
    }
    if (diff.edges && diff.edges.length > 0) {
      if (lines.length > 0) lines.push('');
      lines.push(...rowDeltaTable(diff.edges, maxRows));
    }
    if (lines.length === 0) lines.push('_No row-level changes._');
  } else {
    lines.push(...snapshotTable(spec, maxRows));
  }
  return lines.join('\n').trimEnd();
}

export function buildMarkdown(spec: VisualSpec, options: MarkdownOptions): string {
  const parts: string[] = [stickyMarker(options.reportId)];
  if (options.title) parts.push('### ' + escapeMarkdown(options.title));

  const image = imageBlock(options.title ?? 'Schemacast visual', options.lightUrl, options.darkUrl);
  if (image) parts.push(image);

  const diffLine = diffSummaryLine(spec);
  const meta = diffLine ?? `View: \`${spec.primaryView.archetype}\``;
  parts.push(meta);

  const notes = annotationLines(spec, options.maxAnnotations ?? 3);
  if (notes.length > 0) parts.push(notes.join('\n'));

  const fallback = fallbackSummary(spec, options.maxRows ?? 12);
  if (fallback !== '') {
    if (image) {
      parts.push(`<details>\n<summary>Details</summary>\n\n${fallback}\n\n</details>`);
    } else {
      parts.push(fallback);
    }
  }

  parts.push(FOOTER);
  return parts.join('\n\n') + '\n';
}
