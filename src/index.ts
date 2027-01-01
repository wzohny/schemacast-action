import * as core from '@actions/core';
import * as github from '@actions/github';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseInputs, sanitizeReportId, type ActionInputs } from './inputs.js';
import { renderReport, type RenderResult } from './render.js';
import { buildMarkdown } from './markdown.js';
import {
  uploadSvgsToOrphanBranch,
  type GitDataClient,
  type Logger,
  type SvgAsset,
  type UploadResult,
} from './storage.js';
import { postPrComment, type CommentClient } from './github.js';
import { redactJson, redactToken } from './redact.js';

export interface RunContext {
  owner: string;
  repo: string;
  prNumber: number | undefined;
  runId: string | undefined;
}

export interface RunDeps {
  readInput: (name: string) => string;
  context: RunContext;
  createClient: (token: string) => GitDataClient & CommentClient;
  writeSummary: (markdown: string) => Promise<void>;
  setOutput: (name: string, value: string) => void;
  log: Logger;
  cwd?: string;
}

export interface RunResult {
  inputs: ActionInputs;
  render: RenderResult;
  markdown: string;
  upload: UploadResult;
}

function scopeFor(ctx: RunContext): string {
  if (ctx.prNumber !== undefined) return `pr-${ctx.prNumber}`;
  if (ctx.runId) return `run-${ctx.runId}`;
  return 'runs';
}

export async function run(deps: RunDeps): Promise<RunResult> {
  const token = deps.readInput('token').trim();
  if (token === '') return runAction(deps);
  const red = (text: string): string => redactToken(text, token);
  const safeDeps: RunDeps = {
    ...deps,
    log: {
      warning: (m) => deps.log.warning(red(m)),
      info: (m) => deps.log.info(red(m)),
    },
    writeSummary: (m) => deps.writeSummary(red(m)),
    setOutput: (name, value) => deps.setOutput(name, red(value)),
  };
  try {
    return await runAction(safeDeps);
  } catch (err) {
    // Drop the original cause: it may contain the token.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(red(err instanceof Error ? err.message : String(err)));
  }
}

async function runAction(deps: RunDeps): Promise<RunResult> {
  const inputs = parseInputs(deps.readInput, deps.cwd ? { cwd: deps.cwd } : {});
  const red = (text: string): string => redactToken(text, inputs.token);
  if (inputs.token !== '') {
    inputs.after = redactJson(inputs.after, inputs.token);
    if (inputs.hasBefore) inputs.before = redactJson(inputs.before, inputs.token);
    if (inputs.title !== undefined) inputs.title = red(inputs.title);
    inputs.reportId = sanitizeReportId(red(inputs.reportId).replace(/\[REDACTED\]/g, 'REDACTED'));
  }
  const render = renderReport(inputs);

  let upload: UploadResult = { paths: [] };
  if (inputs.svgStorage === 'orphan-branch') {
    const assets: SvgAsset[] = [];
    if (render.lightSvg !== undefined) assets.push({ variant: 'light', content: render.lightSvg });
    if (render.darkSvg !== undefined) assets.push({ variant: 'dark', content: render.darkSvg });
    if (!inputs.token) {
      deps.log.warning(
        'No token provided; skipping SVG upload and falling back to a Markdown-only summary.',
      );
    } else if (!deps.context.owner || !deps.context.repo) {
      deps.log.warning(
        'Repository context unavailable; skipping SVG upload and falling back to a Markdown-only summary.',
      );
    } else {
      const scope = scopeFor(deps.context);
      upload = await uploadSvgsToOrphanBranch(
        deps.createClient(inputs.token),
        {
          owner: deps.context.owner,
          repo: deps.context.repo,
          branch: inputs.svgBranch,
          scope,
          reportId: inputs.reportId,
          assets,
          message: `schemacast: ${scope}/${inputs.reportId} [skip ci]`,
        },
        deps.log,
      );
    }
  }

  const markdown = red(
    buildMarkdown(render.spec, {
      reportId: inputs.reportId,
      title: inputs.title,
      lightUrl: upload.lightUrl,
      darkUrl: upload.darkUrl,
    }),
  );

  await deps.writeSummary(markdown);

  if (inputs.commentMode !== 'summary-only' && render && deps.context.prNumber !== undefined) {
    if (!inputs.token) {
      deps.log.warning('No token provided; skipping the PR comment (Job Summary written).');
    } else {
      await postPrComment(
        deps.createClient(inputs.token),
        { owner: deps.context.owner, repo: deps.context.repo, prNumber: deps.context.prNumber },
        inputs.commentMode,
        inputs.reportId,
        markdown,
        deps.log,
      );
    }
  } else if (inputs.commentMode !== 'summary-only') {
    deps.log.info('Not a pull request event; PR comment skipped (Job Summary written).');
  }

  const diff = render.spec.diff;
  deps.setOutput('archetype', render.archetype);
  deps.setOutput('diff-status', diff ? diff.status : '');
  deps.setOutput('diff-added', diff ? String(diff.summary.added) : '');
  deps.setOutput('diff-changed', diff ? String(diff.summary.changed) : '');
  deps.setOutput('diff-removed', diff ? String(diff.summary.removed) : '');
  deps.setOutput('svg-light-path', render.lightPath ?? '');
  deps.setOutput('svg-dark-path', render.darkPath ?? '');
  deps.setOutput('summary', markdown);

  return { inputs, render, markdown, upload };
}

function defaultDeps(): RunDeps {
  // Read repo/PR context from env directly so a missing GITHUB_REPOSITORY never throws.
  const [owner = '', repo = ''] = (process.env.GITHUB_REPOSITORY ?? '').split('/');
  let prNumber: number | undefined;
  try {
    const n = github.context.payload.pull_request?.number;
    prNumber = typeof n === 'number' ? n : undefined;
  } catch {
    prNumber = undefined;
  }
  return {
    readInput: (name) => core.getInput(name),
    context: {
      owner,
      repo,
      prNumber: typeof prNumber === 'number' ? prNumber : undefined,
      runId: process.env.GITHUB_RUN_ID,
    },
    createClient: (token) => github.getOctokit(token) as unknown as GitDataClient & CommentClient,
    writeSummary: async (markdown) => {
      if (!process.env.GITHUB_STEP_SUMMARY) {
        core.info('GITHUB_STEP_SUMMARY is not set; skipping Job Summary.');
        return;
      }
      await core.summary.addRaw(markdown).write();
    },
    setOutput: (name, value) => core.setOutput(name, value),
    log: {
      warning: (m) => core.warning(m),
      info: (m) => core.info(m),
    },
  };
}

export async function main(): Promise<void> {
  const token = core.getInput('token').trim();
  try {
    if (token !== '') core.setSecret(token);
    await run(defaultDeps());
  } catch (err) {
    core.setFailed(redactToken(err instanceof Error ? err.message : String(err), token));
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  void main();
}
