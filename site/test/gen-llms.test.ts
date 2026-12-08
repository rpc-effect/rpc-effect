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

const siteUrl = 'https://rpc-effect.vercel.app';

/** Runs the generator with only the given docs-location variables set. */
const runLlmsGen = (outDir: string, docsEnv: Record<string, string> = {}) => {
  const { DOCS_URL: _url, DOCS_BASE: _base, ...env } = process.env;
  execFileSync(process.execPath, [llmsGen, '--out', outDir], {
    cwd: repo,
    stdio: 'pipe',
    env: { ...env, ...docsEnv },
  });
};

let out = '';

beforeAll(() => {
  // Ensure `site/api/` exists before running `gen-llms.mjs`.
  if (!existsSync(join(repo, 'site', 'api', 'index.md'))) {
    execFileSync(process.execPath, [apiGen], { cwd: repo, stdio: 'pipe' });
  }
  out = mkdtempSync(join(tmpdir(), 'effect-trpc-llms-'));
  runLlmsGen(out);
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

  it('writes llms-full.txt with VitePress snippet directives inlined and relative links resolved', () => {
    const full = readFileSync(join(out, 'llms-full.txt'), 'utf8');
    expect(full).toContain('<!-- /guide/client/links -->');
    expect(full).toContain('splitLink');
    expect(full).toContain('<!-- /api/client -->');
    // Every `<<< @/snippets/...` include must be expanded into real code.
    expect(full).not.toMatch(/^<<< @\/snippets\//m);
    // Relative guide links resolve against their original page URL, not root.
    expect(full).toContain(`[install the packages](${siteUrl}/guide/installation)`);
    expect(full).toContain(`[subscriptions in React](${siteUrl}/guide/react-query/subscriptions)`);
    expect(full).toContain(`[\`httpLink\`](${siteUrl}/api/client#httplink)`);
    expect(full).not.toMatch(/\]\(\.\.?\//);
  });

  it.each([
    ['DOCS_URL with a path', { DOCS_URL: 'https://example.com/docs/' }],
    ['DOCS_BASE', { DOCS_URL: 'https://example.com', DOCS_BASE: '/docs/' }],
    ['both', { DOCS_URL: 'https://example.com/docs', DOCS_BASE: '/docs/' }],
  ])('resolves links under a docs subpath set by %s', (_name, docsEnv) => {
    const prefixed = mkdtempSync(join(tmpdir(), 'effect-trpc-llms-prefix-'));
    try {
      runLlmsGen(prefixed, docsEnv);
      const full = readFileSync(join(prefixed, 'llms-full.txt'), 'utf8');
      expect(full).toContain('[`httpLink`](https://example.com/docs/api/client#httplink)');
      expect(full).toContain('[install the packages](https://example.com/docs/guide/installation)');
    } finally {
      rmSync(prefixed, { recursive: true, force: true });
    }
  });

  it('writes one self-contained bundle per publishable package with resolved links', () => {
    for (const pkg of expectedPackages) {
      const file = join(out, 'llms', `${pkg}.txt`);
      expect(existsSync(file)).toBe(true);
      const body = readFileSync(file, 'utf8');
      expect(body).toContain(`# @rpc-effect/${pkg}`);
      expect(body).toContain(`# API Reference: @rpc-effect/${pkg}`);
      expect(body).not.toMatch(/\]\(\.\.?\//);
      expect(body.length).toBeGreaterThan(2_000);
    }
    const clientBundle = readFileSync(join(out, 'llms', 'client.txt'), 'utf8');
    expect(clientBundle).toContain(
      '[`@rpc-effect/core`](https://github.com/rpc-effect/rpc-effect/blob/main/packages/core)',
    );
  });
});
