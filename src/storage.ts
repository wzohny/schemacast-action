export interface SvgAsset {
  /** File name suffix, e.g. 'light' or 'dark'. */
  variant: 'light' | 'dark';
  content: string;
}

export interface UploadRequest {
  owner: string;
  repo: string;
  branch: string;
  /** Directory segment, e.g. 'pr-12' or 'run-345'. */
  scope: string;
  reportId: string;
  assets: SvgAsset[];
  message: string;
}

export interface UploadResult {
  lightUrl?: string;
  darkUrl?: string;
  commitSha?: string;
  paths: string[];
}

/** Minimal logger so storage can be tested without @actions/core. */
export interface Logger {
  warning(message: string): void;
  info(message: string): void;
}

/** Structural subset of the Octokit client used here (keeps tests mockable). */
export interface GitDataClient {
  rest: {
    git: {
      getRef(params: { owner: string; repo: string; ref: string }): Promise<{
        data: { object: { sha: string } };
      }>;
      getCommit(params: { owner: string; repo: string; commit_sha: string }): Promise<{
        data: { tree: { sha: string } };
      }>;
      createBlob(params: {
        owner: string;
        repo: string;
        content: string;
        encoding: 'utf-8' | 'base64';
      }): Promise<{ data: { sha: string } }>;
      createTree(params: {
        owner: string;
        repo: string;
        base_tree?: string;
        tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[];
      }): Promise<{ data: { sha: string } }>;
      createCommit(params: {
        owner: string;
        repo: string;
        message: string;
        tree: string;
        parents: string[];
      }): Promise<{ data: { sha: string } }>;
      createRef(params: {
        owner: string;
        repo: string;
        ref: string;
        sha: string;
      }): Promise<unknown>;
      updateRef(params: {
        owner: string;
        repo: string;
        ref: string;
        sha: string;
        force?: boolean;
      }): Promise<unknown>;
    };
  };
}

export function errorStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const s = (err as { status: unknown }).status;
    return typeof s === 'number' ? s : undefined;
  }
  return undefined;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function rawUrl(owner: string, repo: string, sha: string, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${encodedPath}`;
}

const MAX_ATTEMPTS = 4;

/**
 * Commits SVG assets to an orphan branch through the Git Data API and returns
 * commit-SHA-pinned raw URLs. Never throws for permission problems: returns empty
 * URLs (Markdown-only fallback) and logs a warning instead.
 */
export async function uploadSvgsToOrphanBranch(
  client: GitDataClient,
  req: UploadRequest,
  log: Logger,
): Promise<UploadResult> {
  if (req.assets.length === 0) return { paths: [] };
  const { owner, repo, branch } = req;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      let headSha: string | undefined;
      let baseTree: string | undefined;
      try {
        const ref = await client.rest.git.getRef({ owner, repo, ref: `heads/${branch}` });
        headSha = ref.data.object.sha;
        const commit = await client.rest.git.getCommit({ owner, repo, commit_sha: headSha });
        baseTree = commit.data.tree.sha;
      } catch (err) {
        if (errorStatus(err) !== 404) throw err;
        headSha = undefined;
      }

      const entries: {
        path: string;
        mode: '100644';
        type: 'blob';
        sha: string;
        variant: 'light' | 'dark';
      }[] = [];
      for (const asset of req.assets) {
        const blob = await client.rest.git.createBlob({
          owner,
          repo,
          content: asset.content,
          encoding: 'utf-8',
        });
        entries.push({
          path: `${req.scope}/${req.reportId}-${asset.variant}.svg`,
          mode: '100644',
          type: 'blob',
          sha: blob.data.sha,
          variant: asset.variant,
        });
      }

      const tree = await client.rest.git.createTree({
        owner,
        repo,
        ...(baseTree ? { base_tree: baseTree } : {}),
        tree: entries.map(({ path, mode, type, sha }) => ({ path, mode, type, sha })),
      });

      const commit = await client.rest.git.createCommit({
        owner,
        repo,
        message: req.message,
        tree: tree.data.sha,
        parents: headSha ? [headSha] : [],
      });
      const commitSha = commit.data.sha;

      if (headSha) {
        await client.rest.git.updateRef({
          owner,
          repo,
          ref: `heads/${branch}`,
          sha: commitSha,
          force: false,
        });
      } else {
        await client.rest.git.createRef({
          owner,
          repo,
          ref: `refs/heads/${branch}`,
          sha: commitSha,
        });
      }

      const result: UploadResult = { commitSha, paths: entries.map((e) => e.path) };
      for (const e of entries) {
        const url = rawUrl(owner, repo, commitSha, e.path);
        if (e.variant === 'light') result.lightUrl = url;
        else result.darkUrl = url;
      }
      log.info(`Uploaded ${entries.length} SVG(s) to ${branch}@${commitSha.slice(0, 7)}.`);
      return result;
    } catch (err) {
      const status = errorStatus(err);
      // Concurrent writers to the same branch: retry on non-fast-forward / ref conflicts.
      if ((status === 409 || status === 422) && attempt < MAX_ATTEMPTS) {
        log.info(
          `SVG branch ${branch} was updated concurrently; retrying (${attempt}/${MAX_ATTEMPTS - 1}).`,
        );
        continue;
      }
      if (status === 403 || status === 404 || status === 401) {
        log.warning(
          `Could not write SVGs to branch "${branch}" (HTTP ${status}: ${errorMessage(err)}). ` +
            'This usually means the token lacks "contents: write" (for example on pull requests from forks). ' +
            'Falling back to a Markdown-only summary.',
        );
        return { paths: [] };
      }
      log.warning(
        `Could not upload SVGs to branch "${branch}" (${status ? `HTTP ${status}: ` : ''}${errorMessage(err)}). ` +
          'Falling back to a Markdown-only summary.',
      );
      return { paths: [] };
    }
  }
  return { paths: [] };
}
