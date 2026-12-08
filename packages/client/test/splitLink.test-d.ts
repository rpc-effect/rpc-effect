import { query, Router, subscription } from '@rpc-effect/core';
import { Effect, Schema, Stream } from 'effect';
import { describe, expectTypeOf, it } from 'vite-plus/test';
import {
  createClient,
  httpBatchLink,
  httpLink,
  localLink,
  splitLink,
  wsLink,
  type inferClientError,
  type RpcDefect,
  type RpcInterrupted,
  type RpcTransportError,
} from '../src/index.js';

class Missing extends Schema.TaggedError<Missing>()('Missing', { id: Schema.String }) {}

const router = Router.make({
  get: query({ payload: { id: Schema.String }, success: Schema.String, error: Missing }),
  ticks: subscription({ success: Schema.Finite }),
});

describe('splitLink types', () => {
  it('composes network links and preserves procedure return and error types', () => {
    const client = createClient(router, {
      link: splitLink({
        condition: (op) => op.kind === 'subscription',
        true: wsLink({ url: 'ws://localhost:3000/rpc' }),
        false: httpBatchLink({ url: 'http://localhost:3000/rpc' }),
      }),
    });

    expectTypeOf(client.get).toEqualTypeOf<
      (
        input: { readonly id: string },
        options?: {
          readonly signal?: AbortSignal | undefined;
          readonly headers?: import('effect/http').Headers.Input | undefined;
        },
      ) => Promise<string>
    >();
    expectTypeOf(client.ticks).returns.toEqualTypeOf<AsyncIterable<number>>();
    expectTypeOf<inferClientError<typeof router.record.get>>().toEqualTypeOf<
      Missing | RpcDefect | RpcTransportError | RpcInterrupted
    >();
  });

  it('preserves localLink handler exhaustiveness checks', () => {
    const fullHandlers = router.group.toLayer({
      get: ({ id }) => Effect.succeed(id),
      ticks: () => Stream.make(1, 2),
    });

    const partialRouter = Router.make({
      get: query({ payload: { id: Schema.String }, success: Schema.String, error: Missing }),
    });
    const partialHandlers = partialRouter.group.toLayer({
      get: ({ id }) => Effect.succeed(id),
    });

    // Valid: fullHandlers covers all procedures of `router`.
    const valid = createClient(router, {
      link: splitLink({
        condition: (op) => op.kind === 'query',
        true: localLink({ handlers: fullHandlers }),
        false: httpLink({ url: 'http://localhost:3000/rpc' }),
      }),
    });
    expectTypeOf(valid.get).returns.toEqualTypeOf<Promise<string>>();

    // Invalid: partialHandlers misses `ticks`.
    createClient(router, {
      // @ts-expect-error -- `localLink` branch does not implement `ticks`
      link: splitLink({
        condition: (op) => op.kind === 'query',
        true: localLink({ handlers: partialHandlers }),
        false: httpLink({ url: 'http://localhost:3000/rpc' }),
      }),
    });
  });
});
