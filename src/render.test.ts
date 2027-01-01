import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputs } from './inputs.js';
import { renderReport } from './render.js';

const dir = mkdtempSync(join(tmpdir(), 'schemacast-render-'));
const rows = (mult: number) => [
  { region: 'North', revenue: 120 * mult },
  { region: 'South', revenue: 80 * mult },
  { region: 'East', revenue: 95 * mult },
];

function inputs(values: Record<string, string>) {
  return parseInputs((n) => values[n] ?? '', { cwd: dir });
}

describe('renderReport', () => {
  it('casts a single snapshot and writes light + dark SVGs for theme auto', () => {
    const out = mkdtempSync(join(dir, 'auto-'));
    const r = renderReport(inputs({ after: JSON.stringify(rows(1)) }), { outDir: out });
    expect(r.spec.diff).toBeUndefined();
    expect(r.archetype).toBe(r.spec.primaryView.archetype);
    expect(r.lightPath && existsSync(r.lightPath)).toBe(true);
    expect(r.darkPath && existsSync(r.darkPath)).toBe(true);
    const light = readFileSync(r.lightPath!, 'utf8');
    const dark = readFileSync(r.darkPath!, 'utf8');
    expect(light.startsWith('<svg')).toBe(true);
    expect(light).toContain('width="720"');
    expect(light).toContain('height="420"');
    expect(light).not.toBe(dark);
  });

  it('uses castDiff when before is provided', () => {
    const out = mkdtempSync(join(dir, 'diff-'));
    const r = renderReport(
      inputs({
        before: JSON.stringify(rows(1)),
        after: JSON.stringify(rows(2)),
        'key-field': 'region',
      }),
      { outDir: out },
    );
    expect(r.spec.diff).toBeDefined();
    expect(r.spec.diff?.status).toBe('aligned');
    expect(r.spec.diff?.summary.changed).toBe(3);
  });

  it('writes only the chosen theme', () => {
    const outDark = mkdtempSync(join(dir, 'dark-'));
    const dark = renderReport(inputs({ after: '{"a":1,"b":2}', theme: 'dark' }), {
      outDir: outDark,
    });
    expect(dark.lightSvg).toBeUndefined();
    expect(dark.lightPath).toBeUndefined();
    expect(dark.darkPath && existsSync(dark.darkPath)).toBe(true);

    const outLight = mkdtempSync(join(dir, 'light-'));
    const light = renderReport(inputs({ after: '{"a":1,"b":2}', theme: 'light' }), {
      outDir: outLight,
    });
    expect(light.darkSvg).toBeUndefined();
    expect(light.lightPath && existsSync(light.lightPath)).toBe(true);
  });

  it('honors width, height, title and report-id in file names', () => {
    const out = mkdtempSync(join(dir, 'size-'));
    const r = renderReport(
      inputs({
        after: '{"a":1,"b":2}',
        width: '500',
        height: '250',
        title: 'My Report',
        'report-id': 'perf',
      }),
      { outDir: out },
    );
    expect(r.lightPath).toBe(join(out, 'perf-light.svg'));
    expect(r.lightSvg).toContain('width="500"');
    expect(r.lightSvg).toContain('height="250"');
    expect(r.lightSvg).toContain('My Report');
  });
});
