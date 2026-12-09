// Type tests: Next.js route handler compatibility, server action input/output/error types.
import { Procedure, query, Router } from '@rpc-effect/core';
import type { ClientError, RpcDefect, RpcInterrupted, RpcTransportError } from '@rpc-effect/core';
import { Handlers } from '@rpc-effect/server';
import { Context, Effect, Layer, Schema } from 'effect';
import type { Exit } from 'effect';
import { RpcMiddleware } from 'effect/rpc';
import type { NextRequest } from 'next/server.js'; // NodeNext ESM: next has no `exports` map
import { describe, expectTypeOf, test } from 'vite-plus/test';
import {
  createNextRpcClient,
  createRouteHandler,
  createRscHelpers,
  createServerActionCaller,
  decodeActionResult,
  unwrapActionResult,
  useServerAction,
  type ActionPath,
  type EncodedActionResult,
  type inferActionClientError,
  type inferActionError,
  type inferActionOutput,
  type RouteHandler,
  type ServerAction,
  type ServerActionStatus,
} from '../src/index.js';
import {
  appRouter,
  makeFixture,
  type AppRouter,
  type Forbidden,
  type Post,
  type PostNotFound,
} from './fixtures.js';

const { handlers } = makeFixture();

describe('createRouteHandler', () => {
  test('GET / POST are Next.js App Router route handlers', () => {
    const { GET, POST } = createRouteHandler(appRouter, { handlers });
    expectTypeOf(POST).toExtend<(req: NextRequest) => Promise<Response>>();
    expectTypeOf(GET).toExtend<(req: NextRequest) => Promise<Response>>();
    // Next passes a second `{ params }` argument to dynamic routes: extra args are fine
    expectTypeOf(POST).toExtend<
      (req: NextRequest, ctx: { params: Promise<{ rpc?: string[] }> }) => Promise<Response>
    >();
    expectTypeOf(POST).toExtend<(req: Request) => Promise<Response>>();
  });

  test('the handlers layer must implement the whole router', () => {
    expectTypeOf(createRouteHandler<typeof appRouter>)
      .parameter(1)
      .toHaveProperty('handlers');
    // @ts-expect-error - not a handler layer of this router
    createRouteHandler(appRouter, { handlers: 'nope' });
    // @ts-expect-error - path must start with a slash
    createRouteHandler(appRouter, { handlers, path: 'api/rpc' });
  });

  test('handlers may require the services of a Handlers.withContext context', () => {
    class RequestId extends Context.Service<RequestId, string>()('RequestId') {}
    const router = Router.make({ echo: Procedure.output(Schema.String).query(() => RequestId) });
    const handlersNeedingRequestId = Handlers.fromProcedures(router);
    const context = Effect.succeed(Context.make(RequestId, 'r-1'));
    expectTypeOf(
      createRouteHandler(router, {
        handlers: Handlers.withContext(handlersNeedingRequestId, context),
      }),
    ).toEqualTypeOf<RouteHandler>();
    // @ts-expect-error - without `withContext`, RequestId is an unmet requirement of the handlers
    createRouteHandler(router, { handlers: handlersNeedingRequestId });
  });
});

