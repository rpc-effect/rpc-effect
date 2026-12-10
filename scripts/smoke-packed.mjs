// Smoke-test the published tarballs in a fresh project outside the workspace.
// Usage: node scripts/smoke-packed.mjs [--keep]   (run after `pnpm exec vp run -r build`)
//
// Packs every published package (`pnpm pack` rewrites `workspace:` and `catalog:` ranges), creates
// a project in the OS temp directory, installs the tarballs with npm plus the peers a user would
// add (versions from the pnpm-workspace.yaml catalog), then imports every `exports` subpath from
// a Node ESM script and type-checks the same imports with `tsc --noEmit` (TypeScript 7). `electron`
// is left out on purpose: it is an optional peer that no entry point imports at runtime.
// npm installs with `--engine-strict`: run on the `engines` floor, it fails when a dependency needs
// a newer Node than the packages declare. The Vite plugin entry is type-checked on its own with no
// error filter: a Vite app has none of the other bundlers' types that unplugin's declarations import.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { repoRoot } from './_run.mjs';

/** Packages the smoke project installs from npm, at the catalog's range. */
const FROM_NPM = [
  'effect',
  '@effect/platform-node',
  '@tanstack/react-query',
  '@tanstack/react-router',
  '@tanstack/react-start',
  'next',
  'react',
  'react-dom',
  '@types/react',
  '@types/react-dom',
  '@types/node',
  'typescript',
];

const keep = process.argv.includes('--keep');

const run = (cmd, args, cwd) => {
  process.stdout.write(`\n=== ${cmd} ${args.join(' ')}  (in ${cwd})\n`);
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.stdout.write(`\nSMOKE FAILED: ${cmd} ${args.join(' ')} exited ${res.status}\n`);
    process.exit(1);
  }
};

