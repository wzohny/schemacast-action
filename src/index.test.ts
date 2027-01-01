import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run, type RunDeps } from './index.js';

function harness(
  values: Record<string, string>,
  prNumber: number | undefined = 4,
  writeStatus?: number,
) {
  const temp = mkdtempSync(join(tmpdir(), 'schemacast-run-'));
  process.env.RUNNER_TEMP = temp;
  const calls: string[] = [];
  const maybeFail = () => {
    if (writeStatus)
      throw Object.assign(new Error('Resource not accessible by integration'), {
        status: writeStatus,
      });
  };
  const git = {
    getRef: vi.fn(async () => {
      calls.push('getRef');
      throw Object.assign(new Error('Not Found'), { status: 404 });
    }),
    getCommit: vi.fn(),
    createBlob: vi.fn(async () => {
      calls.push('createBlob');
      maybeFail();
      return { data: { sha: 'b' } };
    }),
    createTree: vi.fn(async () => ({ data: { sha: 't' } })),
    createCommit: vi.fn(async () => ({ data: { sha: 'c0ffee' } })),
    createRef: vi.fn(async () => ({})),
    updateRef: vi.fn(async () => ({})),
  };
  const issues = {
    listComments: vi.fn(async () => ({ data: [] })),
    createComment: vi.fn(async () => {
      calls.push('createComment');
      maybeFail();
      return {};
    }),
    updateComment: vi.fn(async () => ({})),
  };
  const outputs: Record<string, string> = {};
  const summaries: string[] = [];
  const log = { warning: vi.fn(), info: vi.fn() };
  const deps: RunDeps = {
    readInput: (n) => values[n] ?? '',
    context: {
      owner: 'o',
      repo: 'r',
      prNumber: prNumber === 0 ? undefined : prNumber,
      runId: '99',
    },
    createClient: () => ({ rest: { git, issues } }) as never,
    writeSummary: async (md) => {
      summaries.push(md);
    },
    setOutput: (n, v) => {
      outputs[n] = v;
    },
    log,
    cwd: temp,
  };
  return { deps, git, issues, outputs, summaries, log, calls };
}

const before = JSON.stringify([
  { region: 'North', revenue: 100 },
  { region: 'South', revenue: 80 },
  { region: 'East', revenue: 60 },
]);
const after = JSON.stringify([
  { region: 'North', revenue: 130 },
  { region: 'South', revenue: 70 },
  { region: 'East', revenue: 60 },
]);

describe('run', () => {
  it('diff + orphan-branch + sticky: uploads SVGs, embeds picture, comments, sets outputs', async () => {
    const h = harness({ after, before, token: 'test-token-value', title: 'Revenue' });
    const res = await run(h.deps);
    expect(res.render.spec.diff?.status).toBe('aligned');
    expect(h.summaries).toHaveLength(1);
    expect(h.summaries[0]).toContain('<picture>');
    expect(h.summaries[0]).toContain(
      'https://raw.githubusercontent.com/o/r/c0ffee/pr-4/default-light.svg',
    );
    expect(h.issues.createComment).toHaveBeenCalledTimes(1);
    expect(h.outputs['archetype']).toBe(res.render.archetype);
    expect(h.outputs['diff-status']).toBe('aligned');
    expect(h.outputs['diff-changed']).toBe('2');
    expect(readFileSync(h.outputs['svg-light-path']!, 'utf8')).toContain('<svg');
    expect(readFileSync(h.outputs['svg-dark-path']!, 'utf8')).toContain('<svg');
    expect(h.outputs['summary']).toBe(h.summaries[0]);
  });

  it('svg-storage none: no repo writes, inline fallback table, single snapshot outputs empty diff', async () => {
    const h = harness({ after, token: 'test-token-value', 'svg-storage': 'none' });
    await run(h.deps);
    expect(h.git.getRef).not.toHaveBeenCalled();
    expect(h.summaries[0]).not.toContain('<img');
    expect(h.summaries[0]).toContain('| region | revenue |');
    expect(h.outputs['diff-status']).toBe('');
    expect(h.outputs['diff-added']).toBe('');
  });

  it('theme dark only: dark path set, light path empty, single img', async () => {
    const h = harness({ after, token: 'test-token-value', theme: 'dark' });
    await run(h.deps);
    expect(h.outputs['svg-light-path']).toBe('');
    expect(h.outputs['svg-dark-path']).toMatch(/default-dark\.svg$/);
    expect(h.summaries[0]).toContain('<img alt="Schemacast visual"');
    expect(h.summaries[0]).not.toContain('<picture>');
  });

  it('summary-only: writes summary but no PR comment', async () => {
    const h = harness({ after, token: 'test-token-value', 'comment-mode': 'summary-only' });
    await run(h.deps);
    expect(h.summaries).toHaveLength(1);
    expect(h.issues.createComment).not.toHaveBeenCalled();
  });

  it('non-PR run stores SVGs under run-<id>', async () => {
    const h = harness({ after, token: 'test-token-value' }, 0);
    await run(h.deps);
    expect(h.summaries[0]).toContain('/c0ffee/run-99/default-light.svg');
    expect(h.issues.createComment).not.toHaveBeenCalled();
  });

  it('read-only token (fork PR): falls back to Markdown-only and does not throw', async () => {
    const h = harness({ after, before, token: 'test-token-value' }, 4, 403);
    await expect(run(h.deps)).resolves.toBeDefined();
    expect(h.summaries[0]).not.toContain('<img');
    expect(h.summaries[0]).toContain('Diff: +0 added');
    expect(h.log.warning).toHaveBeenCalled();
  });

  it('propagates input errors', async () => {
    const h = harness({ after: 'nope.json' });
    await expect(run(h.deps)).rejects.toThrow(/after must be a path/);
  });
});
