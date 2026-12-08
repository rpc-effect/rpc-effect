#!/usr/bin/env node
// Generates LLM-ready documentation (`llms.txt`, `llms-full.txt`, `llms/<package>.txt`) from the
// VitePress guide (with `<<< @/snippets/...` inlined) and the JSDoc API reference (`site/api/`).
//
//   node site/scripts/gen-llms.mjs                # writes into site/public/
//   node site/scripts/gen-llms.mjs --out <dir>    # writes elsewhere (tests)
//
// Run `node site/scripts/gen-api.mjs` first so `site/api/*.md` is present.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(siteDir, '..');
const packagesDir = join(repoRoot, 'packages');
const apiDir = join(siteDir, 'api');
const snippetsDir = join(siteDir, 'snippets');
const sidebarFile = join(siteDir, '.vitepress', 'sidebar.ts');

// Absolute docs root: `DOCS_URL` (origin, optionally with a path) plus the VitePress `DOCS_BASE`
// when the URL does not already end with it.
const SITE_URL = (() => {
  const url = (process.env['DOCS_URL'] ?? 'https://rpc-effect.vercel.app').replace(/\/+$/, '');
  const base = (process.env['DOCS_BASE'] ?? '/').replace(/^\/+|\/+$/g, '');
  return base === '' || url.endsWith(`/${base}`) ? url : `${url}/${base}`;
})();
const GITHUB_BLOB_BASE = 'https://github.com/rpc-effect/rpc-effect/blob/main';
const SKIP_PACKAGES = new Set(['e2e']);
const MARKER = '.gen-llms';

const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
if (outIndex !== -1 && (argv[outIndex + 1] === undefined || argv[outIndex + 1].startsWith('--'))) {
  throw new Error('gen-llms: --out needs a directory');
}
const outDir = outIndex === -1 ? join(siteDir, 'public') : resolve(argv[outIndex + 1]);
const perPkgDir = join(outDir, 'llms');

if (!existsSync(join(apiDir, 'index.md'))) {
  throw new Error(`gen-llms: ${apiDir}/index.md is missing; run \`pnpm -C site docs:api\` first`);
}

// ---------------------------------------------------------------------------------------------
// Sidebar parsing (keeps guide ordering in sync with site/.vitepress/sidebar.ts)

/**
 * Extracts ordered guide groups `{ text, items: [{ text, link }] }` from `.vitepress/sidebar.ts`.
 * Parsing the static literal avoids a TypeScript loader dependency.
 */
function parseGuideSidebar() {
  const src = readFileSync(sidebarFile, 'utf8');
  const guideStart = src.indexOf('const guide:');
  const apiStart = src.indexOf('const api:');
  if (guideStart === -1 || apiStart === -1) {
    throw new Error('gen-llms: could not locate guide/api sections in sidebar.ts');
  }
  const guideBlock = src.slice(guideStart, apiStart);
  const groups = [];
  const groupRe = /text:\s*'([^']+)',\s*items:\s*\[([\s\S]*?)\]/g;
  const itemRe = /\{\s*text:\s*'([^']+)',\s*link:\s*'([^']+)'\s*\}/g;
  for (const gm of guideBlock.matchAll(groupRe)) {
    const items = [];
    for (const im of gm[2].matchAll(itemRe)) {
      items.push({ text: im[1], link: im[2] });
    }
    if (items.length > 0) groups.push({ text: gm[1], items });
  }
  if (groups.length === 0) throw new Error('gen-llms: parsed 0 guide groups from sidebar.ts');
  return groups;
}

// ---------------------------------------------------------------------------------------------
// Snippet inlining (`<<< @/snippets/path.ts#region{lines} [title]`)

const LANG_BY_EXT = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.mjs': 'js',
  '.json': 'json',
  '.sh': 'sh',
  '.md': 'md',
};

