// Regression for issue #50: shorthand property assignments in copied schema expressions resolve
// their value symbol, copy/import the dependency, and preserve the property key when renamed.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import type { Router } from '@rpc-effect/core';
import { createClient, httpLink } from '@rpc-effect/client';
import { Handlers, toWebHandler } from '@rpc-effect/server';
import { generate } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

let dir: string;
let sourceTypeCheck: string;
let result: GenerateResult;
const load = async <T>(file: string): Promise<T> =>
  // oxlint-disable-next-line typescript/no-unsafe-return -- generated modules, type-checked by a test
  await import(pathToFileURL(path.join(dir, file)).href);

const invoke = (fn: unknown, input: unknown): Promise<unknown> => {
  if (typeof fn !== 'function') throw new Error('expected callable procedure');
  return Promise.resolve(Reflect.apply(fn, undefined, [input]));
};

beforeAll(() => {
  dir = copyFixture('shorthand-bindings');
  sourceTypeCheck = typeCheck(dir);
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});
afterAll(() => {
  removeDir(dir);
});

describe('shorthand schema value bindings', () => {
  it('copies local shorthand bindings, imports imported ones, and preserves keys on rename', () => {
    expect(result.errors).toEqual([]);
    const client = readFileSync(path.join(dir, 'router.client.gen.ts'), 'utf8');
    expect(client).toContain('const id = Schema.Finite;');
    expect(client).toContain("import { id as id_2, tag } from './schemas.js';");
    expect(client).toContain('payload: { id }');
    expect(client).toContain('payload: { tag }');
    expect(client).toContain('payload: { id: id_2 }');
  });

  it('type-checks the clean source and both generated modules including the client contract check', () => {
    expect(sourceTypeCheck).toBe('');
    expect(typeCheck(dir)).toBe('');
  });

  it('validates and round-trips payloads through the generated client contract', async () => {
    const server = await load<{ readonly AppRouter: Router.Any }>('router.gen.ts');
    const contract = await load<{ readonly AppRouter: Router.Any }>('router.client.gen.ts');
    const web = await toWebHandler(server.AppRouter, {
      handlers: Handlers.fromProcedures(server.AppRouter),
    });
    const client = createClient(contract.AppRouter, {
      link: httpLink({
        url: 'http://localhost/rpc',
        fetch: (input, init) => web.handler(new Request(input, init)),
      }),
    });
    try {
      expect(await invoke(Reflect.get(client, 'get'), { id: 42 })).toBe(42);
      const imported: unknown = Reflect.get(client, 'imported');
      expect(
        await invoke(typeof imported === 'function' ? Reflect.get(imported, 'byTag') : undefined, {
          tag: 'alpha',
        }),
      ).toBe('alpha');
      expect(
        await invoke(
          typeof imported === 'function' ? Reflect.get(imported, 'byStringId') : undefined,
          { id: 'abc' },
        ),
      ).toBe('abc');
    } finally {
      await client.dispose();
      await web.dispose();
    }
  });

  it('keeps a renamed `__proto__` shorthand an own property (a computed key)', () => {
    const proto = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'proto.ts')],
      write: false,
    });
    expect(proto.errors).toEqual([]);
    const client = proto.files.find((file) => file.path.endsWith('proto.client.gen.ts'));
    expect(client?.content).toContain('payload: { __proto__ }');
    expect(client?.content).toContain("payload: { ['__proto__']: __proto___2 }");
  });

  it('shares one import per module default / namespace used under different local names', () => {
    const aliases = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'aliasRouter.ts')],
    });
    expect(aliases.errors).toEqual([]);
    const client = aliases.files.find((file) => file.path.endsWith('aliasRouter.client.gen.ts'));
    expect(client?.content.match(/from '\.\/defaultSchema\.js'/g)).toHaveLength(1);
    expect(typeCheck(dir)).toBe('');
  });
});
