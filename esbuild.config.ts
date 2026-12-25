import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, context } from 'esbuild';
import type { BuildOptions } from 'esbuild';

const root = process.cwd();
const dist = resolve(root, 'dist');
const watch = process.argv.includes('--watch');

const entryOptions: BuildOptions[] = [
  {
    entryPoints: [resolve(root, 'src/background/index.ts')],
    outfile: resolve(dist, 'background/index.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome114',
  },
  {
    entryPoints: [resolve(root, 'src/popup/index.ts')],
    outfile: resolve(dist, 'popup/index.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome114',
  },
  {
    entryPoints: [resolve(root, 'src/manager/index.ts')],
    outfile: resolve(dist, 'manager/index.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome114',
  },
];

function copyStaticFiles(): void {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  cpSync(resolve(root, 'public'), dist, { recursive: true });
  for (const page of ['popup', 'manager']) {
    mkdirSync(resolve(dist, page), { recursive: true });
    for (const file of ['index.html', 'style.css']) {
      cpSync(resolve(root, 'src', page, file), resolve(dist, page, file));
    }
  }
}

async function main(): Promise<void> {
  copyStaticFiles();

  if (watch) {
    const contexts = await Promise.all(entryOptions.map((options) => context(options)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.info('[CubbyTab] watching for changes...');
    return;
  }

  await Promise.all(entryOptions.map((options) => build(options)));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
