# Schemacast Visual Diff

Turn any CI JSON — or a before/after pair — into crisp light/dark SVG visuals and PR summaries. Zero browser, zero config, deterministic.

[Schemacast](https://schemacast.yosr.ai) compiles JSON into the right visual (charts, KPI grids, tables, and more) without chart configuration or LLM calls. This action runs that engine inside your workflow:

- **Single snapshot**: `after` JSON → visual.
- **Visual diff**: `before` + `after` JSON → aligned deltas (`+added · ~changed · -removed`) drawn on the visual.
- **Light/dark aware**: a GitHub `<picture>` element serves the theme that matches each reviewer's GitHub appearance.
- **One sticky comment per report** on the PR, plus the workflow **Job Summary**.
- **No browser**: pure Node SVG rendering, typically well under a second.

## Quick start

```yaml
permissions:
  contents: write # upload SVGs to the schemacast-reports branch
  pull-requests: write # post/update the PR comment

steps:
  - uses: actions/checkout@v4
  # ... your step that writes current.json (and optionally baseline.json) ...
  - uses: wzohny/schemacast-action@v1
    with:
      before: baseline.json # optional; omit for a single-snapshot visual
      after: current.json
      title: Performance Diff
```

## Recipes

### Lighthouse / performance diff

```yaml
name: Lighthouse diff
on: pull_request
permissions:
  contents: write
  pull-requests: write
jobs:
  lighthouse:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # Produce lighthouse-baseline.json (e.g. downloaded from the latest main run)
      # and lighthouse-current.json for this PR, each shaped like:
      # [{ "category": "Performance", "score": 92 }, { "category": "SEO", "score": 100 }]
      - uses: wzohny/schemacast-action@v1
        with:
          before: lighthouse-baseline.json
          after: lighthouse-current.json
          title: Lighthouse scores
          key-field: category
          report-id: lighthouse
```

### Bundle-size diff

```yaml
- uses: wzohny/schemacast-action@v1
  with:
    before: bundle-main.json # [{ "chunk": "main", "kb": 212 }, ...]
    after: bundle-pr.json
    title: Bundle size
    key-field: chunk
    report-id: bundle-size
```

### Benchmark / eval diff

```yaml
- uses: wzohny/schemacast-action@v1
  with:
    before: bench-main.json # [{ "benchmark": "parse", "ops": 18200 }, ...]
    after: bench-pr.json
    title: Benchmark results
    key-field: benchmark
    report-id: benchmarks
```

Use a distinct `report-id` for each report so several reports can live on the same PR, each with its own sticky comment and SVG files.

`after` and `before` accept either a file path (relative to the workspace) or an inline JSON string.

## Permissions

| Permission             | When                                   | Why                                         |
| ---------------------- | -------------------------------------- | ------------------------------------------- |
| `pull-requests: write` | `comment-mode: sticky` or `new`        | Create or update the PR comment             |
| `contents: write`      | `svg-storage: orphan-branch` (default) | Commit SVG files to the `svg-branch` branch |

With `comment-mode: summary-only` and `svg-storage: none`, the default read-only token is enough; the report is written to the Job Summary as a Markdown table.

## Inputs

| Input          | Default               | Description                                                                 |
| -------------- | --------------------- | --------------------------------------------------------------------------- |
| `after`        | — (required)          | Path to the current JSON file, or an inline JSON string                     |
| `before`       | —                     | Path to the baseline JSON file, or an inline JSON string, for a visual diff |
| `title`        | —                     | Heading for the PR comment and Job Summary                                  |
| `key-field`    | —                     | Key field used to align rows in the diff                                    |
| `theme`        | `auto`                | `auto` (light + dark), `light`, or `dark`                                   |
| `width`        | `720`                 | SVG width in pixels                                                         |
| `height`       | `420`                 | SVG height in pixels                                                        |
| `comment-mode` | `sticky`              | `sticky`, `new`, or `summary-only`                                          |
| `report-id`    | `default`             | Identifier for the sticky comment and SVG paths                             |
| `svg-storage`  | `orphan-branch`       | `orphan-branch` or `none`                                                   |
| `svg-branch`   | `schemacast-reports`  | Branch that stores SVG images                                               |
| `token`        | `${{ github.token }}` | Token used to upload SVGs and comment                                       |

## Outputs

| Output           | Description                                                            |
| ---------------- | ---------------------------------------------------------------------- |
| `archetype`      | Archetype of the rendered view (e.g. `bar-chart`, `kpi-grid`, `table`) |
| `diff-status`    | `aligned` or `incompatible` when `before` is given; empty otherwise    |
| `diff-added`     | Added entries in the diff                                              |
| `diff-changed`   | Changed entries in the diff                                            |
| `diff-removed`   | Removed entries in the diff                                            |
| `svg-light-path` | Local path of the light SVG (in `RUNNER_TEMP`), for later steps        |
| `svg-dark-path`  | Local path of the dark SVG (in `RUNNER_TEMP`), for later steps         |
| `summary`        | The Markdown written to the Job Summary and PR comment                 |

## How images are stored

GitHub strips inline `<svg>` from comments, so the action commits the generated SVGs to a dedicated branch (`schemacast-reports` by default) through the Git Data API. The branch is created as an orphan on first use and never touches your source branches. Files are stored at `pr-<number>/<report-id>-light.svg` and `pr-<number>/<report-id>-dark.svg` (or `run-<run id>/...` outside pull requests) and embedded with raw URLs pinned to the commit SHA, so each comment keeps the image it was generated with.

Each upload adds one commit to that branch. Delete the branch whenever you like; the next run recreates it.

## Light and dark themes

With `theme: auto`, the comment embeds:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="...-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="...-light.svg" />
  <img alt="..." src="...-light.svg" />
</picture>
```

GitHub picks the variant that matches the reader's color scheme.

## Fork pull requests

Workflows triggered by `pull_request` from a fork get a read-only token. In that case the action cannot upload SVGs or comment. It logs a warning and writes a Markdown-only report (diff summary, annotations, and data table) to the Job Summary instead of failing the workflow.

## Limitations

- Images are loaded from `raw.githubusercontent.com`, which serves files from **public** repositories. For private repositories, use `svg-storage: none` for now (Markdown summary only); the SVG files are still written to `RUNNER_TEMP` and exposed as outputs.

## License

MIT © 2027 Wael Zohny