describe('server actions', () => {
  const actions = createServerActionCaller(appRouter, { handlers });

  test('actions carry the procedure input / output / error', () => {
    const byId = actions('post.byId');
    expectTypeOf(byId).parameters.toEqualTypeOf<[input: { readonly id: number }]>();
    expectTypeOf(byId).returns.resolves.toExtend<EncodedActionResult<Post, PostNotFound>>();
    expectTypeOf<inferActionOutput<typeof byId>>().toEqualTypeOf<Post>();
    expectTypeOf<inferActionError<typeof byId>>().toEqualTypeOf<PostNotFound>();
    // no input: the argument is optional
    expectTypeOf(actions('post.count')).toBeCallableWith();
    // nested form has the same type
    expectTypeOf(actions.nested.post.create).toEqualTypeOf<
      ServerAction<AppRouter['record']['post']['create']>
    >();
    expectTypeOf<inferActionError<typeof actions.nested.post.create>>().toEqualTypeOf<Forbidden>();
  });

  test('subscriptions are not action paths', () => {
    expectTypeOf<ActionPath<AppRouter>>().toEqualTypeOf<
      'boom' | 'post.byId' | 'post.list' | 'post.create' | 'post.count' | 'post.whoami'
    >();
    // @ts-expect-error - subscriptions cannot be server actions
    actions('ticks');
    // @ts-expect-error - unknown path
    actions('post.nope');
    // @ts-expect-error - wrong input
    void actions('post.byId')({ id: '1' });
  });

  test('decodeActionResult: Exit<A, ClientError<E>>', async () => {
    const encoded = await actions('post.byId')({ id: 1 });
    const exit = decodeActionResult(appRouter, 'post.byId', encoded);
    expectTypeOf(exit).toEqualTypeOf<Exit.Exit<Post, ClientError<PostNotFound>>>();
    expectTypeOf<ClientError<PostNotFound>>().toEqualTypeOf<
      PostNotFound | RpcDefect | RpcTransportError | RpcInterrupted
    >();
  });

  test('unwrapActionResult resolves A; its rejection type is ClientError<E>', () => {
    const post = unwrapActionResult(
      appRouter,
      'post.create',
      actions('post.create')({ title: 'x' }),
    );
    expectTypeOf(post).toEqualTypeOf<Promise<Post>>();
    // what `unwrapActionResult` / `client.post.create` reject with
    type Rejection = inferActionClientError<ReturnType<typeof actions<'post.create'>>>;
    expectTypeOf<Rejection>().toEqualTypeOf<
      Forbidden | RpcDefect | RpcTransportError | RpcInterrupted
    >();
  });

  test('useServerAction infers the result types from the action', () => {
    const create = actions('post.create');
    const useIt = () => useServerAction(create, { router: appRouter, path: 'post.create' });
    type Result = ReturnType<typeof useIt>;
    expectTypeOf<Result['data']>().toEqualTypeOf<Post | undefined>();
    expectTypeOf<Result['error']>().toEqualTypeOf<ClientError<Forbidden> | null>();
    expectTypeOf<Result['status']>().toEqualTypeOf<ServerActionStatus>();
    expectTypeOf<Result['run']>().toEqualTypeOf<
      (input: {
        readonly title: string;
        readonly at?: Date | undefined;
      }) => Promise<Exit.Exit<Post, ClientError<Forbidden>>>
    >();
  });

  test('useServerAction rejects a path whose result type differs from the action', () => {
    const create = actions('post.create'); // Post | Forbidden
    // Same output (Post), different error (PostNotFound):
    // @ts-expect-error path must be the procedure the action calls
    useServerAction(create, { router: appRouter, path: 'post.byId' });
    // Different output (string):
    // @ts-expect-error path must be the procedure the action calls
    useServerAction(create, { router: appRouter, path: 'boom' });
    // The matching path is accepted and keeps the action's types.
    const matching = () => useServerAction(create, { router: appRouter, path: 'post.create' });
    expectTypeOf<ReturnType<typeof matching>['data']>().toEqualTypeOf<Post | undefined>();
  });
});

