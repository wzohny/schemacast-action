import { describe, expect, it, vi } from 'vitest';
import { postPrComment, type CommentClient, type IssueComment } from './github.js';

function mockClient(comments: IssueComment[] = [], failWith?: number) {
  const fail = () => {
    if (failWith)
      throw Object.assign(new Error('Resource not accessible by integration'), {
        status: failWith,
      });
  };
  const issues = {
    listComments: vi.fn(async () => {
      fail();
      return { data: comments };
    }),
    createComment: vi.fn(async () => {
      fail();
      return {};
    }),
    updateComment: vi.fn(async () => {
      fail();
      return {};
    }),
  };
  return { client: { rest: { issues } } as unknown as CommentClient, issues };
}

const log = () => ({ warning: vi.fn(), info: vi.fn() });
const target = { owner: 'o', repo: 'r', prNumber: 5 };
const body = '<!-- schemacast-action:perf -->\nhello';

describe('postPrComment', () => {
  it('sticky: creates a comment when none has the marker', async () => {
    const { client, issues } = mockClient([
      { id: 1, body: 'unrelated' },
      { id: 2, body: '<!-- schemacast-action:other -->' },
    ]);
    const out = await postPrComment(client, target, 'sticky', 'perf', body, log());
    expect(out).toBe('created');
    expect(issues.createComment).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      issue_number: 5,
      body,
    });
    expect(issues.updateComment).not.toHaveBeenCalled();
  });

  it('sticky: updates the existing comment with the same report marker', async () => {
    const { client, issues } = mockClient([
      { id: 9, body: '<!-- schemacast-action:perf -->\nold' },
    ]);
    const out = await postPrComment(client, target, 'sticky', 'perf', body, log());
    expect(out).toBe('updated');
    expect(issues.updateComment).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      comment_id: 9,
      body,
    });
    expect(issues.createComment).not.toHaveBeenCalled();
  });

  it('sticky: paginates comments directly without using a wrapper function', async () => {
    const { client, issues } = mockClient();
    const first = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: 'unrelated' }));
    issues.listComments.mockImplementation((async (p: { page?: number }) => ({
      data: p.page === 1 ? first : [{ id: 300, body: '<' + '!-- schemacast-action:perf -->' }],
    })) as never);
    const paginate = vi.fn(() => {
      throw new Error('paginate should not be called');
    });
    (client as { paginate?: unknown }).paginate = paginate;
    const out = await postPrComment(client, target, 'sticky', 'perf', body, log());
    expect(paginate).not.toHaveBeenCalled();
    expect(issues.listComments).toHaveBeenCalledTimes(2);
    expect(issues.listComments).toHaveBeenLastCalledWith({
      owner: 'o',
      repo: 'r',
      issue_number: 5,
      per_page: 100,
      page: 2,
    });
    expect(issues.updateComment).toHaveBeenCalledWith({
      owner: 'o',
      repo: 'r',
      comment_id: 300,
      body,
    });
    expect(out).toBe('updated');
  });

  it('sticky: works with the real Octokit pagination in an offline client', async () => {
    const github = await import('@actions/github');
    const requests: string[] = [];
    let created = '';
    const octokit = github.getOctokit('dummy-token', {
      request: {
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input instanceof Request ? input.url : input);
          const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
          requests.push(method + ' ' + url);
          if (method === 'GET') {
            return new Response('[]', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          created = String(init?.body ?? '');
          return new Response(JSON.stringify({ id: 1 }), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    });
    const l = log();
    const out = await postPrComment(
      octokit as unknown as CommentClient,
      target,
      'sticky',
      'perf',
      body,
      l,
    );
    expect(l.warning).not.toHaveBeenCalled();
    expect(out).toBe('created');
    expect(requests.some((r) => r.startsWith('POST '))).toBe(true);
    expect(created).toContain('schemacast-action:perf');
  });

  it('does not blame permissions for non-permission errors', async () => {
    const { client, issues } = mockClient();
    issues.listComments.mockRejectedValueOnce(new Error('unexpected failure'));
    const l = log();
    await postPrComment(client, target, 'sticky', 'perf', body, l);
    expect(l.warning.mock.calls[0]?.[0]).toContain('unexpected failure');
    expect(l.warning.mock.calls[0]?.[0]).not.toContain('read-only');
  });

  it('new: always creates a comment without listing', async () => {
    const { client, issues } = mockClient([{ id: 9, body: '<!-- schemacast-action:perf -->' }]);
    const out = await postPrComment(client, target, 'new', 'perf', body, log());
    expect(out).toBe('created');
    expect(issues.listComments).not.toHaveBeenCalled();
    expect(issues.createComment).toHaveBeenCalledTimes(1);
  });

  it('summary-only: never touches PR comments', async () => {
    const { client, issues } = mockClient();
    const out = await postPrComment(client, target, 'summary-only', 'perf', body, log());
    expect(out).toBe('skipped');
    expect(issues.createComment).not.toHaveBeenCalled();
  });

  it('skips when not on a pull request', async () => {
    const { client, issues } = mockClient();
    const out = await postPrComment(
      client,
      { ...target, prNumber: undefined },
      'sticky',
      'perf',
      body,
      log(),
    );
    expect(out).toBe('skipped');
    expect(issues.createComment).not.toHaveBeenCalled();
  });

  it('fork PR 403: warns and continues without throwing', async () => {
    const { client } = mockClient([], 403);
    const l = log();
    const out = await postPrComment(client, target, 'sticky', 'perf', body, l);
    expect(out).toBe('failed');
    expect(l.warning).toHaveBeenCalledTimes(1);
    expect(l.warning.mock.calls[0]?.[0]).toMatch(/forks/);
  });
});
