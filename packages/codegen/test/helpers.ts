// Copies a fixture into `test/.tmp/` (inside the package, so `effect` and `@rpc-effect/*`
// resolve) and type-checks a directory with tsgo.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The package's Node entry, run with this Node: `node_modules/.bin/tsgo` is a shell shim that
// `execFileSync` cannot start on Windows.
const tsgo = path.resolve(here, '../../../node_modules/@typescript/native-preview/bin/tsgo');

export const copyFixture = (name: string): string => {
  const root = path.join(here, '.tmp');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(path.join(root, `${name}-`));
  cpSync(path.join(here, 'fixtures', name), dir, { recursive: true });
  return dir;
};

export const removeDir = (dir: string): void => {
  rmSync(dir, { recursive: true, force: true });
};

/** Type-checks a fixture directory; returns the diagnostics ('' when clean). */
export const typeCheck = (dir: string): string => {
  try {
    execFileSync(process.execPath, [tsgo, '-p', path.join(dir, 'tsconfig.json')], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return '';
  } catch (error) {
    // A failure to start tsgo at all (no exit status) is not a list of diagnostics.
    if (
      typeof error !== 'object' ||
      error === null ||
      typeof Reflect.get(error, 'status') !== 'number'
    )
      throw error;
    const field = (key: 'stdout' | 'stderr'): string => {
      const value: unknown =
        typeof error === 'object' && error !== null ? Reflect.get(error, key) : undefined;
      return typeof value === 'string' ? value : '';
    };
    return `${field('stdout')}${field('stderr')}`;
  }
};

export const fixtureDir = (name: string): string => path.join(here, 'fixtures', name);
