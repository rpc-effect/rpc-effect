// The generator recognises `Procedure`, `Router`, `query` and `Effect` by symbol, not spelling:
// aliased imports (`Procedure as Proc`) and namespace imports (`Core.Procedure`) are read like
// the plain names.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { generate } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

let dir: string;
let result: GenerateResult;

beforeAll(() => {
  dir = copyFixture('aliased-imports');
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});
afterAll(() => {
  removeDir(dir);
});

describe('aliased and namespace imports', () => {
  it('reads every procedure, nested router and router service', () => {
    expect(result.errors).toEqual([]);
    const byPath = new Map(result.procedures.map((p) => [p.path, p]));
    expect(byPath.get('double')?.output).toBe('__Schema.Number');
    expect(byPath.get('find')?.error).toBeDefined();
    expect(byPath.get('nested.ping')).toMatchObject({ output: undefined });
    expect(byPath.get('count')?.output).toBe('__Schema.Number');
    // `EffectNs.Effect.succeed` (a namespace import of `effect`) is read like `Effect.succeed`.
    expect(byPath.get('risky')?.defects).toEqual(['{ readonly _tag: "Busy" | "Down"; }']);
    const server = readFileSync(path.join(dir, 'router.gen.ts'), 'utf8');
    // `Eff.succeed`, with `Effect` renamed by a barrel re-export.
    expect(byPath.get('total')?.output).toBe('__Schema.Number');
    // every literal of a `_tag` union is listed, so the fresh module type-checks
    expect(server).toContain('risky: { defects: ["Busy", "Down"] }');
    const client = readFileSync(path.join(dir, 'router.client.gen.ts'), 'utf8');
    // `q({...})` (`query as q`) is emitted through the core import, not the callee as written.
    expect(client).toContain('version: __query({ success: Schema.String })');
    expect(client).not.toContain('query as q');
    expect(client).toContain(
      'widened: __query<typeof Schema.String, Schema.Union<[typeof Schema.String, typeof Schema.Finite]>>(',
    );
  });

  it('a factory named like an export is not read as that export', () => {
    // A local module exporting `query`: a handler-bearing factory, not the core constructor.
    writeFileSync(
      path.join(dir, 'factories.ts'),
      [
        "import { Effect, Schema } from 'effect';",
        "import { Procedure } from '@rpc-effect/core';",
        "export const query = () => Procedure.output(Schema.String).query(() => Effect.succeed('x'));",
        '',
      ].join('\n'),
    );
    const read = (entry: string): ReadonlyArray<string> => {
      const file = path.join(dir, 'lookalike.ts');
      writeFileSync(
        file,
        [
          "import { Schema } from 'effect';",
          "import { query, Router } from '@rpc-effect/core';",
          "import * as factories from './factories.js';",
          "import { query as q } from './factories.js';",
          'const helpers = { query: () => query({ success: Schema.String }) };',
          `export const LookalikeRouter = Router.make({ ok: query(), odd: ${entry} });`,
          '',
        ].join('\n'),
      );
      return generate({ project: path.join(dir, 'tsconfig.json'), routers: [file], write: false })
        .errors;
    };
    const rejected = [
      expect.stringMatching(/lookalike\.ts:6: cannot read this router entry statically/),
    ];
    expect(read('helpers.query()')).toEqual(rejected); // a method of a local object
    expect(read('factories.query()')).toEqual(rejected); // a namespace import of a local module
    expect(read('q()')).toEqual(rejected); // a local export imported under another name
    // A local export imported under the same name as the core constructor.
    const sameName = path.join(dir, 'samename.ts');
    writeFileSync(
      sameName,
      [
        "import { Router } from '@rpc-effect/core';",
        "import { query } from './factories.js';",
        'export const SameNameRouter = Router.make({ odd: query() });',
        '',
      ].join('\n'),
    );
    expect(
      generate({ project: path.join(dir, 'tsconfig.json'), routers: [sameName], write: false })
        .errors,
    ).toEqual([expect.stringMatching(/samename\.ts:3: cannot read this router entry statically/)]);
    // A local `query` in a directory whose package.json has no `name`.
    mkdirSync(path.join(dir, 'unnamed'), { recursive: true });
    writeFileSync(
      path.join(dir, 'unnamed', 'package.json'),
      '{ "private": true, "type": "module" }\n',
    );
    writeFileSync(
      path.join(dir, 'unnamed', 'factories.ts'),
      readFileSync(path.join(dir, 'factories.ts'), 'utf8'),
    );
    const unnamed = path.join(dir, 'unnamedrouter.ts');
    writeFileSync(
      unnamed,
      [
        "import { Router } from '@rpc-effect/core';",
        "import { query } from './unnamed/factories.js';",
        'export const UnnamedRouter = Router.make({ odd: query() });',
        '',
      ].join('\n'),
    );
    expect(
      generate({ project: path.join(dir, 'tsconfig.json'), routers: [unnamed], write: false })
        .errors,
    ).toEqual([
      expect.stringMatching(/unnamedrouter\.ts:3: cannot read this router entry statically/),
    ]);
    // Another package's export imported under a core constructor's name.
    const borrowed = path.join(dir, 'borrowed.ts');
    writeFileSync(
      borrowed,
      [
        "import { Effect, identity as query, Schema } from 'effect';",
        "import { Procedure, Router } from '@rpc-effect/core';",
        'export const BorrowedRouter = Router.make({',
        "  hello: query(Procedure.output(Schema.String).query(() => Effect.succeed('hello'))),",
        '});',
        '',
      ].join('\n'),
    );
    expect(
      generate({ project: path.join(dir, 'tsconfig.json'), routers: [borrowed], write: false })
        .errors,
    ).toEqual([expect.stringMatching(/borrowed\.ts:4: cannot read this router entry statically/)]);
  });

  it('type-checks both generated modules', () => {
    expect(typeCheck(dir)).toBe('');
  });

  it('a generated overlay left behind after the handler changed is a compile error', () => {
    const source = path.join(dir, 'router.ts');
    const original = readFileSync(source, 'utf8');
    try {
      writeFileSync(source, original.replace('Fx.succeed(n * 2)', 'Fx.succeed(`${n * 2}`)'));
      const diagnostics = typeCheck(dir);
      expect(diagnostics).toContain(
        "the output schema of 'double' does not accept what its handler returns",
      );
      const check = generate({
        project: path.join(dir, 'tsconfig.json'),
        routers: [source],
        write: false,
      });
      expect(check.files.some((file) => file.changed)).toBe(true);
    } finally {
      writeFileSync(source, original);
    }
  });

  it('a generated overlay left behind after the source dropped .error(...) is a compile error', () => {
    const server = readFileSync(path.join(dir, 'router.gen.ts'), 'utf8');
    expect(server).toContain('checked: { output: __Schema.Number, defects: [] }');
    const source = path.join(dir, 'router.ts');
    const original = readFileSync(source, 'utf8');
    try {
      writeFileSync(source, original.replace('    .error(Missing)\n', ''));
      expect(typeCheck(dir)).toContain(
        "the error schema of 'checked' does not cover what its handler fails with (Missing)",
      );
    } finally {
      writeFileSync(source, original);
    }
  });

  it('a generated overlay left behind after the handler gained a failure is a compile error', () => {
    const source = path.join(dir, 'router.ts');
    const original = readFileSync(source, 'utf8');
    try {
      writeFileSync(
        source,
        original.replace(
          'Fx.succeed(n * 2)',
          'n < 0 ? Fx.fail(new Missing({ id: n })) : Fx.succeed(n * 2)',
        ),
      );
      expect(typeCheck(dir)).toContain(
        "the error schema of 'double' does not cover what its handler fails with (Missing)",
      );
    } finally {
      writeFileSync(source, original);
    }
    expect(typeCheck(dir)).toBe('');
  });
});
