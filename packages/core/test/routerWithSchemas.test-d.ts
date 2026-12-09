import { Context, Data, Effect, Schema, Stream } from 'effect';
import type { Rpc } from 'effect/rpc';
import { describe, expectTypeOf, it } from 'vite-plus/test';
import { Procedure, query, Router } from '../src/index.js';
import type { inferError, inferOutput, ProcedureWithHandler, RouterService } from '../src/index.js';
import { AuthMiddleware, Post, PostNotFound, Unauthorized } from './fixtures.js';

const post = new Post({ id: 1, title: 'Hello', createdAt: new Date(0) });

class Admin extends Context.Service<Admin>()('Admin', {
  make: Effect.succeed({ count: Procedure.query(() => Effect.succeed(3)) }),
}) {}

class App extends Context.Service<App>()('App', {
  make: Effect.succeed({
    byId: Procedure.input({ id: Schema.Finite }).query(({ id }) =>
      id === 1 ? Effect.succeed(post) : Effect.fail(new PostNotFound({ id })),
    ),
    first: Procedure.error(PostNotFound)
      .middleware(AuthMiddleware)
      .query(() => Effect.succeed(post)),
    legacy: query({ success: Schema.String }),
    feed: Procedure.subscription(() => Stream.make(post)),
    admin: Admin,
  }),
}) {}

class DbError extends Schema.TaggedError<DbError>()('DbError', {}) {}

class Database extends Context.Service<
  Database,
  { readonly ready: Effect.Effect<void, DbError>; readonly latest: Effect.Effect<Post> }
>()('Database') {}

class DbRouter extends Context.Service<DbRouter>()('DbRouter', {
  make: Effect.gen(function* () {
    const db = yield* Database;
    yield* db.ready;
    return { latest: Procedure.query(() => db.latest) };
  }),
}) {}

