// Mirrors the golden-path workflow in packages/codegen/README.md so documentation stays accurate.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, httpLink, RpcDefect } from '@rpc-effect/client';
import { Router } from '@rpc-effect/core';
import type { RouterService } from '@rpc-effect/core';
import { Handlers, toWebHandler } from '@rpc-effect/server';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { createGenerator, generate, runCommand } from '../src/index.js';
import type { GenerateResult } from '../src/index.js';
import { typeCheck } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));

let dir = '';
let generated: GenerateResult;

beforeAll(() => {
  const root = path.join(here, '.tmp');
  mkdirSync(root, { recursive: true });
  dir = mkdtempSync(path.join(root, 'readme-'));

  writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          exactOptionalPropertyTypes: true,
          verbatimModuleSyntax: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ['./**/*.ts'],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    path.join(dir, 'models.ts'),
    `import { Data, Schema } from 'effect';

export class Post extends Schema.Class<Post>('Post')({
  id: Schema.Finite,
  title: Schema.String,
}) {}

export class PostNotFound extends Schema.TaggedError<PostNotFound>()('PostNotFound', {
  id: Schema.Finite,
}) {}

export class DbError extends Data.TaggedError('DbError')<{ readonly message: string }> {}
`,
  );

  writeFileSync(
    path.join(dir, 'router.ts'),
    `import { Context, Effect, Schema } from 'effect';
import { Procedure } from '@rpc-effect/core';
import { DbError, Post, PostNotFound } from './models.js';

const findPost = (id: number): Effect.Effect<Post, PostNotFound | DbError> =>
  id === 1
    ? Effect.succeed(new Post({ id, title: 'Hello' }))
    : id === 0
      ? Effect.fail(new DbError({ message: 'offline' }))
      : Effect.fail(new PostNotFound({ id }));

export class AppRouter extends Context.Service<AppRouter>()('AppRouter', {
  make: Effect.succeed({
    byId: Procedure.input({ id: Schema.Finite }).query(
      Effect.fn(function* ({ id }) {
        const post = yield* findPost(id);
        return post;
      }),
    ),
  }),
}) {}
`,
  );

  generated = generate({
    project: path.join(dir, 'tsconfig.json'),
    routers: [path.join(dir, 'router.ts')],
  });
});

afterAll(() => {
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

describe('README workflow', () => {
  it('generates server overlay and handler-free client contract that type-check cleanly', () => {
    expect(generated.files.map((f) => path.basename(f.path)).toSorted()).toEqual([
      'router.client.gen.ts',
      'router.gen.ts',
    ]);

    const serverGen = readFileSync(path.join(dir, 'router.gen.ts'), 'utf8');
    const clientGen = readFileSync(path.join(dir, 'router.client.gen.ts'), 'utf8');

    expect(serverGen).toContain('Router.withSchemas');
    expect(clientGen).toContain('PostNotFound');
    // Non-schema Data.TaggedError is excluded from the wire contract.
    expect(clientGen).not.toContain('DbError');
    expect(typeCheck(dir)).toBe('');
  });

  it('serves the generated server overlay and calls it through the generated client contract', async () => {
    const models: unknown = await import(pathToFileURL(path.join(dir, 'models.ts')).href);
    const serverMod: unknown = await import(pathToFileURL(path.join(dir, 'router.gen.ts')).href);
    const clientMod: unknown = await import(
      pathToFileURL(path.join(dir, 'router.client.gen.ts')).href
    );

    const PostCtor: unknown =
      typeof models === 'object' && models !== null ? Reflect.get(models, 'Post') : undefined;
    const PostNotFoundCtor: unknown =
      typeof models === 'object' && models !== null
        ? Reflect.get(models, 'PostNotFound')
        : undefined;
    const ServerRouter: unknown =
      typeof serverMod === 'object' && serverMod !== null
        ? Reflect.get(serverMod, 'AppRouter')
        : undefined;
    const ClientRouter: unknown =
      typeof clientMod === 'object' && clientMod !== null
        ? Reflect.get(clientMod, 'AppRouter')
        : undefined;

    if (
      typeof PostCtor !== 'function' ||
      typeof PostNotFoundCtor !== 'function' ||
      !Router.isService(ServerRouter) ||
      !Router.isRouter(ClientRouter)
    ) {
      throw new Error('generated README modules did not expose expected exports');
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `router.gen.ts` exports a pure router service with no make error or services
    const pureServer = ServerRouter as RouterService.Pure;
    const web = await toWebHandler(pureServer, {
      handlers: Handlers.fromService(pureServer),
    });
    const client = createClient(ClientRouter, {
      link: httpLink({
        url: 'http://localhost:3000/rpc',
        fetch: (input, init) => web.handler(new Request(input, init)),
      }),
    });
    const byId: unknown = Reflect.get(client, 'byId');
    if (typeof byId !== 'function') throw new Error('expected client.byId procedure');

    try {
      const post: unknown = await Promise.resolve(byId({ id: 1 }));
      expect(post).toBeInstanceOf(PostCtor);
      expect(
        typeof post === 'object' && post !== null ? Reflect.get(post, 'title') : undefined,
      ).toBe('Hello');

      const notFound: unknown = await Promise.resolve(byId({ id: 99 })).catch((e: unknown) => e);
      expect(notFound).toBeInstanceOf(PostNotFoundCtor);

      const defect: unknown = await Promise.resolve(byId({ id: 0 })).catch((e: unknown) => e);
      expect(defect).toBeInstanceOf(RpcDefect);
    } finally {
      await client.dispose();
      await web.dispose();
    }
  });

  it('supports --check via runCommand and createGenerator incremental reruns', () => {
    const routerFile = path.join(dir, 'router.ts');
    const out: Array<string> = [];
    const err: Array<string> = [];

    const code = runCommand(['--check', '--project', path.join(dir, 'tsconfig.json'), routerFile], {
      cwd: dir,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    expect(code).toBe(0);
    expect(err).toEqual([]);

    const generator = createGenerator({
      project: path.join(dir, 'tsconfig.json'),
      routers: [routerFile],
    });
    try {
      const rerun = generator.run();
      expect(rerun.files.every((f) => !f.changed)).toBe(true);
    } finally {
      generator.close();
    }
  });
});
