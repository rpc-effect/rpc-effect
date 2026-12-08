// Regression for issue #52: resolve ancestor type references across all hoisted declarations
// in mutually recursive object graphs (no unresolved `__T...` placeholders).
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
  dir = copyFixture('mutual-recursion');
  sourceTypeCheck = typeCheck(dir);
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});

afterAll(() => {
  removeDir(dir);
});

describe('mutually recursive schemas', () => {
  it('resolves all ancestor references with no internal placeholders and stays deterministic', () => {
    expect(result.errors).toEqual([]);
    for (const file of ['router.gen.ts', 'router.client.gen.ts']) {
      const code = readFileSync(path.join(dir, file), 'utf8');
      expect(code).not.toMatch(/__T\d+/);
      expect(code).toContain('__Schema.suspend(');
    }
    const again = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'router.ts')],
      write: false,
    });
    expect(again.errors).toEqual([]);
    expect(again.files.every((f) => !f.changed)).toBe(true);
  });

  it('type-checks source and both generated modules', () => {
    expect(sourceTypeCheck).toBe('');
    expect(typeCheck(dir)).toBe('');
  });

  it('round-trips finite mutually recursive values over HTTP', async () => {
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
      expect(await invokeZero(Reflect.get(client, 'getA'))).toEqual({
        b: {
          a: { b: null },
          self: { a: null, self: null },
        },
      });
      expect(await invokeZero(Reflect.get(client, 'getRing'))).toEqual({
        id: 'a1',
        next: {
          count: 2,
          next: {
            backToA: { id: 'a2', next: null },
            backToB: { count: 3, next: null },
          },
        },
      });
    } finally {
      await client.dispose();
      await web.dispose();
    }
  });
});
