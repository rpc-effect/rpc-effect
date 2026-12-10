// Build and test the framework packages against the lowest peer versions they declare.
// Usage: node scripts/test-peer-floors.mjs [--keep]
//
// Rewrites catalog entries in pnpm-workspace.yaml to the floor versions, re-resolves the lockfile
// (`pnpm install --no-frozen-lockfile`), builds the workspace, type-checks it and runs the tests of
// the packages whose peers changed. pnpm-workspace.yaml and pnpm-lock.yaml are restored afterwards
// (also on failure) and, unless `--keep` or CI is set, node_modules is reinstalled from the restored
// lockfile. Keep FLOORS in sync with the `peerDependencies` ranges in packages/*/package.json.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { repoRoot } from './_run.mjs';

/** Catalog entry → floor version. Peers first, then the dev-only packages that must match them. */
const FLOORS = {
  react: '18.2.0',
  'react-dom': '18.2.0',
  '@types/react': '~18.2.0',
  '@types/react-dom': '~18.2.0',
  next: '15.0.0',
  '@tanstack/react-query': '5.100.0',
  '@tanstack/query-core': '5.100.0',
  '@tanstack/react-start': '1.150.0',
  '@tanstack/react-router': '1.150.0',
  electron: '30.0.0',
};

/** Packages whose peer ranges the floors exercise. */
const PACKAGES = ['tanstack-react-query', 'next', 'start', 'electron'];

const keep = process.argv.includes('--keep') || Boolean(process.env.CI);
const workspaceFile = resolve(repoRoot, 'pnpm-workspace.yaml');
const lockFile = resolve(repoRoot, 'pnpm-lock.yaml');
const originalWorkspace = readFileSync(workspaceFile, 'utf8');
const originalLock = readFileSync(lockFile, 'utf8');

const run = (title, cmd, args) => {
  process.stdout.write(`\n=== ${title}: ${cmd} ${args.join(' ')}\n`);
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    // Electron <= 32 downloads its binary in postinstall; the package tests only need its types.
    env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: '1' },
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) throw new Error(`${title} exited ${res.status ?? res.error?.message}`);
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const withFloors = (yaml) => {
  let out = yaml;
  for (const [name, version] of Object.entries(FLOORS)) {
    const line = new RegExp(`^(  (['"]?)${escape(name)}\\2:) .*$`, 'm');
    if (!line.test(out)) throw new Error(`catalog entry not found in pnpm-workspace.yaml: ${name}`);
    out = out.replace(line, `$1 ${version}`);
  }
  // next@15 depends on sharp, whose install script pnpm would report as an ignored build.
  return out.replace(/^allowBuilds:$/m, 'allowBuilds:\n  sharp: false');
};

const restore = () => {
  writeFileSync(workspaceFile, originalWorkspace);
  writeFileSync(lockFile, originalLock);
};

let failed;
try {
  writeFileSync(workspaceFile, withFloors(originalWorkspace));
  process.stdout.write(
    `peer floors:\n${Object.entries(FLOORS)
      .map(([n, v]) => `  ${n} ${v}`)
      .join('\n')}\n`,
  );
  run('install floors', 'pnpm', ['install', '--no-frozen-lockfile']);
  run('resolved versions', 'pnpm', [
    '--filter',
    './packages/{tanstack-react-query,next,start,electron}',
    'list',
    '--depth',
    '0',
    ...Object.keys(FLOORS),
  ]);
  run('build', 'pnpm', ['exec', 'vp', 'run', '-r', 'build']);
  run('typecheck', 'pnpm', ['exec', 'vp', 'run', 'typecheck']);
  for (const name of PACKAGES) {
    run(`test ${name}`, 'pnpm', ['exec', 'vp', '-C', `packages/${name}`, 'test']);
  }
} catch (error) {
  failed = error;
} finally {
  restore();
}

if (!keep) {
  // Put node_modules back on the committed lockfile so later local commands see the catalog.
  run('reinstall from the committed lockfile', 'pnpm', ['install', '--frozen-lockfile']);
}

if (failed) {
  process.stdout.write(`\nPEER FLOORS FAILED: ${failed.message}\n`);
  process.exit(1);
}
process.stdout.write(`\nPEER FLOORS OK: ${PACKAGES.join(', ')}\n`);
