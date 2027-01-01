import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cast, castDiff, type VisualSpec } from '@schemacast/core';
import { renderVisualSpecToSvg } from '@schemacast/core/svg';
import type { ActionInputs } from './inputs.js';

export interface RenderResult {
  spec: VisualSpec;
  archetype: string;
  lightSvg: string | undefined;
  darkSvg: string | undefined;
  lightPath: string | undefined;
  darkPath: string | undefined;
}

export interface RenderOptions {
  /** Directory to write SVG files into. Defaults to RUNNER_TEMP or the OS temp dir. */
  outDir?: string;
}

/** Compiles the input(s) into a VisualSpec: castDiff when `before` is given, else cast. */
export function compileSpec(inputs: ActionInputs): VisualSpec {
  if (inputs.hasBefore) {
    return castDiff(
      inputs.before,
      inputs.after,
      inputs.keyField ? { keyField: inputs.keyField } : {},
    );
  }
  return cast(inputs.after);
}

export function defaultOutDir(reportId: string): string {
  const base =
    process.env.RUNNER_TEMP && process.env.RUNNER_TEMP !== '' ? process.env.RUNNER_TEMP : tmpdir();
  return join(base, 'schemacast-action', reportId);
}

export function renderReport(inputs: ActionInputs, options: RenderOptions = {}): RenderResult {
  const spec = compileSpec(inputs);
  const outDir = options.outDir ?? defaultOutDir(inputs.reportId);
  mkdirSync(outDir, { recursive: true });

  const wantLight = inputs.theme === 'auto' || inputs.theme === 'light';
  const wantDark = inputs.theme === 'auto' || inputs.theme === 'dark';
  const base = {
    width: inputs.width,
    height: inputs.height,
    ...(inputs.title ? { title: inputs.title } : {}),
  };

  let lightSvg: string | undefined;
  let darkSvg: string | undefined;
  let lightPath: string | undefined;
  let darkPath: string | undefined;

  if (wantLight) {
    lightSvg = renderVisualSpecToSvg(spec, { ...base, theme: 'light' });
    lightPath = join(outDir, `${inputs.reportId}-light.svg`);
    writeFileSync(lightPath, lightSvg, 'utf8');
  }
  if (wantDark) {
    darkSvg = renderVisualSpecToSvg(spec, { ...base, theme: 'dark' });
    darkPath = join(outDir, `${inputs.reportId}-dark.svg`);
    writeFileSync(darkPath, darkSvg, 'utf8');
  }

  return {
    spec,
    archetype: spec.primaryView.archetype,
    lightSvg,
    darkSvg,
    lightPath,
    darkPath,
  };
}