describe('Router.withSchemas types', () => {
  it('replaces the schema types of the given paths only', () => {
    const wrapped = Router.withSchemas(App, {
      byId: { output: Post, error: PostNotFound },
      first: { output: Post },
      admin: { count: { output: Schema.Finite } },
    });
    const out = Router.from(wrapped);
    expectTypeOf(out.record.byId.successSchema).toEqualTypeOf<typeof Post>();
    expectTypeOf<inferError<typeof out.record.byId>>().toEqualTypeOf<PostNotFound>();
    expectTypeOf<inferError<typeof out.record.first>>().toEqualTypeOf<
      PostNotFound | Unauthorized
    >();
    expectTypeOf<inferOutput<typeof out.record.admin.record.count>>().toEqualTypeOf<number>();
    expectTypeOf(out.record.admin.record.count.successSchema).toEqualTypeOf<Schema.Finite>();
    // not given: unchanged (the inferred `Procedure.InferredOutput<Post>` of the stream elements)
    expectTypeOf(out.record.feed).toEqualTypeOf<Router.Of<typeof App>['record']['feed']>();
    expectTypeOf(out.record.legacy).toEqualTypeOf<Router.Of<typeof App>['record']['legacy']>();
    expectTypeOf(out.record.byId).toExtend<
      ProcedureWithHandler<
        'query',
        Schema.Struct<{ id: typeof Schema.Finite }>,
        typeof Post,
        typeof PostNotFound,
        never,
        never,
        never
      >
    >();
  });

  it('over a router service, returns a service (pure for a pure source)', () => {
    const wrapped = Router.withSchemas(App, { byId: { output: Post } });
    expectTypeOf(wrapped).toExtend<Router.Input>();
    expectTypeOf<RouterService.MakeServices<typeof wrapped>>().toEqualTypeOf<never>();
    expectTypeOf<Context.Service.Identifier<typeof wrapped>>().toEqualTypeOf<App>();
    const router = Router.withSchemas(Router.from(App), { byId: { output: Post } });
    expectTypeOf(router.record.byId.successSchema).toEqualTypeOf<typeof Post>();
  });

  it('over an effectful service, keeps its make error and services', () => {
    const wrapped = Router.withSchemas(DbRouter, { latest: { output: Post } });
    type Latest = Rpc.ExtractTag<Router.Rpcs<typeof wrapped>, 'latest'>;
    expectTypeOf<Rpc.Success<Latest>>().toEqualTypeOf<Post>();
    expectTypeOf<RouterService.MakeServices<typeof wrapped>>().toEqualTypeOf<
      RouterService.MakeServices<typeof DbRouter>
    >();
    expectTypeOf<RouterService.MakeServices<typeof wrapped>>().toEqualTypeOf<Database>();
    expectTypeOf<RouterService.MakeError<typeof wrapped>>().toEqualTypeOf<DbError>();
    expectTypeOf(wrapped).toExtend<RouterService.Any>();
    expectTypeOf(wrapped).not.toExtend<Router.Input>();
    // @ts-expect-error -- no such procedure
    Router.withSchemas(DbRouter, { missing: { output: Post } });
  });

  it('rejects paths that are not procedures with handlers', () => {
    // @ts-expect-error -- no such procedure
    Router.withSchemas(App, { missing: { output: Post } });
    // @ts-expect-error -- `legacy` is a schema-only definition
    Router.withSchemas(App, { legacy: { output: Schema.String } });
    // @ts-expect-error -- `output` must be a schema
    Router.withSchemas(App, { byId: { output: 1 } });
    expectTypeOf(Router.withSchemas).toBeFunction();
  });

  it('rejects an output schema that no longer accepts what the handler returns (a stale overlay)', () => {
    // @ts-expect-error -- `byId` returns a `Post`, not a string
    Router.withSchemas(App, { byId: { output: Schema.String } });
    // @ts-expect-error -- nested: `admin.count` returns a number
    Router.withSchemas(App, { admin: { count: { output: Schema.String } } });
    // @ts-expect-error -- subscriptions check the element schema
    Router.withSchemas(App, { feed: { output: Schema.Finite } });
    // @ts-expect-error -- over a router as over a service
    Router.withSchemas(Router.from(App), { byId: { output: Schema.String } });
    Router.withSchemas(Router.make({ v: Procedure.query(() => Effect.void) }), {
      // @ts-expect-error -- a handler that now returns nothing cannot be sent with a Number schema
      v: { output: Schema.Finite },
    });
    // Each schema the overlay may install must accept the value on its own.
    const choose = Math.random() > 0.5;
    Router.withSchemas(App, {
      // @ts-expect-error -- `Schema.String` may be chosen and cannot send a number
      admin: { count: { output: choose ? Schema.Finite : Schema.String } },
    });
    // A wider schema accepts the handler's value.
    Router.withSchemas(App, {
      admin: { count: { output: Schema.Union([Schema.Finite, Schema.String]) } },
    });
    expectTypeOf(Router.withSchemas(App, { feed: { output: Post } })).toExtend<Router.Input>();
  });
});