/** Extracts `#region <name>` from a snippet file, or strips all region markers if no region named. */
function extractRegion(content, region) {
  const lines = content.split('\n');
  if (region) {
    const startRe = new RegExp(`^\\s*//\\s*#region\\s+${region}\\b`);
    const endRe = new RegExp(`^\\s*//\\s*#endregion\\b`);
    const start = lines.findIndex((l) => startRe.test(l));
    if (start === -1) throw new Error(`gen-llms: missing #region ${region}`);
    const out = [];
    for (let i = start + 1; i < lines.length; i++) {
      if (endRe.test(lines[i])) break;
      out.push(lines[i]);
    }
    return out.join('\n').trimEnd();
  }
  return lines
    .filter((l) => !/^\s*\/\/\s*#(?:end)?region\b/.test(l))
    .join('\n')
    .trim();
}

/**
 * Resolves relative markdown links against `baseUrl` outside fenced code blocks so concatenated
 * bundles keep valid links regardless of where they are hosted.
 */
function rewriteLinks(markdown, baseUrl, options = {}) {
  const stripMd = options.stripMd === true;
  const siteRoot = options.siteRoot;
  const pageWithoutHash = baseUrl.replace(/#.*$/, '');
  const lines = markdown.split('\n');
  let fence = null;
  const out = lines.map((line) => {
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      return line;
    }
    if (fence !== null) return line;
    return line.replace(/(\[[^\]]*\]\()([^)\s]+)([^)]*\))/g, (match, prefix, target, suffix) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) return match;
      if (target.startsWith('#')) return `${prefix}${pageWithoutHash}${target}${suffix}`;
      const resolved =
        target.startsWith('/') && siteRoot !== undefined
          ? new URL(`${siteRoot}${target}`)
          : new URL(target, baseUrl);
      if (stripMd && resolved.pathname.endsWith('.md')) {
        resolved.pathname = resolved.pathname.slice(0, -3);
      }
      return `${prefix}${resolved.href}${suffix}`;
    });
  });
  return out.join('\n');
}

