// Regression for issue #53: detect recursive collection cycles at the shared type-to-schema
// traversal boundary, emit suspended schemas for named recursive collections, and report clear
// diagnostics instead of overflowing the stack.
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

const invokeZero = (fn: unknown): Promise<unknown> => {
  if (typeof fn !== 'function') throw new Error('expected callable procedure');
  return Promise.resolve(Reflect.apply(fn, undefined, []));
};

beforeAll(() => {
  dir = copyFixture('recursive-collections');
  sourceTypeCheck = typeCheck(dir);
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});

afterAll(() => {
  removeDir(dir);
});

describe('recursive collection aliases', () => {
  it('generates suspended schemas for direct and indirect recursive collections without crashing', () => {
    expect(result.errors).toEqual([]);
    for (const file of ['router.gen.ts', 'router.client.gen.ts']) {
      const code = readFileSync(path.join(dir, file), 'utf8');
      expect(code).not.toMatch(/__T\d+/);
      expect(code).toContain('__Schema.suspend(');
      expect(code).toContain('__Schema.Array(');
      expect(code).toContain('__Schema.mutable(');
      expect(code).toContain('__Schema.Tuple(');
      expect(code).toContain('__Schema.ReadonlyMap(');
      // A mutable tuple stays mutable (`Schema.mutable`), as `T[]` does.
      expect(code).toContain('__Schema.mutable(__Schema.Tuple(');
      // The router-local `Label` argument is expanded, not imported.
      expect(code).toContain('<"a" | "b">');
      expect(code).not.toMatch(/import[^;]*\b(?:Label|Maybe)\b/);
    }
  });

  it('type-checks source and both generated modules', () => {
    expect(sourceTypeCheck).toBe('');
    expect(typeCheck(dir)).toBe('');
  });

  it('round-trips finite recursive collection values over HTTP', async () => {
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
      expect(await invokeZero(Reflect.get(client, 'tree'))).toEqual([[], [[]]]);
      expect(await invokeZero(Reflect.get(client, 'mutableTree'))).toEqual([[]]);
      expect(await invokeZero(Reflect.get(client, 'indirect'))).toEqual([[[]]]);
      expect(await invokeZero(Reflect.get(client, 'tupleTree'))).toEqual(['root', [['leaf', []]]]);
      const mapResult = await invokeZero(Reflect.get(client, 'mapTree'));
      expect(mapResult).toBeInstanceOf(Map);
      if (!(mapResult instanceof Map)) throw new Error('expected Map');
      expect([...mapResult.keys()]).toEqual(['child']);
      expect(await invokeZero(Reflect.get(client, 'mutableTupleTree'))).toEqual([
        'root',
        [['leaf', []]],
      ]);
      expect(await invokeZero(Reflect.get(client, 'labeled'))).toEqual({
        label: 'a',
        children: [{ label: 'b', children: [] }],
      });
      expect(await invokeZero(Reflect.get(client, 'maybeLabeled'))).toEqual({
        label: null,
        children: [{ label: 'x', children: [] }],
      });
      expect(await invokeZero(Reflect.get(client, 'json'))).toEqual({
        label: 'root',
        items: [1, true, null, ['nested']],
      });
    } finally {
      await client.dispose();
      await web.dispose();
    }
  });

  it('reports a clean diagnostic without stack overflow when a recursive collection alias is declared in the router module', () => {
    const localResult = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'local.ts')],
      write: false,
    });
    expect(localResult.files).toEqual([]);
    expect(localResult.errors.join('\n')).toMatch(/LocalTree is declared in the router module/);
  });

  it('reports recursive types containing a mutable Map or Set instead of writing modules that fail to type-check', () => {
    const mutableResult = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'mutable.ts')],
      write: false,
    });
    expect(mutableResult.files).toEqual([]);
    const errors = mutableResult.errors.join('\n');
    expect(errors).toMatch(/MutableMapTree contains a Map, which decodes as ReadonlyMap/);
    expect(errors).toMatch(/MutableSetTree contains a Set, which decodes as ReadonlySet/);
  });
});