const catalog = (() => {
  const yaml = readFileSync(resolve(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
  const block = /^catalog:\n((?: {2}.*\n)+)/m.exec(yaml)?.[1] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/^ {2}(['"]?)([^'":]+)\1: (.+)$/gm)].map((m) => [m[2], m[3].trim()]),
  );
})();

const packages = readdirSync(resolve(repoRoot, 'packages'))
  .map((dir) => ({ dir: resolve(repoRoot, 'packages', dir) }))
  .filter(({ dir }) => existsSync(join(dir, 'package.json')))
  .map(({ dir }) => ({ dir, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }))
  .filter(({ pkg }) => pkg.private !== true);

for (const { dir, pkg } of packages) {
  for (const target of Object.values(pkg.exports)) {
    if (!existsSync(join(dir, target.import))) {
      process.stdout.write(`SMOKE FAILED: ${pkg.name} is not built (missing ${target.import})\n`);
      process.exit(1);
    }
  }
}

const root = mkdtempSync(join(tmpdir(), 'rpc-effect-smoke-'));
const tarballs = join(root, 'tarballs');
const project = join(root, 'project');
mkdirSync(tarballs);
mkdirSync(project);
process.stdout.write(`smoke project: ${project}\n`);

const dependencies = {};
const overrides = {};
for (const { dir, pkg } of packages) {
  run('pnpm', ['pack', '--pack-destination', tarballs], dir);
  const file = `${pkg.name.replace(/^@/, '').replace('/', '-')}-${pkg.version}.tgz`;
  if (!existsSync(join(tarballs, file))) {
    process.stdout.write(`SMOKE FAILED: expected tarball ${file}\n`);
    process.exit(1);
  }
  dependencies[pkg.name] = `file:../tarballs/${file}`;
  // Inter-package dependencies (`@rpc-effect/core@0.1.0`) must resolve to these tarballs too.
  overrides[pkg.name] = `$${pkg.name}`;
}
for (const name of FROM_NPM) {
  if (catalog[name] === undefined) throw new Error(`no catalog entry for ${name}`);
  dependencies[name] = catalog[name];
}

const entries = packages.flatMap(({ pkg }) =>
  Object.keys(pkg.exports).map((key) => (key === '.' ? pkg.name : `${pkg.name}${key.slice(1)}`)),
);

writeFileSync(
  join(project, 'package.json'),
  `${JSON.stringify({ name: 'rpc-effect-smoke', private: true, type: 'module', dependencies, overrides }, null, 2)}\n`,
);
writeFileSync(
  join(project, 'tsconfig.json'),
  `${JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: 'nodenext',
        moduleResolution: 'nodenext',
        jsx: 'react-jsx',
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        types: ['node'],
      },
      include: ['smoke.ts'],
    },
    null,
    2,
  )}\n`,
);
const ids = entries.map((_, i) => `m${i}`);
writeFileSync(
  join(project, 'smoke.ts'),
  `${entries.map((e, i) => `import * as ${ids[i]} from '${e}';`).join('\n')}\n\nexport const modules = [${ids.join(', ')}];\n`,
);
writeFileSync(
  join(project, 'smoke.mjs'),
  `const entries = ${JSON.stringify(entries, null, 2)};
let failed = false;
for (const entry of entries) {
  try {
    const mod = await import(entry);
    const names = Object.keys(mod);
    if (names.length === 0) throw new Error('no exports');
    console.log(\`ok   \${entry} (\${names.length} exports)\`);
  } catch (error) {
    failed = true;
    console.log(\`FAIL \${entry}: \${error instanceof Error ? error.message : String(error)}\`);
  }
}
if (failed) process.exit(1);
`,
);

// No lifecycle scripts: nothing the smoke test imports needs a postinstall binary.
run(
  'npm',
  ['install', '--engine-strict', '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error'],
  project,
);
run('node', ['smoke.mjs'], project);

// `skipLibCheck` stays off so our declaration files are checked, but unplugin's declarations import
// every bundler's types (webpack, rspack, bun, ...), which a user only has for their own bundler.
// Only diagnostics in the smoke file or in @rpc-effect declarations fail the run.
process.stdout.write('\n=== tsc -p tsconfig.json --pretty false\n');
const tsc = spawnSync(
  process.execPath,
  [
    join(project, 'node_modules', 'typescript', 'bin', 'tsc'),
    '-p',
    'tsconfig.json',
    '--pretty',
    'false',
  ],
  { cwd: project, encoding: 'utf8' },
);
const diagnostics = `${tsc.stdout}${tsc.stderr}`.split('\n').filter((line) => line.trim() !== '');
const ours = (line) => /^(smoke\.ts|node_modules\/@rpc-effect\/)/.test(line.replaceAll('\\', '/'));
const errors = diagnostics.filter((line) => /^\S/.test(line) && ours(line));
for (const line of diagnostics)
  process.stdout.write(`${ours(line) ? '' : '(third-party) '}${line}\n`);
if (tsc.status !== 0 && (errors.length > 0 || !diagnostics.some((line) => /error TS/.test(line)))) {
  process.stdout.write(
    `\nSMOKE FAILED: tsc reported ${errors.length} error(s) in rpc-effect files\n`,
  );
  process.exit(1);
}

// `@rpc-effect/codegen/vite` alone, every diagnostic counts (see the header).
writeFileSync(
  join(project, 'vite-plugin.ts'),
  `import { rpcEffectCodegen } from '@rpc-effect/codegen/vite';\n\nexport const plugin = rpcEffectCodegen({ routers: ['src/router.ts'] });\n`,
);
writeFileSync(
  join(project, 'tsconfig.vite.json'),
  `${JSON.stringify({ extends: './tsconfig.json', compilerOptions: { types: [] }, include: ['vite-plugin.ts'] }, null, 2)}\n`,
);
run(
  process.execPath,
  [
    join(project, 'node_modules', 'typescript', 'bin', 'tsc'),
    '-p',
    'tsconfig.vite.json',
    '--pretty',
    'false',
  ],
  project,
);

if (keep) {
  process.stdout.write(`\nkept ${root}\n`);
} else {
  rmSync(root, { recursive: true, force: true });
}
process.stdout.write(`\nSMOKE OK: ${packages.length} packages, ${entries.length} entry points\n`);
