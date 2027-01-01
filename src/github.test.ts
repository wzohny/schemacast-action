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

  it('sticky: uses paginate when available', async () => {
    const { client, issues } = mockClient();
    const paginate = vi.fn(async () => [{ id: 3, body: '<!-- schemacast-action:perf -->' }]);
    (client as { paginate?: unknown }).paginate = paginate;
    const out = await postPrComment(client, target, 'sticky', 'perf', body, log());
    expect(paginate).toHaveBeenCalled();
    expect(issues.listComments).not.toHaveBeenCalled();
    expect(out).toBe('updated');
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
