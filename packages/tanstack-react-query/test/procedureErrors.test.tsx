// @vitest-environment jsdom
// Port of trpc/packages/tanstack-react-query/test/procedureErrors.test.tsx: in effect-trpc the
// procedure error union is the set of `Schema.TaggedError` classes it declares, so `error` is
// `ClientError<E>` and can be narrowed by `_tag` / `instanceof`.
import { createClient, localLink } from '@rpc-effect/client';
import {
  mutation as defineMutation,
  query as defineQuery,
  Router,
  RpcDefect,
  subscription as defineSubscription,
  type ClientError,
} from '@rpc-effect/core';
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { Effect, Layer, Schema, Stream } from 'effect';
import { RpcMiddleware } from 'effect/rpc';
import * as React from 'react';
import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import { createRpcContext, useSubscription } from '../src/index.js';
import { Forbidden, PostNotFound } from './fixtures.js';
import { testReactResource, waitFor } from './helpers.js';

const describeError = (error: ClientError<PostNotFound | Forbidden>): string => {
  switch (error._tag) {
    case 'PostNotFound':
      return `not found ${error.id}`;
    case 'Forbidden':
      return `forbidden ${error.reason}`;
    case '@rpc-effect/RpcDefect':
      return `defect ${error.message}`;
    case '@rpc-effect/RpcTransportError':
      return 'transport';
    case '@rpc-effect/RpcInterrupted':
      return 'interrupted';
    default:
      return error satisfies never;
  }
};

describe('procedure errors', () => {
  test('queryOptions surfaces the procedure error union as class instances', async () => {
    await using ctx = await testReactResource();
    const errors: Array<unknown> = [];

    function MyComponent({ id }: { id: number }) {
      const rpc = ctx.useRpc();
      const query = useQuery(rpc.post.byId.queryOptions({ id }));
      expectTypeOf(query.error).toEqualTypeOf<ClientError<PostNotFound | Forbidden> | null>();
      if (!query.error) return <>...</>;
      errors.push(query.error);
      return <pre>{describeError(query.error)}</pre>;
    }

    const utils = ctx.renderApp(<MyComponent id={404} />);
    await waitFor(() => {
      expect(utils.container.textContent).toBe('not found 404');
    });
    expect(errors.at(-1)).toBeInstanceOf(PostNotFound);

    ctx.rerenderApp(utils, <MyComponent id={403} />);
    await waitFor(() => {
      expect(utils.container.textContent).toBe('forbidden private');
    });
    expect(errors.at(-1)).toBeInstanceOf(Forbidden);
  });

  test('a handler defect arrives as RpcDefect', async () => {
    await using ctx = await testReactResource();
    const errors: Array<unknown> = [];

    function MyComponent() {
      const rpc = ctx.useRpc();
      const query = useQuery(rpc.boom.queryOptions());
      expectTypeOf(query.error).toEqualTypeOf<ClientError<never> | null>();
      errors.push(query.error);
      return <pre>{query.error?._tag ?? '...'}</pre>;
    }

    const utils = ctx.renderApp(<MyComponent />);
    await waitFor(() => {
      expect(utils.container.textContent).toBe('@rpc-effect/RpcDefect');
    });
    const defect = errors.at(-1);
    expect(defect).toBeInstanceOf(RpcDefect);
    expect(defect).toMatchObject({ message: expect.stringContaining('kaboom') });
  });

  test('client-only middleware errors surface with narrowed types in query, mutation and subscription hooks', async () => {
    class LocalFailure extends Schema.TaggedError<LocalFailure>()('LocalFailure', {
      reason: Schema.String,
    }) {}
    class LocalGuard extends RpcMiddleware.Service<LocalGuard, { clientError: LocalFailure }>()(
      'LocalGuard',
      { requiredForClient: true },
    ) {}

    const guardedRouter = Router.make({
      health: defineQuery({ success: Schema.String }).middleware(LocalGuard),
      save: defineMutation({ success: Schema.String }).middleware(LocalGuard),
      watch: defineSubscription({ success: Schema.Finite }).middleware(LocalGuard),
    });

    const handlers = Layer.merge(
      guardedRouter.group.toLayer({
        health: () => Effect.succeed('ok'),
        save: () => Effect.succeed('saved'),
        watch: () => Stream.fromIterable([1]),
      }),
      Layer.succeed(LocalGuard)((effect) => effect),
    );

    const client = createClient(guardedRouter, {
      link: localLink({ handlers }),
      middleware: RpcMiddleware.layerClient(LocalGuard, () =>
        Effect.fail(new LocalFailure({ reason: 'blocked' })),
      ),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { RpcProvider, useRpc } = createRpcContext<typeof guardedRouter>();
    const seen: Array<unknown> = [];

    function MyComponent() {
      const rpc = useRpc();
      const q = useQuery(rpc.health.queryOptions());
      const m = useMutation(rpc.save.mutationOptions());
      const { mutate } = m;
      const sub = useSubscription(rpc.watch.subscriptionOptions());
      expectTypeOf(q.error).toEqualTypeOf<ClientError<LocalFailure> | null>();
      expectTypeOf(m.error).toEqualTypeOf<ClientError<LocalFailure> | null>();
      React.useEffect(() => {
        mutate();
      }, [mutate]);
      React.useEffect(() => {
        if (q.error) seen.push(q.error);
        if (m.error) seen.push(m.error);
        if (sub.status === 'error') seen.push(sub.error);
      }, [q.error, m.error, sub.status, sub.error]);
      return (
        <pre>
          {q.error?._tag ?? '...'}|{m.error?._tag ?? '...'}|
          {sub.status === 'error' ? sub.error._tag : sub.status}
        </pre>
      );
    }

    const utils = render(
      <QueryClientProvider client={queryClient}>
        <RpcProvider client={client} queryClient={queryClient}>
          <MyComponent />
        </RpcProvider>
      </QueryClientProvider>,
    );

    try {
      await waitFor(() => {
        expect(utils.container.textContent).toBe('LocalFailure|LocalFailure|LocalFailure');
      });
      expect(seen.every((err) => err instanceof LocalFailure)).toBe(true);
    } finally {
      utils.unmount();
      queryClient.clear();
      await client.dispose();
    }
  });
});
