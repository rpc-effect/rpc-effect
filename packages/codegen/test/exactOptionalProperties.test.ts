// Regression for issue #51: preserve exactOptionalPropertyTypes semantics in generated schemas
// (`Schema.optionalKey` for `x?: T` vs `Schema.optional` for `x?: T | undefined`).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { Schema } from 'effect';
import type { Router } from '@rpc-effect/core';
import { generate } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

let dir: string;
let sourceTypeCheck: string;
let result: GenerateResult;

const load = async <T>(file: string): Promise<T> =>
  // oxlint-disable-next-line typescript/no-unsafe-return -- generated modules, type-checked by a test
  await import(pathToFileURL(path.join(dir, file)).href);

beforeAll(() => {
  dir = copyFixture('exact-optional-properties');
  sourceTypeCheck = typeCheck(dir);
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});

afterAll(() => {
  removeDir(dir);
});

describe('exact optional-property semantics', () => {
  it('emits optionalKey for exact optional fields and optional when undefined is explicit', () => {
    expect(result.errors).toEqual([]);
    const client = readFileSync(path.join(dir, 'router.client.gen.ts'), 'utf8');
    const server = readFileSync(path.join(dir, 'router.gen.ts'), 'utf8');
    for (const code of [client, server]) {
      expect(code).toContain('child: __Schema.optionalKey(__Schema.suspend(');
      expect(code).toContain('child: __Schema.optional(__Schema.suspend(');
      expect(code).toContain('nick: __Schema.optionalKey(__Schema.String)');
      expect(code).toContain('bio: __Schema.optional(__Schema.String)');
      expect(code).toContain('deletedAt: __Schema.optionalKey(__Schema.NullOr(__Schema.Date))');
      expect(code).toContain('archivedAt: __Schema.optional(__Schema.NullOr(__Schema.Date))');
      expect(code).toContain('reserved: __Schema.optionalKey(__Schema.Undefined)');
    }
  });

  it('type-checks source and both generated modules under exactOptionalPropertyTypes', () => {
    expect(sourceTypeCheck).toBe('');
    expect(typeCheck(dir)).toBe('');
  });

  it('matches runtime acceptance and rejection of absent, present, null and explicit undefined values', async () => {
    const contract = await load<{ readonly AppRouter: Router.Any }>('router.client.gen.ts');
    const schemaOf = (name: string): Schema.Codec<unknown> => {
      const info = contract.AppRouter.procedures.get(name);
      if (info === undefined) throw new Error(`missing procedure ${name}`);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime decode check against the generated success schema
      return info.rpc.successSchema as unknown as Schema.Codec<unknown>;
    };

    const decodeTree = Schema.decodeUnknownSync(schemaOf('tree'));
    expect(decodeTree({})).toEqual({});
    expect(decodeTree({ child: {} })).toEqual({ child: {} });
    expect(() => decodeTree({ child: undefined })).toThrow(/Expected object|undefined/i);

    const decodeTreeU = Schema.decodeUnknownSync(schemaOf('treeOrUndefined'));
    expect(decodeTreeU({})).toEqual({});
    expect(decodeTreeU({ child: undefined })).toEqual({ child: undefined });
    expect(decodeTreeU({ child: { child: undefined } })).toEqual({
      child: { child: undefined },
    });

    const profileSchema = schemaOf('profile');
    const decodeProfile = Schema.decodeUnknownSync(profileSchema);
    const date = new Date('2026-01-02T03:04:05.000Z');
    expect(decodeProfile({})).toEqual({});
    expect(
      decodeProfile({ nick: 'ada', bio: undefined, deletedAt: null, archivedAt: undefined }),
    ).toEqual({
      nick: 'ada',
      bio: undefined,
      deletedAt: null,
      archivedAt: undefined,
    });
    expect(decodeProfile({ deletedAt: date, archivedAt: null, reserved: undefined })).toEqual({
      deletedAt: date,
      archivedAt: null,
      reserved: undefined,
    });
    expect(() => decodeProfile({ nick: undefined })).toThrow(/Expected string/i);
    expect(() => decodeProfile({ deletedAt: undefined })).toThrow(/Expected/i);

    // JSON codec round-trips Date and optional values cleanly.
    const jsonProfile = Schema.toCodecJson(profileSchema);
    const encoded = Schema.encodeUnknownSync(jsonProfile)({ deletedAt: date, nick: 'ada' });
    expect(encoded).toEqual({ deletedAt: date.toISOString(), nick: 'ada' });
    expect(Schema.decodeSync(jsonProfile)(encoded)).toEqual({
      deletedAt: date,
      nick: 'ada',
    });
  });

  it('keeps `x?: T` as Schema.optional outside exact mode (even without strictNullChecks)', () => {
    const loose = generate({
      project: path.join(dir, 'tsconfig.loose.json'),
      routers: [path.join(dir, 'router.ts')],
      write: false,
    });
    expect(loose.errors).toEqual([]);
    const client = loose.files.find((file) => file.path.endsWith('router.client.gen.ts'));
    expect(client?.content).toContain('nick: __Schema.optional(__Schema.String)');
    expect(client?.content).not.toContain('optionalKey');
  });
});