describe('Router.withSchemas failure check (`defects`)', () => {
  class Gone extends Schema.TaggedError<Gone>()('Gone', {}) {}
  class DbDown extends Data.TaggedError('DbDown')<{}> {}
  const router = Router.make({
    load: Procedure.input({ id: Schema.Finite }).query(({ id }) =>
      id === 0
        ? Effect.fail(new PostNotFound({ id }))
        : id === 1
          ? Effect.fail(new DbDown())
          : Effect.succeed(post),
    ),
    authed: Procedure.middleware(AuthMiddleware).mutation(() => Effect.fail(new Unauthorized())),
    checked: Procedure.error(PostNotFound).query(() => Effect.fail(new PostNotFound({ id: 1 }))),
  });

  it('accepts the overlay the generator writes', () => {
    const generated = Router.withSchemas(router, {
      load: { output: Post, error: PostNotFound, defects: ['DbDown'] },
      // middleware errors are typed by the middleware; an explicit `.error` is not recorded
      authed: { defects: [] },
      checked: { defects: [] },
    });
    expectTypeOf<inferError<typeof generated.record.load>>().toEqualTypeOf<PostNotFound>();
    // a wider error schema is fine
    Router.withSchemas(router, {
      load: { output: Post, error: Schema.Union([PostNotFound, Gone]), defects: ['DbDown'] },
    });
  });

  it('rejects a handler failure the overlay neither types nor lists as a defect', () => {
    // @ts-expect-error -- `DbDown` was added to the handler after generation
    Router.withSchemas(router, { load: { output: Post, error: PostNotFound, defects: [] } });
    // @ts-expect-error -- `PostNotFound` is a schema error now missing from `error`
    Router.withSchemas(router, { load: { output: Post, defects: ['DbDown'] } });
    // Each error schema the overlay may install must cover the failures on its own.
    const choose = Math.random() > 0.5;
    Router.withSchemas(router, {
      // @ts-expect-error -- `Gone` may be chosen and does not cover `PostNotFound`
      load: { output: Post, error: choose ? PostNotFound : Gone, defects: ['DbDown'] },
    });
    // An explicit `.error(...)` added after generation: a stale `error` override no longer covers it.
    const explicit = Router.make({
      load: Procedure.error(Gone).query(() => Effect.fail(new Gone())),
    });
    // @ts-expect-error -- the stale overlay would replace `Gone` with `PostNotFound`
    Router.withSchemas(explicit, { load: { error: PostNotFound, defects: [] } });
    Router.withSchemas(explicit, {
      load: { error: Schema.Union([Gone, PostNotFound]), defects: [] },
    });
    // An old `defects` entry with the declared error's tag does not exempt it.
    // @ts-expect-error -- `Gone` is declared now; the stale `error` would replace it
    Router.withSchemas(explicit, { load: { error: PostNotFound, defects: ['Gone'] } });
    // A `_tag: string` failure has no literal tag to list: it is not checked.
    const loose = Router.make({
      x: Procedure.query(() => Effect.fail({ _tag: 'dynamic' })),
    });
    Router.withSchemas(loose, { x: { defects: [] } });
    // Nor does a template-literal tag (codegen lists none), next to a literal one that is checked.
    const patterned = Router.make({
      x: Procedure.query(() =>
        Effect.fail(
          Math.random() > 0.5
            ? { _tag: `Http404` as `Http${number}` }
            : { _tag: 'Timeout' as const },
        ),
      ),
    });
    Router.withSchemas(patterned, { x: { defects: ['Timeout'] } });
    // @ts-expect-error -- the literal `Timeout` is still checked
    Router.withSchemas(patterned, { x: { defects: [] } });
    // Without `defects` (a hand-written overlay) the failures are not checked.
    const handWritten = Router.withSchemas(router, { load: { output: Post } });
    expectTypeOf<inferOutput<typeof handWritten.record.load>>().toEqualTypeOf<Post>();
  });
});

describe('Router.UnresolvedOutputs', () => {
  it('names the inferred outputs that have no schema yet, at any depth', () => {
    expectTypeOf<Router.UnresolvedOutputs<typeof App>>().toEqualTypeOf<
      'byId' | 'first' | 'feed' | 'admin.count'
    >();
    const partial = Router.withSchemas(App, { byId: { output: Post }, feed: { output: Post } });
    expectTypeOf<Router.UnresolvedOutputs<typeof partial>>().toEqualTypeOf<
      'first' | 'admin.count'
    >();
    const done = Router.withSchemas(partial, {
      first: { output: Post },
      admin: { count: { output: Schema.Finite } },
    });
    expectTypeOf<Router.UnresolvedOutputs<typeof done>>().toEqualTypeOf<never>();
  });

  it('keeps an `any` output unresolved (it still needs a schema)', () => {
    const untyped = Router.make({
      // oxlint-disable-next-line typescript/no-unsafe-return, typescript/no-explicit-any -- an unvalidated result, the case under test
      json: Procedure.query(() => Effect.succeed(JSON.parse('{}'))),
    });
    expectTypeOf<Router.UnresolvedOutputs<typeof untyped>>().toEqualTypeOf<'json'>();
  });

  it('ignores void handlers, failure-only handlers and explicit outputs', () => {
    const router = Router.make({
      ping: Procedure.mutation(() => Effect.void),
      boom: Procedure.query(() => Effect.fail(new PostNotFound({ id: 1 }))),
      count: Procedure.output(Schema.Finite).query(() => Effect.succeed(1)),
      legacy: query({ success: Schema.String }),
    });
    expectTypeOf<Router.UnresolvedOutputs<typeof router>>().toEqualTypeOf<never>();
  });
});
