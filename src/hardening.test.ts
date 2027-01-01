import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cast, castDiff } from '@schemacast/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run, type RunDeps } from './index.js';
import { sanitizeReportId } from './inputs.js';
import { buildMarkdown, escapeCell, stickyMarker } from './markdown.js';
import { redactJson, redactToken } from './redact.js';

const dir = mkdtempSync(join(tmpdir(), 'schemacast-hardening-'));
const previousTemp = process.env.RUNNER_TEMP;
beforeAll(() => {
  process.env.RUNNER_TEMP = dir;
});
afterAll(() => {
  if (previousTemp === undefined) delete process.env.RUNNER_TEMP;
  else process.env.RUNNER_TEMP = previousTemp;
  rmSync(dir, { recursive: true, force: true });
});

const TOKEN = 'dummy-secret-token-123456';
const LIGHT = 'https://example.com/light.svg';
const DARK = 'https://example.com/dark.svg';

function harness(values: Record<string, string>, failure?: 'none' | 'api' | 'client' | 'summary') {
  const captured: unknown[] = [];
  const uploaded: string[] = [];
  const outputs: Record<string, string> = {};
  const comments: string[] = [];
  const summaries: string[] = [];
  const apiError = () => Object.assign(new Error('request failed for ' + TOKEN), { status: 403 });
  const git = {
    getRef: async () => {
      throw Object.assign(new Error('Not Found'), { status: 404 });
    },
    getCommit: async () => ({ data: { tree: { sha: 't' } } }),
    createBlob: async (p: { content: string }) => {
      if (failure === 'api') throw apiError();
      uploaded.push(p.content);
      return { data: { sha: 'b' } };
    },
    createTree: async () => ({ data: { sha: 't' } }),
    createCommit: async (p: { message: string }) => {
      captured.push(p.message);
      return { data: { sha: 'c' } };
    },
    createRef: async () => ({}),
    updateRef: async () => ({}),
  };
  const issues = {
    listComments: async () => ({ data: [] }),
    createComment: async (p: { body: string }) => {
      if (failure === 'api') throw apiError();
      comments.push(p.body);
      return {};
    },
    updateComment: async () => ({}),
  };
  const deps: RunDeps = {
    readInput: (n) => ({ token: TOKEN, ...values })[n] ?? '',
    context: { owner: 'o', repo: 'r', prNumber: 1, runId: '1' },
    createClient: () => {
      if (failure === 'client') throw new Error('invalid token ' + TOKEN);
      return { rest: { git, issues } } as never;
    },
    writeSummary: async (md) => {
      if (failure === 'summary') throw new Error('summary failed ' + TOKEN);
      summaries.push(md);
    },
    setOutput: (n, v) => {
      outputs[n] = v;
    },
    log: {
      warning: (m) => {
        captured.push(m);
      },
      info: (m) => {
        captured.push(m);
      },
    },
    cwd: dir,
  };
  return { deps, captured, uploaded, outputs, comments, summaries };
}

