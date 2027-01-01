import { stickyMarker } from './markdown.js';
import { errorStatus, type Logger } from './storage.js';
import type { CommentMode } from './inputs.js';

export interface IssueComment {
  id: number;
  body?: string | null;
}

export interface CommentClient {
  rest: {
    issues: {
      listComments(params: {
        owner: string;
        repo: string;
        issue_number: number;
        per_page?: number;
        page?: number;
      }): Promise<{ data: IssueComment[] }>;
      createComment(params: {
        owner: string;
        repo: string;
        issue_number: number;
        body: string;
      }): Promise<unknown>;
      updateComment(params: {
        owner: string;
        repo: string;
        comment_id: number;
        body: string;
      }): Promise<unknown>;
    };
  };
  paginate?<T>(
    fn: (params: {
      owner: string;
      repo: string;
      issue_number: number;
      per_page?: number;
      page?: number;
    }) => Promise<{ data: T[] }>,
    params: { owner: string; repo: string; issue_number: number; per_page?: number },
  ): Promise<T[]>;
}

export interface CommentTarget {
  owner: string;
  repo: string;
  prNumber: number | undefined;
}

export type CommentOutcome = 'created' | 'updated' | 'skipped' | 'failed';

async function listAllComments(
  client: CommentClient,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<IssueComment[]> {
  const params = { owner, repo, issue_number: prNumber, per_page: 100 };
  if (client.paginate) {
    return client.paginate<IssueComment>((p) => client.rest.issues.listComments(p), params);
  }
  const all: IssueComment[] = [];
  for (let page = 1; page <= 50; page++) {
    const res = await client.rest.issues.listComments({ ...params, page });
    all.push(...res.data);
    if (res.data.length < 100) break;
  }
  return all;
}

/** Posts or updates the PR comment according to comment-mode. Never throws. */
export async function postPrComment(
  client: CommentClient,
  target: CommentTarget,
  mode: CommentMode,
  reportId: string,
  body: string,
  log: Logger,
): Promise<CommentOutcome> {
  if (mode === 'summary-only') return 'skipped';
  if (target.prNumber === undefined) {
    log.info('Not a pull request event; PR comment skipped (Job Summary written).');
    return 'skipped';
  }
  const { owner, repo, prNumber } = target;
  try {
    if (mode === 'sticky') {
      const marker = stickyMarker(reportId);
      const comments = await listAllComments(client, owner, repo, prNumber);
      const existing = comments.find(
        (c) => typeof c.body === 'string' && c.body.startsWith(marker),
      );
      if (existing) {
        await client.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
        log.info(`Updated sticky comment #${existing.id} on PR #${prNumber}.`);
        return 'updated';
      }
    }
    await client.rest.issues.createComment({ owner, repo, issue_number: prNumber, body });
    log.info(`Created comment on PR #${prNumber}.`);
    return 'created';
  } catch (err) {
    const status = errorStatus(err);
    const detail = err instanceof Error ? err.message : String(err);
    log.warning(
      `Could not post the PR comment on #${prNumber}${status ? ` (HTTP ${status})` : ''}: ${detail}. ` +
        'This usually means the token is read-only (for example on pull requests from forks). ' +
        'The Job Summary still contains the report.',
    );
    return 'failed';
  }
}
