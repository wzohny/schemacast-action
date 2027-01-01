import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputs, sanitizeReportId } from './inputs.js';

const dir = mkdtempSync(join(tmpdir(), 'schemacast-inputs-'));
writeFileSync(join(dir, 'after.json'), JSON.stringify([{ a: 1 }]));
writeFileSync(join(dir, 'before.json'), JSON.stringify([{ a: 0 }]));
writeFileSync(join(dir, 'bad.json'), '{ nope');

function reader(values: Record<string, string>) {
  return (name: string) => values[name] ?? '';
}

describe('parseInputs', () => {
  it('reads after from a relative file path and applies defaults', () => {
    const inputs = parseInputs(reader({ after: 'after.json' }), { cwd: dir });
    expect(inputs.after).toEqual([{ a: 1 }]);
    expect(inputs.hasBefore).toBe(false);
    expect(inputs.before).toBeUndefined();
    expect(inputs.theme).toBe('auto');
    expect(inputs.width).toBe(720);
    expect(inputs.height).toBe(420);
    expect(inputs.commentMode).toBe('sticky');
    expect(inputs.reportId).toBe('default');
    expect(inputs.svgStorage).toBe('orphan-branch');
    expect(inputs.svgBranch).toBe('schemacast-reports');
  });

  it('reads before from a file path', () => {
    const inputs = parseInputs(reader({ after: 'after.json', before: 'before.json' }), {
      cwd: dir,
    });
    expect(inputs.before).toEqual([{ a: 0 }]);
    expect(inputs.hasBefore).toBe(true);
  });

  it('parses inline JSON for after and before', () => {
    const inputs = parseInputs(
      reader({ after: '{"revenue": 12}', before: '[{"x":1}]', 'key-field': 'id', title: ' T ' }),
      { cwd: dir },
    );
    expect(inputs.after).toEqual({ revenue: 12 });
    expect(inputs.before).toEqual([{ x: 1 }]);
    expect(inputs.keyField).toBe('id');
    expect(inputs.title).toBe('T');
  });

  it('accepts absolute file paths', () => {
    const inputs = parseInputs(reader({ after: join(dir, 'after.json') }), { cwd: '/nonexistent' });
    expect(inputs.after).toEqual([{ a: 1 }]);
  });

  it('fails when after is missing', () => {
    expect(() => parseInputs(reader({}), { cwd: dir })).toThrow(/after is required/);
  });

  it('fails when a referenced file is missing', () => {
    expect(() => parseInputs(reader({ after: 'missing.json' }), { cwd: dir })).toThrow(
      /after must be a path to an existing JSON file/,
    );
  });

  it('names the offending input for invalid JSON files', () => {
    expect(() => parseInputs(reader({ after: 'bad.json' }), { cwd: dir })).toThrow(
      /after must be valid JSON/,
    );
    expect(() =>
      parseInputs(reader({ after: 'after.json', before: 'bad.json' }), { cwd: dir }),
    ).toThrow(/before must be valid JSON/);
  });

  it('names before for malformed inline JSON', () => {
    expect(() => parseInputs(reader({ after: '{}', before: '{bad' }), { cwd: dir })).toThrow(
      /before must be valid JSON \(inline JSON\)/,
    );
  });

  it.each([
    ['theme', 'sepia'],
    ['comment-mode', 'loud'],
    ['svg-storage', 'gist'],
  ])('rejects invalid %s', (name, value) => {
    expect(() => parseInputs(reader({ after: '{}', [name]: value }), { cwd: dir })).toThrow(
      new RegExp(`${name} must be one of`),
    );
  });

  it.each(['0', '-5', 'abc', '12.5'])('rejects invalid width/height %s', (value) => {
    expect(() => parseInputs(reader({ after: '{}', width: value }), { cwd: dir })).toThrow(
      /width must be a positive integer/,
    );
    expect(() => parseInputs(reader({ after: '{}', height: value }), { cwd: dir })).toThrow(
      /height must be a positive integer/,
    );
  });

  it('accepts valid enums case-insensitively and custom sizes', () => {
    const inputs = parseInputs(
      reader({
        after: '{}',
        theme: 'Dark',
        'comment-mode': 'Summary-Only',
        'svg-storage': 'none',
        width: '900',
        height: '300',
      }),
      { cwd: dir },
    );
    expect(inputs.theme).toBe('dark');
    expect(inputs.commentMode).toBe('summary-only');
    expect(inputs.svgStorage).toBe('none');
    expect(inputs.width).toBe(900);
    expect(inputs.height).toBe(300);
  });

  it('sanitizes report-id', () => {
    expect(sanitizeReportId('Bundle Size / main')).toBe('Bundle-Size-main');
    expect(sanitizeReportId('../../etc')).toBe('etc');
    expect(sanitizeReportId('')).toBe('default');
    expect(() => sanitizeReportId('///')).toThrow(/report-id/);
    const inputs = parseInputs(reader({ after: '{}', 'report-id': 'perf report' }), { cwd: dir });
    expect(inputs.reportId).toBe('perf-report');
  });

  it('rejects invalid svg-branch names', () => {
    expect(() =>
      parseInputs(reader({ after: '{}', 'svg-branch': 'bad branch' }), { cwd: dir }),
    ).toThrow(/svg-branch/);
    expect(() =>
      parseInputs(reader({ after: '{}', 'svg-branch': 'a/../b' }), { cwd: dir }),
    ).toThrow(/svg-branch/);
  });
});