describe('HTML and Markdown escaping', () => {
  const payload = "\"><script>alert(1)</script><img src=x onerror='x'>" + '<!' + '-- -->';

  it('escapes malicious titles in alt text and headings for auto theme', () => {
    const md = buildMarkdown(cast({ revenue: 1, orders: 2 }), {
      reportId: 'default',
      title: payload,
      lightUrl: LIGHT,
      darkUrl: DARK,
    });
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('<img src=x');
    expect(md).toContain('alt="&quot;&gt;&lt;script&gt;');
    expect(md).toContain('&#39;x&#39;');
    expect(md.match(/<img /g)).toHaveLength(1);
    expect(md.match(/<source /g)).toHaveLength(2);
  });

  it('escapes malicious alt text for a single image', () => {
    const md = buildMarkdown(cast({ revenue: 1 }), {
      reportId: 'default',
      title: payload,
      darkUrl: DARK,
    });
    expect(md).not.toContain('<script>');
    expect(md.match(/<img /g)).toHaveLength(1);
  });

  it('escapes image URLs and rejects non-HTTPS URLs', () => {
    const url = 'https://example.com/a.svg?x=1&y=2"><script>alert(1)</script>';
    const md = buildMarkdown(cast({ a: 1 }), {
      reportId: 'default',
      lightUrl: url,
      darkUrl: url,
    });
    expect(md).not.toContain('<script>');
    expect(md).toContain('srcset="https://example.com/a.svg?x=1&amp;y=2&quot;&gt;&lt;script&gt;');
    expect(md).toContain('src="https://example.com/a.svg?x=1&amp;y=2&quot;&gt;');

    for (const bad of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg>',
      'http://example.com/a.svg',
    ]) {
      const fallback = buildMarkdown(cast({ a: 1 }), { reportId: 'default', lightUrl: bad });
      expect(fallback).not.toContain('<img');
      expect(fallback).not.toContain(bad);
    }
  });

  it('prevents report-id from breaking out of the sticky comment marker', () => {
    const input = 'x --><script>alert(1)</script>' + '<!' + '--';
    const marker = stickyMarker(input);
    expect(marker).toBe('<!' + '-- schemacast-action:' + sanitizeReportId(input) + ' -->');
    expect(marker).toMatch(/^<!-- schemacast-action:[A-Za-z0-9._-]+ -->$/);
    const md = buildMarkdown(cast({ a: 1 }), { reportId: input });
    expect(md.split('\n')[0]).toBe(marker);
    expect(md.split('<!' + '--')).toHaveLength(2);
  });

  it('escapes untrusted data and annotations in the summary', () => {
    const spec = cast([
      { name: payload, value: 1 },
      { name: '![track](https://example.com/p.png) @someone', value: 2 },
    ]);
    spec.annotations = [
      { id: '1', rule: 'iqr_outlier', severity: 'high', label: payload, target: {} },
    ];
    for (const opts of [
      { reportId: 'default' },
      { reportId: 'default', lightUrl: LIGHT, darkUrl: DARK },
    ]) {
      const md = buildMarkdown(spec, opts);
      expect(md).not.toContain('<script>');
      expect(md).not.toContain('<img src=x');
      expect(md).toContain('\\!\\[track\\]');
      expect(md).not.toContain('@someone');
      expect(md.split('<!' + '--')).toHaveLength(2);
    }

    const diff = castDiff([{ id: payload, value: 1 }], [{ id: payload, value: 2 }], {
      keyField: 'id',
    });
    expect(buildMarkdown(diff, { reportId: 'default' })).not.toContain('<script>');
  });

  it('truncates very long cell values', () => {
    const out = escapeCell('a'.repeat(2000));
    expect(out.length).toBe(500);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('token protection', () => {
  it('never exposes the token in logs, summaries, comments, outputs, or SVG files', async () => {
    const h = harness({
      after: JSON.stringify([
        { name: 'one', note: TOKEN, value: 1 },
        { name: 'two', note: 'safe', value: 2 },
      ]),
      before: JSON.stringify([
        { name: 'one', note: 'old', value: 1 },
        { name: 'two', note: TOKEN, value: 2 },
      ]),
      title: 'Report ' + TOKEN,
      'report-id': 'r-' + TOKEN,
    });
    await run(h.deps);
    expect(h.uploaded).toHaveLength(2);
    expect(h.comments).toHaveLength(1);
    const local = [h.outputs['svg-light-path']!, h.outputs['svg-dark-path']!].map((file) =>
      readFileSync(file, 'utf8'),
    );
    const all = JSON.stringify([h.captured, h.uploaded, h.outputs, h.comments, h.summaries, local]);
    expect(all).not.toContain(TOKEN);
    expect(h.comments[0]).toContain('REDACTED');
    expect(h.uploaded[0]).toContain('[REDACTED]');
  });

  it('redacts the token from API error warnings', async () => {
    const h = harness({ after: '{"revenue":1,"orders":2}' }, 'api');
    await run(h.deps);
    const logs = h.captured.join('\n');
    expect(logs).not.toContain(TOKEN);
    expect(logs).toContain('[REDACTED]');
  });

  it.each(['client', 'summary'] as const)(
    'redacts the token from fatal %s errors',
    async (failure) => {
      const h = harness({ after: '{"revenue":1,"orders":2}' }, failure);
      let caught: unknown;
      try {
        await run(h.deps);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).not.toContain(TOKEN);
      expect((caught as Error).message).toContain('[REDACTED]');
      expect((caught as Error).cause).toBeUndefined();
    },
  );

  it('redacts the token from input validation errors', async () => {
    const h = harness({ after: '{}', theme: TOKEN });
    await expect(run(h.deps)).rejects.toThrow(/\[REDACTED\]/);
    await expect(run(h.deps)).rejects.not.toThrow(TOKEN);
  });

  it('redacts escaped token forms and object keys', () => {
    const token = 'abc&<def>';
    expect(redactToken('x abc&amp;&lt;def&gt; y', token)).toBe('x [REDACTED] y');
    expect(redactJson({ [TOKEN]: [TOKEN, 1, null] }, TOKEN)).toEqual({
      '[REDACTED]': ['[REDACTED]', 1, null],
    });
    expect(redactToken('unchanged', '')).toBe('unchanged');
  });
});
