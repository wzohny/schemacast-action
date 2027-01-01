// Bundles src/index.ts into dist/index.js (committed, required by GitHub Actions).
import { build } from 'esbuild';
import { statSync } from 'node:fs';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  // Some bundled deps may call require(); provide it in ESM output.
  banner: {
    js: "import { createRequire as __schemacastCreateRequire } from 'node:module'; const require = __schemacastCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

const { size } = statSync('dist/index.js');
console.log('dist/index.js: ' + (size / 1024).toFixed(1) + ' KB');