describe('RSC helpers', () => {
  test('rpc is the options proxy; TError is ClientError<E>; caller only with handlers', () => {
    const helpers = createRscHelpers(appRouter, { handlers });
    const options = helpers.rpc.post.byId.queryOptions({ id: 1 });
    helpers.prefetch(options);
    helpers.prefetch(
      helpers.rpc.post.list.infiniteQueryOptions({}, { getNextPageParam: (p) => p.nextCursor }),
    );
    expectTypeOf(helpers.getQueryClient().getQueryData(options.queryKey)).toEqualTypeOf<
      Post | undefined
    >();
    expectTypeOf(helpers.caller.$promise.post.byId).returns.toEqualTypeOf<Promise<Post>>();
    const external = createRscHelpers(appRouter, { client: helpers.client });
    expectTypeOf(external).not.toHaveProperty('caller');
  });

  test('createNextRpcClient: useRpc is the options proxy of the router', () => {
    const { useRpc } = createNextRpcClient(appRouter, { url: '/api/rpc' });
    type Proxy = ReturnType<typeof useRpc>;
    expectTypeOf<Proxy['post']['byId']['~types']['error']>().toEqualTypeOf<
      ClientError<PostNotFound>
    >();
  });

  test('createNextRpcClient: keyPrefix gives the same proxy type as createRscHelpers', () => {
    const { useRpc } = createNextRpcClient(appRouter, { keyPrefix: 'blog' });
    const rsc = createRscHelpers(appRouter, { handlers }, { keyPrefix: 'blog' });
    expectTypeOf<ReturnType<typeof useRpc>>().toEqualTypeOf<typeof rsc.rpc>();
    const plain = createNextRpcClient(appRouter);
    const plainRsc = createRscHelpers(appRouter, { handlers });
    expectTypeOf<ReturnType<typeof plain.useRpc>>().toEqualTypeOf<typeof plainRsc.rpc>();
  });

  test('requiredForClient middleware is enforced on createNextRpcClient and createRscHelpers', () => {
    class Unauthorized extends Schema.TaggedError<Unauthorized>()('Unauthorized', {}) {}
    class Token extends RpcMiddleware.Service<Token>()('Token', {
      error: Unauthorized,
      requiredForClient: true,
    }) {}
    class Other extends RpcMiddleware.Service<Other>()('Other', { requiredForClient: true }) {}

    const guardedRouter = Router.make({
      secret: query({ success: Schema.String }).middleware(Token),
    });
    class GuardedService extends Context.Service<GuardedService>()('GuardedService', {
      make: Effect.succeed({
        secret: Procedure.output(Schema.String)
          .query(() => Effect.succeed('ok'))
          .middleware(Token),
      }),
    }) {}

    const TokenServer = Layer.succeed(Token)((effect) => effect);
    const TokenClient = RpcMiddleware.layerClient(Token, ({ request, next }) => next(request));
    const OtherClient = RpcMiddleware.layerClient(Other, ({ request, next }) => next(request));
    const guardedHandlers = Layer.merge(
      Handlers.make(guardedRouter, { secret: () => Effect.succeed('ok') }),
      TokenServer,
    );
    const guardedServiceHandlers = Layer.merge(Handlers.fromService(GuardedService), TokenServer);

    // createNextRpcClient: omitting options or middleware is a type error
    // @ts-expect-error - options (with middleware) is required for guardedRouter
    createNextRpcClient(guardedRouter);
    // @ts-expect-error - middleware is required
    createNextRpcClient(guardedRouter, { url: '/api/rpc' });
    // @ts-expect-error - wrong middleware layer
    createNextRpcClient(guardedRouter, { middleware: OtherClient });

    const okClient = createNextRpcClient(guardedRouter, {
      middleware: TokenClient,
      keyPrefix: 'sec',
    });
    expectTypeOf<ReturnType<typeof okClient.useRpc>['secret']['~types']['error']>().toEqualTypeOf<
      ClientError<Unauthorized>
    >();

    // Router service preserves middleware requirement and router-service inference
    // @ts-expect-error - options (with middleware) is required for GuardedService
    createNextRpcClient(GuardedService);
    // @ts-expect-error - middleware is required for GuardedService
    createNextRpcClient(GuardedService, { url: '/api/rpc' });
    const okServiceClient = createNextRpcClient(GuardedService, {
      middleware: TokenClient,
      keyPrefix: 'svc',
    });
    expectTypeOf<
      ReturnType<typeof okServiceClient.useRpc>['secret']['~types']['error']
    >().toEqualTypeOf<ClientError<Unauthorized>>();

    // Router requiring no client middleware keeps options optional
    createNextRpcClient(appRouter);
    createNextRpcClient(appRouter, { url: '/api/rpc' });

    // createRscHelpers: omitting client middleware from both handlers and middleware is a type error
    // @ts-expect-error - client middleware missing from both handlers and middleware
    createRscHelpers(guardedRouter, { handlers: guardedHandlers });
    // @ts-expect-error - wrong client middleware
    createRscHelpers(guardedRouter, { handlers: guardedHandlers, middleware: OtherClient });
    // Valid: separate handlers + middleware
    const rscSeparate = createRscHelpers(
      guardedRouter,
      { handlers: guardedHandlers, middleware: TokenClient },
      { keyPrefix: 'sec' },
    );
    expectTypeOf<ReturnType<typeof okClient.useRpc>>().toEqualTypeOf<typeof rscSeparate.rpc>();
    // Valid: handlers layer already provides Caller.Requirements (including TokenClient)
    const rscCombined = createRscHelpers(guardedRouter, {
      handlers: Layer.merge(guardedHandlers, TokenClient),
    });
    expectTypeOf(rscCombined.caller.$promise.secret).returns.toEqualTypeOf<Promise<string>>();
    // Valid: { client } source uses an already-typed client
    const rscFromClient = createRscHelpers(guardedRouter, { client: okClient.createClient() });
    expectTypeOf(rscFromClient).not.toHaveProperty('caller');

    // Router service with createRscHelpers
    // @ts-expect-error - client middleware missing for GuardedService
    createRscHelpers(GuardedService, { handlers: guardedServiceHandlers });
    createRscHelpers(GuardedService, {
      handlers: guardedServiceHandlers,
      middleware: TokenClient,
    });
    createRscHelpers(GuardedService, {
      handlers: Layer.merge(guardedServiceHandlers, TokenClient),
    });
  });
});
