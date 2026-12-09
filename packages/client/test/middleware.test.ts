import { Codecs, query, Router, subscription } from '@rpc-effect/core';
import { Effect, Exit, Layer, Schema, Stream } from 'effect';
import { Headers } from 'effect/http';
import { RpcMiddleware } from 'effect/rpc';
import { describe, expect, it } from 'vite-plus/test';
import { createClient, httpLink, localLink } from '../src/index.js';
import { Unauthorized } from './fixtures.js';
import { drain, rejectionOf } from './helpers.js';

/** Middleware with a client-side half: the client attaches a token, the server checks it. */
class Token extends RpcMiddleware.Service<Token>()('Token', {
  error: Unauthorized,
  requiredForClient: true,
}) {}

const router = Router.make({
  secret: query({ success: Schema.String }).middleware(Token),
});

const TokenServer = Layer.succeed(Token)((effect, { headers }) =>
  headers['authorization'] === 'Bearer t0k3n' ? effect : Effect.fail(new Unauthorized()),
);

const tokenClient = (token: string) =>
  RpcMiddleware.layerClient(Token, ({ request, next }) =>
    next({ ...request, headers: Headers.set(request.headers, 'authorization', `Bearer ${token}`) }),
  );

const handlers = Layer.merge(
  router.group.toLayer({ secret: () => Effect.succeed('the secret') }),
  TokenServer,
);

describe('client middleware (requiredForClient)', () => {
  it('runs the middleware layer given to createClient', async () => {
    const client = createClient(router, {
      link: localLink({ handlers }),
      middleware: tokenClient('t0k3n'),
    });
    await expect(client.secret()).resolves.toBe('the secret');
    await client.dispose();
  });

  it('surfaces the middleware typed error', async () => {
    const client = createClient(router, {
      link: localLink({ handlers }),
      middleware: tokenClient('wrong'),
    });
    expect(await rejectionOf(client.secret())).toBeInstanceOf(Unauthorized);
    await client.dispose();
  });

  it('works with network links (middleware is applied before the transport)', async () => {
    const seen: Array<string> = [];
    const client = createClient(router, {
      link: httpLink({
        url: 'http://example.test/rpc',
        fetch: async (_input, init) => {
          seen.push(await new Response(init?.body ?? null).text());
          return new Response('', { status: 503 });
        },
      }),
      middleware: tokenClient('abc'),
    });
    await rejectionOf(client.secret());
    expect(seen.join('')).toContain('Bearer abc');
    await client.dispose();
  });

  it('surfaces client-only middleware failures on unary calls and subscriptions without changing wire codecs', async () => {
    class LocalFailure extends Schema.TaggedError<LocalFailure>()('LocalFailure', {
      reason: Schema.String,
    }) {}
    class LocalGuard extends RpcMiddleware.Service<LocalGuard, { clientError: LocalFailure }>()(
      'LocalGuard',
      { requiredForClient: true },
    ) {}

    const localRouter = Router.make({
      health: query({ success: Schema.String }).middleware(LocalGuard),
      stream: subscription({ success: Schema.Finite }).middleware(LocalGuard),
    });

    const localHandlers = Layer.merge(
      localRouter.group.toLayer({
        health: () => Effect.succeed('ok'),
        stream: () => Stream.fromIterable([1, 2]),
      }),
      Layer.succeed(LocalGuard)((effect) => effect),
    );

    const failingClientMiddleware = RpcMiddleware.layerClient(LocalGuard, () =>
      Effect.fail(new LocalFailure({ reason: 'offline' })),
    );

    const client = createClient(localRouter, {
      link: localLink({ handlers: localHandlers }),
      middleware: failingClientMiddleware,
    });

    const promiseError = await rejectionOf(client.health());
    expect(promiseError).toBeInstanceOf(LocalFailure);
    expect(promiseError).toMatchObject({ _tag: 'LocalFailure', reason: 'offline' });

    const effectError = await Effect.runPromise(Effect.flip(client.$effect.health()));
    expect(effectError).toBeInstanceOf(LocalFailure);
    expect(effectError).toMatchObject({ _tag: 'LocalFailure', reason: 'offline' });

    const { error: streamPromiseError } = await drain(client.stream());
    expect(streamPromiseError).toBeInstanceOf(LocalFailure);
    expect(streamPromiseError).toMatchObject({ _tag: 'LocalFailure', reason: 'offline' });

    const streamEffectError = await Effect.runPromise(
      Effect.flip(Stream.runCollect(client.$effect.stream())),
    );
    expect(streamEffectError).toBeInstanceOf(LocalFailure);
    expect(streamEffectError).toMatchObject({ _tag: 'LocalFailure', reason: 'offline' });

    // Client-only middleware failures are not part of wire/server codecs.
    const healthInfo = localRouter.procedures.get('health');
    if (healthInfo === undefined) throw new Error('expected health procedure');
    expect(() =>
      Codecs.encodeExitSync(healthInfo.rpc, Exit.fail(new LocalFailure({ reason: 'offline' }))),
    ).toThrow(/never/i);

    await client.dispose();
  });
});
