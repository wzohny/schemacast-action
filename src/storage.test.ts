import { describe, expect, it, vi } from 'vitest';
import {
  rawUrl,
  uploadSvgsToOrphanBranch,
  type GitDataClient,
  type UploadRequest,
} from './storage.js';

function httpError(status: number, message = `HTTP ${status}`) {
  return Object.assign(new Error(message), { status });
}

interface MockOptions {
  branchExists?: boolean;
  failUpdateWith?: number[];
  failGetRefWith?: number;
}

function mockClient(opts: MockOptions = {}) {
  let blobN = 0;
  let commitN = 0;
  const updateFailures = [...(opts.failUpdateWith ?? [])];
  const git = {
    getRef: vi.fn(async () => {
      if (opts.failGetRefWith) throw httpError(opts.failGetRefWith);
      if (!opts.branchExists) throw httpError(404, 'Not Found');
      return { data: { object: { sha: 'head-sha' } } };
    }),
    getCommit: vi.fn(async () => ({ data: { tree: { sha: 'base-tree' } } })),
    createBlob: vi.fn(async () => ({ data: { sha: `blob-${++blobN}` } })),
    createTree: vi.fn(async () => ({ data: { sha: 'tree-sha' } })),
    createCommit: vi.fn(async () => ({ data: { sha: `commit-${++commitN}` } })),
    createRef: vi.fn(async () => ({})),
    updateRef: vi.fn(async () => {
      const s = updateFailures.shift();
      if (s) throw httpError(s, 'Update is not a fast forward');
      return {};
    }),
  };
  return { client: { rest: { git } } as unknown as GitDataClient, git };
}

const log = { warning: vi.fn(), info: vi.fn() };

const req: UploadRequest = {
  owner: 'wzohny',
  repo: 'demo',
  branch: 'schemacast-reports',
  scope: 'pr-7',
  reportId: 'perf',
  assets: [
    { variant: 'light', content: '<svg id="l"/>' },
    { variant: 'dark', content: '<svg id="d"/>' },
  ],
  message: 'schemacast: pr-7/perf [skip ci]',
};

describe('uploadSvgsToOrphanBranch', () => {
  it('creates an orphan branch on first use (parents: []) and returns SHA-pinned raw URLs', () => {
    const { client, git } = mockClient({ branchExists: false });
    return uploadSvgsToOrphanBranch(client, req, log).then((res) => {
      expect(git.getRef).toHaveBeenCalledWith({
        owner: 'wzohny',
        repo: 'demo',
        ref: 'heads/schemacast-reports',
      });
      expect(git.createBlob).toHaveBeenCalledTimes(2);
      expect(git.createBlob).toHaveBeenCalledWith(
        expect.objectContaining({ encoding: 'utf-8', content: '<svg id="l"/>' }),
      );
      expect(git.createTree).toHaveBeenCalledWith(
        expect.objectContaining({
          tree: [
            { path: 'pr-7/perf-light.svg', mode: '100644', type: 'blob', sha: 'blob-1' },
            { path: 'pr-7/perf-dark.svg', mode: '100644', type: 'blob', sha: 'blob-2' },
          ],
        }),
      );
      expect(
        (git.createTree.mock.calls as unknown as [Record<string, unknown>[]][])[0]![0],
      ).not.toHaveProperty('base_tree');
      expect(git.createCommit).toHaveBeenCalledWith(expect.objectContaining({ parents: [] }));
      expect(git.createRef).toHaveBeenCalledWith({
        owner: 'wzohny',
        repo: 'demo',
        ref: 'refs/heads/schemacast-reports',
        sha: 'commit-1',
      });
      expect(git.updateRef).not.toHaveBeenCalled();
      expect(res.lightUrl).toBe(
        'https://raw.githubusercontent.com/wzohny/demo/commit-1/pr-7/perf-light.svg',
      );
      expect(res.darkUrl).toBe(
        'https://raw.githubusercontent.com/wzohny/demo/commit-1/pr-7/perf-dark.svg',
      );
    });
  });

  it('updates an existing branch on top of its head commit and base tree', async () => {
    const { client, git } = mockClient({ branchExists: true });
    const res = await uploadSvgsToOrphanBranch(client, { ...req, assets: [req.assets[1]!] }, log);
    expect(git.getCommit).toHaveBeenCalledWith({
      owner: 'wzohny',
      repo: 'demo',
      commit_sha: 'head-sha',
    });
    expect(git.createTree).toHaveBeenCalledWith(
      expect.objectContaining({ base_tree: 'base-tree' }),
    );
    expect(git.createCommit).toHaveBeenCalledWith(
      expect.objectContaining({ parents: ['head-sha'] }),
    );
    expect(git.updateRef).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'heads/schemacast-reports', sha: 'commit-1', force: false }),
    );
    expect(git.createRef).not.toHaveBeenCalled();
    expect(res.darkUrl).toBe(rawUrl('wzohny', 'demo', 'commit-1', 'pr-7/perf-dark.svg'));
    expect(res.lightUrl).toBeUndefined();
  });

  it('retries when the branch is updated concurrently', async () => {
    const { client, git } = mockClient({ branchExists: true, failUpdateWith: [422] });
    const res = await uploadSvgsToOrphanBranch(client, req, log);
    expect(git.updateRef).toHaveBeenCalledTimes(2);
    expect(res.commitSha).toBe('commit-2');
  });

  it.each([403, 404])('falls back gracefully on HTTP %s write failures', async (status) => {
    const warn = vi.fn();
    const { client, git } = mockClient({ branchExists: true });
    git.createBlob.mockRejectedValueOnce(
      httpError(status, 'Resource not accessible by integration'),
    );
    const res = await uploadSvgsToOrphanBranch(client, req, { warning: warn, info: vi.fn() });
    expect(res).toEqual({ paths: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/contents: write/);
    expect(warn.mock.calls[0]?.[0]).toMatch(/Markdown-only/);
  });

  it('falls back gracefully when reading the ref is forbidden (403)', async () => {
    const warn = vi.fn();
    const { client } = mockClient({ failGetRefWith: 403 });
    const res = await uploadSvgsToOrphanBranch(client, req, { warning: warn, info: vi.fn() });
    expect(res).toEqual({ paths: [] });
    expect(warn).toHaveBeenCalled();
  });

  it('does nothing when there are no assets', async () => {
    const { client, git } = mockClient();
    const res = await uploadSvgsToOrphanBranch(client, { ...req, assets: [] }, log);
    expect(res).toEqual({ paths: [] });
    expect(git.getRef).not.toHaveBeenCalled();
  });
});
