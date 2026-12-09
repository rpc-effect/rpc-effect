// What a client bundle contains for each documented contract style. A server-only module
// (`db.server.ts`, holding SERVER_ONLY_MARKER) is reachable from every router's handlers: the
// handler-bearing routers are the positive controls, the schema-only contracts must leave it out.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { generate } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

const MARKER = 'SERVER_ONLY_MARKER';
let dir: string;

beforeAll(() => {
  dir = copyFixture('contract-styles');
  const result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
  if (result.errors.length > 0) throw new Error(result.errors.join('\n'));
  // Written here, not committed: it imports the module the generator just wrote.
  writeFileSync(
    path.join(dir, 'entry-generated.ts'),
    "import { InferredRouter } from './router.client.gen.js';\n\nexport const router = InferredRouter;\n",
  );
});
afterAll(() => {
  removeDir(dir);
});

/** The browser bundle of `entry` (workspace and npm packages stay external). */
const bundle = async (entry: string): Promise<string> => {
  const result = await build({
    absWorkingDir: dir,
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    packages: 'external',
    treeShaking: true,
    logLevel: 'silent',
  });
  return result.outputFiles.map((file) => file.text).join('\n');
};

describe('client bundles per contract style', () => {
  it('the fixture type-checks, generated modules included', () => {
    expect(typeCheck(dir)).toBe('');
  });

  it('positive control: a router service class ships its handlers and their imports', async () => {
    expect(await bundle('entry-service.ts')).toContain(MARKER);
  });

  it('positive control: an inferred router module ships its handlers too', async () => {
    expect(await bundle('entry-inferred-source.ts')).toContain(MARKER);
  });

  it('a hand-written schema-only router (Router.make + query) leaves the server module out', async () => {
    const code = await bundle('entry-contract.ts');
    expect(code).toContain('PostNotFound');
    expect(code).not.toContain(MARKER);
  });

  it('the generated router.client.gen.ts leaves the server module out', async () => {
    const code = await bundle('entry-generated.ts');
    expect(code).toContain('PostNotFound');
    expect(code).not.toContain(MARKER);
  });
});
