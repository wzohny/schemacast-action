import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export type Theme = 'auto' | 'light' | 'dark';
export type CommentMode = 'sticky' | 'new' | 'summary-only';
export type SvgStorage = 'orphan-branch' | 'none';

export interface ActionInputs {
  /** Parsed `after` JSON. */
  after: unknown;
  /** Parsed `before` JSON, or `undefined` when not provided. */
  before: unknown | undefined;
  hasBefore: boolean;
  title: string | undefined;
  keyField: string | undefined;
  theme: Theme;
  width: number;
  height: number;
  commentMode: CommentMode;
  reportId: string;
  svgStorage: SvgStorage;
  svgBranch: string;
  token: string;
}

export type InputReader = (name: string) => string;

export interface ParseOptions {
  /** Base directory for relative file paths (defaults to GITHUB_WORKSPACE or cwd). */
  cwd?: string;
}

const THEMES: readonly Theme[] = ['auto', 'light', 'dark'];
const COMMENT_MODES: readonly CommentMode[] = ['sticky', 'new', 'summary-only'];
const SVG_STORAGES: readonly SvgStorage[] = ['orphan-branch', 'none'];

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function looksLikeInlineJson(value: string): boolean {
  const c = value.trimStart()[0];
  return c === '{' ||
    c === '[' ||
    c === '"' ||
    c === '-' ||
    (c !== undefined && c >= '0' && c <= '9')
    ? true
    : /^(true|false|null)\b/.test(value.trimStart());
}

function parseJson(text: string, name: string, source: string): unknown {
  const stripped = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return JSON.parse(stripped) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${name} must be valid JSON (${source}): ${detail}`, { cause: err });
  }
}

/**
 * Resolves an `after`/`before` input: an existing file path is read, otherwise the
 * value is parsed as inline JSON.
 */
export function resolveJsonInput(raw: string, name: string, cwd: string): unknown {
  const value = raw.trim();
  const candidate = isAbsolute(value) ? value : resolve(cwd, value);
  if (value.length > 0 && !value.includes('\n') && isFile(candidate)) {
    let text: string;
    try {
      text = readFileSync(candidate, 'utf8');
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not read ${name} file "${value}": ${detail}`, { cause: err });
    }
    return parseJson(text, name, `file "${value}"`);
  }
  if (!looksLikeInlineJson(value)) {
    throw new Error(
      `${name} must be a path to an existing JSON file or an inline JSON string (got "${truncate(value)}").`,
    );
  }
  return parseJson(value, name, 'inline JSON');
}

function truncate(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function parseEnum<T extends string>(
  raw: string,
  fallback: T,
  allowed: readonly T[],
  name: string,
): T {
  const value = raw.trim() === '' ? fallback : (raw.trim().toLowerCase() as T);
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of: ${allowed.join(', ')} (got "${raw.trim()}").`);
  }
  return value;
}

function parsePositiveInt(raw: string, fallback: number, name: string): number {
  const value = raw.trim();
  if (value === '') return fallback;
  if (!/^\d+$/.test(value) || Number(value) <= 0) {
    throw new Error(`${name} must be a positive integer (got "${value}").`);
  }
  return Number(value);
}

/** Normalizes a report id to a safe marker/path segment: `[A-Za-z0-9._-]`. */
export function sanitizeReportId(raw: string): string {
  const value = raw.trim() === '' ? 'default' : raw.trim();
  const safe = value
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);
  if (safe === '') {
    throw new Error(
      `report-id must contain at least one letter, digit, '_' or '-' (got "${value}").`,
    );
  }
  return safe;
}

function validateBranch(raw: string): string {
  const value = raw.trim() === '' ? 'schemacast-reports' : raw.trim();
  const invalid =
    !/^[A-Za-z0-9._/-]+$/.test(value) ||
    value.includes('..') ||
    value.includes('//') ||
    value.startsWith('/') ||
    value.endsWith('/') ||
    value.endsWith('.') ||
    value.endsWith('.lock');
  if (invalid) {
    throw new Error(`svg-branch is not a valid branch name (got "${value}").`);
  }
  return value;
}

export function parseInputs(read: InputReader, options: ParseOptions = {}): ActionInputs {
  const cwd = options.cwd ?? process.env.GITHUB_WORKSPACE ?? process.cwd();

  const afterRaw = read('after');
  if (afterRaw.trim() === '') {
    throw new Error('after is required: provide a path to a JSON file or an inline JSON string.');
  }
  const after = resolveJsonInput(afterRaw, 'after', cwd);

  const beforeRaw = read('before');
  const hasBefore = beforeRaw.trim() !== '';
  const before = hasBefore ? resolveJsonInput(beforeRaw, 'before', cwd) : undefined;

  const titleRaw = read('title').trim();
  const keyFieldRaw = read('key-field').trim();

  return {
    after,
    before,
    hasBefore,
    title: titleRaw === '' ? undefined : titleRaw,
    keyField: keyFieldRaw === '' ? undefined : keyFieldRaw,
    theme: parseEnum(read('theme'), 'auto', THEMES, 'theme'),
    width: parsePositiveInt(read('width'), 720, 'width'),
    height: parsePositiveInt(read('height'), 420, 'height'),
    commentMode: parseEnum(read('comment-mode'), 'sticky', COMMENT_MODES, 'comment-mode'),
    reportId: sanitizeReportId(read('report-id')),
    svgStorage: parseEnum(read('svg-storage'), 'orphan-branch', SVG_STORAGES, 'svg-storage'),
    svgBranch: validateBranch(read('svg-branch')),
    token: read('token').trim(),
  };
}