/** Resolves VitePress `<<< @/snippets/...` includes, cleans containers and resolves links. */
function expandMarkdown(markdown, pageUrl) {
  const expanded = markdown.replace(
    /^<<<\s+@\/snippets\/([^\s#{[]+)(?:#([A-Za-z0-9_-]+))?(?:\{[^}]*\})?(?:\s+\[(.+)\])?\s*$/gm,
    (_full, relPath, region, title) => {
      const snippetPath = join(snippetsDir, relPath);
      if (!existsSync(snippetPath)) {
        throw new Error(`gen-llms: snippet not found: ${relPath}`);
      }
      const raw = readFileSync(snippetPath, 'utf8');
      const code = extractRegion(raw, region);
      const lang = LANG_BY_EXT[extname(relPath)] ?? 'ts';
      const header = title ? `// ${title}\n` : '';
      return `\`\`\`${lang}\n${header}${code}\n\`\`\``;
    },
  );
  // Strip VitePress frontmatter and code-group fences while keeping inner content readable.
  const cleaned = expanded
    .replace(/^---\n[\s\S]*?\n---\n*/, '')
    .replace(/^:::\s*code-group\s*$/gm, '')
    .replace(/^:::\s*(tip|info|warning|danger|details)(?:\s+(.*))?$/gm, (_m, kind, heading) =>
      heading ? `> **${heading}**` : `> **${kind.toUpperCase()}**`,
    )
    .replace(/^:::\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return rewriteLinks(cleaned, pageUrl, { stripMd: true, siteRoot: SITE_URL });
}

// ---------------------------------------------------------------------------------------------
// Package & API collection

function collectPackages() {
  const apiFiles = readdirSync(apiDir)
    .filter((f) => f.endsWith('.md') && f !== 'index.md')
    .toSorted();

  const pkgs = [];
  for (const name of readdirSync(packagesDir).toSorted()) {
    if (SKIP_PACKAGES.has(name)) continue;
    const pkgDir = join(packagesDir, name);
    const manifestPath = join(pkgDir, 'package.json');
    if (!existsSync(join(pkgDir, 'src')) || !existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const readmePath = join(pkgDir, 'README.md');
    const rawReadme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8').trim() : '';
    const readme = rewriteLinks(rawReadme, `${GITHUB_BLOB_BASE}/packages/${name}/README.md`);
    const pages = apiFiles.filter((f) => f === `${name}.md` || f.startsWith(`${name}-`));
    pkgs.push({
      dirName: name,
      npmName: manifest.name,
      readme,
      apiPages: pages.map((file) => {
        const slug = file.replace(/\.md$/, '');
        return {
          slug,
          content: rewriteLinks(
            readFileSync(join(apiDir, file), 'utf8').trim(),
            `${SITE_URL}/api/${slug}`,
            { siteRoot: SITE_URL },
          ),
        };
      }),
    });
  }
  return pkgs;
}

// ---------------------------------------------------------------------------------------------
// Output builders

function buildLlmsIndex(groups, packages) {
  const lines = [
    '# effect-trpc (@rpc-effect/*)',
    '',
    '> End-to-end type-safe, tRPC-style RPC for Effect v4 (`effect/rpc`), with TanStack React Query and adapters for Next.js, TanStack Start, Electron and schema codegen.',
    '',
    '## Critical invariants (Effect v4)',
    '',
    '- Effect v4 only: `Context.Service`, `yield* Service`, `effect/rpc`, `effect/http`, `Schema.Class`, `Schema.TaggedError`. Effect v3 snippets (`Context.Tag`, `@effect/rpc`) do not apply.',
    '- Errors are `Schema.TaggedError` classes; narrow on `_tag` (never `instanceof` across serialization boundaries). Client error union is `ClientError<E> = E | RpcDefect | RpcTransportError | RpcInterrupted`.',
    '- Default serialization is `"ndjson"` everywhere (HTTP and WebSocket, server and client). Both sides must match.',
    '- Servers built on `RpcServer.layerHttp` always set `protocol: "http"` (or `"websocket"`) and `disableFatalDefects: true`. Client URLs (`httpLink`, `httpBatchLink`, `wsLink`) must be absolute.',
    '- Cross JSON boundaries (SSR hydration, server actions, caches) through `@rpc-effect/core` `Codecs` or `@rpc-effect/tanstack-react-query` `dehydrate` / `hydrate` so `Schema.Class` instances survive.',
    '',
    '## Complete & per-package LLM bundles',
    '',
    `- [Full documentation and API reference](${SITE_URL}/llms-full.txt): Complete guide (with code snippets inlined) and every package API reference.`,
    ...packages.map(
      (pkg) =>
        `- [${pkg.npmName}](${SITE_URL}/llms/${pkg.dirName}.txt): Package guide, AI-agent invariants and full API reference for \`${pkg.npmName}\`.`,
    ),
    '',
    '## Guide',
    '',
  ];

  for (const group of groups) {
    lines.push(`### ${group.text}`, '');
    for (const item of group.items) {
      lines.push(`- [${item.text}](${SITE_URL}${item.link})`);
    }
    lines.push('');
  }

  lines.push('## API reference', '');
  for (const pkg of packages) {
    for (const page of pkg.apiPages) {
      const label =
        page.slug === pkg.dirName
          ? pkg.npmName
          : `${pkg.npmName}/${page.slug.slice(pkg.dirName.length + 1)}`;
      lines.push(`- [${label}](${SITE_URL}/api/${page.slug})`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

function buildLlmsFull(groups, packages) {
  const parts = [
    '# effect-trpc (@rpc-effect/*) — Complete Documentation',
    '',
    `Source: ${SITE_URL}`,
    '',
    '---',
    '',
    '# Guide',
  ];

  for (const group of groups) {
    parts.push('', `## ${group.text}`);
    for (const item of group.items) {
      const rel = `${item.link.replace(/^\//, '')}.md`;
      const mdPath = join(siteDir, rel);
      if (!existsSync(mdPath)) {
        throw new Error(`gen-llms: guide page missing: ${rel}`);
      }
      const body = expandMarkdown(readFileSync(mdPath, 'utf8'), `${SITE_URL}${item.link}`);
      parts.push('', `<!-- ${item.link} -->`, '', body, '', '---');
    }
  }

  parts.push('', '# API Reference');
  for (const pkg of packages) {
    for (const page of pkg.apiPages) {
      parts.push('', `<!-- /api/${page.slug} -->`, '', page.content, '', '---');
    }
  }

  return `${parts.join('\n').trim()}\n`;
}

function buildPackageBundle(pkg) {
  const parts = [
    `# ${pkg.npmName}`,
    '',
    `Docs: ${SITE_URL}/api/${pkg.dirName}`,
    '',
    pkg.readme,
    '',
    '---',
    '',
    `# API Reference: ${pkg.npmName}`,
  ];
  for (const page of pkg.apiPages) {
    parts.push('', page.content, '', '---');
  }
  return `${parts.join('\n').trim()}\n`;
}

function preparePerPkgDir(dir) {
  if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, MARKER))) {
    throw new Error(`gen-llms: refusing to clear ${dir}: it was not written by gen-llms`);
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MARKER), 'Generated by site/scripts/gen-llms.mjs. Safe to delete.\n');
}

// ---------------------------------------------------------------------------------------------
// Emit

mkdirSync(outDir, { recursive: true });
preparePerPkgDir(perPkgDir);

const groups = parseGuideSidebar();
const packages = collectPackages();

writeFileSync(join(outDir, 'llms.txt'), buildLlmsIndex(groups, packages));
writeFileSync(join(outDir, 'llms-full.txt'), buildLlmsFull(groups, packages));
for (const pkg of packages) {
  writeFileSync(join(perPkgDir, `${pkg.dirName}.txt`), buildPackageBundle(pkg));
}

process.stdout.write(
  `gen-llms: llms.txt, llms-full.txt and ${packages.length} package bundles → ${outDir}\n`,
);
