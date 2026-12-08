// Verifies the LLM documentation generator (`site/scripts/gen-llms.mjs`) emits `llms.txt`,
// `llms-full.txt` (with all VitePress snippets inlined) and one bundle per public package.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';

const repo = join(import.meta.dirname, '..', '..');
const apiGen = join(repo, 'site', 'scripts', 'gen-api.mjs');
const llmsGen = join(repo, 'site', 'scripts', 'gen-llms.mjs');

const expectedPackages = [
  'client',
  'codegen',
  'core',
  'electron',
  'next',
  'server',
  'start',
  'tanstack-react-query',
  'test-utils',
] as const;

let out = '';

beforeAll(() => {
  // Ensure `site/api/` exists before running `gen-llms.mjs`.
  if (!existsSync(join(repo, 'site', 'api', 'index.md'))) {
    execFileSync(process.execPath, [apiGen], { cwd: repo, stdio: 'pipe' });
  }
  out = mkdtempSync(join(tmpdir(), 'effect-trpc-llms-'));
  execFileSync(process.execPath, [llmsGen, '--out', out], { cwd: repo, stdio: 'pipe' });
});

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

describe('gen-llms', () => {
  it('refuses to clear a foreign llms/ folder it did not create', () => {
    const foreign = mkdtempSync(join(tmpdir(), 'effect-trpc-llms-foreign-'));
    const llmsDir = join(foreign, 'llms');
    mkdirSync(llmsDir);
    writeFileSync(join(llmsDir, 'keep.txt'), 'user data');
    try {
      expect(() =>
        execFileSync(process.execPath, [llmsGen, '--out', foreign], { cwd: repo, stdio: 'pipe' }),
      ).toThrow(/refusing to clear/);
      expect(readFileSync(join(llmsDir, 'keep.txt'), 'utf8')).toBe('user data');
    } finally {
      rmSync(foreign, { recursive: true, force: true });
    }
  });

  it('writes llms.txt indexing every package bundle, guide section and API page', () => {
    const index = readFileSync(join(out, 'llms.txt'), 'utf8');
    expect(index).toContain('# effect-trpc (@rpc-effect/*)');
    expect(index).toContain('/llms-full.txt');
    for (const pkg of expectedPackages) {
      expect(index).toContain(`/llms/${pkg}.txt`);
      expect(index).toContain(`/api/${pkg}`);
    }
    expect(index).toContain('/guide/introduction');
    expect(index).toContain('/guide/client/links');
    expect(index).toContain('/guide/advanced/limits');
  });

  it('writes llms-full.txt with VitePress snippet directives fully inlined', () => {
    const full = readFileSync(join(out, 'llms-full.txt'), 'utf8');
    expect(full).toContain('<!-- /guide/client/links -->');
    expect(full).toContain('splitLink');
    expect(full).toContain('<!-- /api/client -->');
    // Every `<<< @/snippets/...` include must be expanded into real code.
    expect(full).not.toMatch(/^<<< @\/snippets\//m);
  });

  it('writes one self-contained bundle per publishable package', () => {
    for (const pkg of expectedPackages) {
      const file = join(out, 'llms', `${pkg}.txt`);
      expect(existsSync(file)).toBe(true);
      const body = readFileSync(file, 'utf8');
      expect(body).toContain(`# @rpc-effect/${pkg}`);
      expect(body).toContain(`# API Reference: @rpc-effect/${pkg}`);
      expect(body.length).toBeGreaterThan(2_000);
    }
  });
});
