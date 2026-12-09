// Copied schema bindings and the generator's own locals (`__i<n>`, `__r<n>`) share one namespace:
// a binding named like a generated local must not produce duplicate top-level declarations.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { generate } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

let dir: string;
let result: GenerateResult;
let exportName: GenerateResult;

beforeAll(() => {
  dir = copyFixture('generated-names');
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
  exportName = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'exportName.ts')],
  });
});
afterAll(() => {
  removeDir(dir);
});

describe('generated local names', () => {
  it('do not collide with copied bindings of the same name', () => {
    expect(result.errors).toEqual([]);
    const client = result.files.find((file) => file.path.endsWith('router.client.gen.ts'));
    expect(client?.content).toContain('__Schema.suspend(');
    // A binding used only as a computed key is imported too.
    expect(client?.content).toMatch(/import \{[^}]*\bdynamicKey\b[^}]*\} from '\.\/schemas\.js'/);
    expect(typeCheck(dir)).toBe('');
  });

  it('do not collide with the exported router name', () => {
    expect(exportName.errors).toEqual([]);
    const client = exportName.files.find((file) => file.path.endsWith('exportName.client.gen.ts'));
    expect(client?.content).toContain('export const __r0 = ');
    expect(client?.content).not.toMatch(/^const __r0\b/m);
    expect(typeCheck(dir)).toBe('');
  });

  it('report an uncopyable root middleware as an error of its file', () => {
    const local = generate({
      project: path.join(dir, 'tsconfig.json'),
      routers: [path.join(dir, 'localMiddleware.ts'), path.join(dir, 'exportName.ts')],
      write: false,
    });
    expect(local.errors).toEqual([
      expect.stringMatching(/localMiddleware\.ts.*Local is a class declared next to the router/),
    ]);
    expect(local.files.map((file) => path.basename(file.path))).toEqual([
      'exportName.gen.ts',
      'exportName.client.gen.ts',
    ]);
  });
});
