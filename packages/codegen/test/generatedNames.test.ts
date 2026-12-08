// Copied schema bindings and the generator's own locals (`__i<n>`, `__r<n>`) share one namespace:
// a binding named like a generated local must not produce duplicate top-level declarations.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { generate } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { copyFixture, removeDir, typeCheck } from './helpers.js';

let dir: string;
let result: GenerateResult;

beforeAll(() => {
  dir = copyFixture('generated-names');
  result = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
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
});
