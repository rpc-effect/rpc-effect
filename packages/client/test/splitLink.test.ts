import { mutation, query, Router, subscription } from '@rpc-effect/core';
import { Context, Effect, Exit, Layer, Schema, Stream } from 'effect';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  createClient,
  httpBatchLink,
  Link,
  localLink,
  RpcDefect,
  RpcInterrupted,
  RpcTransportError,
  splitLink,
  wsLink,
  type SplitLinkOperation,
} from '../src/index.js';
import { appRouter, NotFound, User } from './fixtures.js';
import { drain, rejectionOf } from './helpers.js';
import { startServer, type TestServer } from './servers.js';

const RouteTarget = Context.Reference<'primary' | 'secondary'>('test/RouteTarget', {
  defaultValue: () => 'primary',
});

const taggedRouter = Router.make({
  ping: query({ payload: { value: Schema.String }, success: Schema.String }),
  secondary: query({ success: Schema.String }).annotate(RouteTarget, 'secondary'),
  mutate: mutation({ payload: { n: Schema.Finite }, success: Schema.Finite }),
  events: subscription({ payload: { n: Schema.Finite }, success: Schema.String }),
});

const makeTaggedHandlers = (label: string) =>
  taggedRouter.group.toLayer({
    ping: ({ value }) => Effect.succeed(`${label}:${value}`),
    secondary: () => Effect.succeed(`${label}:secondary`),
    mutate: ({ n }) => Effect.succeed(label === 'A' ? n + 1 : n + 100),
    events: ({ n }) => Stream.fromIterable(Array.from({ length: n }, (_, i) => `${label}:${i}`)),
  });

/** Wraps a link so tests can count how many times it was initialized and disposed. */
const trackLink = <H>(inner: Link<H>) => {
  let builds = 0;
  let disposes = 0;
  const link: Link<H> = Link.make((group) =>
    Effect.gen(function* () {
      builds += 1;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          disposes += 1;
        }),
      );
      return yield* inner.makeClient(group);
    }),
  );
  return {
    link,
    get builds() {
      return builds;
    },
    get disposes() {
      return disposes;
    },
  };
};

describe('splitLink', () => {
  describe('real HTTP + WebSocket transport split', () => {
    let httpServer: TestServer;
    let wsServer: TestServer;

    beforeAll(async () => {
      httpServer = await startServer({ protocol: 'http', serialization: 'ndjson' });
      wsServer = await startServer({ protocol: 'websocket', serialization: 'ndjson' });
    });

    afterAll(async () => {
      await wsServer.dispose();
      await httpServer.dispose();
    });

    it('routes subscriptions to wsLink and queries/mutations to httpBatchLink', async () => {
      const wsTracker = trackLink(wsLink({ url: wsServer.wsUrl }));
      const httpTracker = trackLink(httpBatchLink({ url: httpServer.url }));
      const seen: Array<string> = [];

      const client = createClient(appRouter, {
        link: splitLink({
          condition: (op) => {
            seen.push(`${op.kind}:${op.path}`);
            return op.kind === 'subscription';
          },
          true: wsTracker.link,
          false: httpTracker.link,
        }),
      });

      try {
        // Queries and mutations go to HTTP; WS branch is not initialized yet.
        const [user, created] = await Promise.all([
          client.user.byId({ id: '1' }),
          client.user.create({ name: 'Split' }),
        ]);
        expect(user).toBeInstanceOf(User);
        expect(user.greet()).toBe('Hello, Alice!');
        expect(created.name).toBe('Split');
        expect(httpTracker.builds).toBe(1);
        expect(wsTracker.builds).toBe(0);

        // Typed errors and defects still cross the chosen transport.
        expect(await rejectionOf(client.user.byId({ id: 'missing' }))).toBeInstanceOf(NotFound);
        expect(await rejectionOf(client.boom())).toBeInstanceOf(RpcDefect);

        // First subscription lazily opens the WS branch.
        const streamed = await drain(client.ticks({ n: 3 }));
        expect(streamed.values).toEqual([0, 1, 2]);
        expect(wsTracker.builds).toBe(1);

        // Subscription errors still arrive as typed Schema.TaggedError instances.
        const failed = await drain(client.tickStream({ failAt: 1 }));
        expect(failed.values).toEqual([0]);
        expect(failed.error).toBeInstanceOf(NotFound);

        // Second subscription reuses the cached WS branch.
        const second = await Effect.runPromise(Stream.runCollect(client.$effect.ticks({ n: 2 })));
        expect(second).toEqual([0, 1]);
        expect(wsTracker.builds).toBe(1);
        expect(httpTracker.builds).toBe(1);

        expect(seen).toContain('query:user.byId');
        expect(seen).toContain('mutation:user.create');
        expect(seen).toContain('subscription:ticks');
      } finally {
        await client.dispose();
      }

      expect(httpTracker.disposes).toBe(1);
      expect(wsTracker.disposes).toBe(1);
    });
  });

  it('routes by path, annotations, input and resolved headers', async () => {
    const a = trackLink(localLink({ handlers: makeTaggedHandlers('A') }));
    const b = trackLink(localLink({ handlers: makeTaggedHandlers('B') }));
    const observed: Array<SplitLinkOperation> = [];

    const client = createClient(taggedRouter, {
      headers: { 'x-default': 'base' },
      link: splitLink({
        condition: (op) => {
          observed.push(op);
          if (Context.get(op.annotations, RouteTarget) === 'secondary') return false;
          if (op.headers['x-route'] === 'b') return false;
          if (
            op.path === 'ping' &&
            typeof op.input === 'object' &&
            op.input !== null &&
            Reflect.get(op.input, 'value') === 'go-b'
          )
            return false;
          return true;
        },
        true: a.link,
        false: b.link,
      }),
    });

    try {
      await expect(client.ping({ value: 'one' })).resolves.toBe('A:one');
      expect(a.builds).toBe(1);
      expect(b.builds).toBe(0);

      // Annotation routing selects B.
      await expect(client.secondary()).resolves.toBe('B:secondary');
      expect(b.builds).toBe(1);

      // Input routing selects B.
      await expect(client.ping({ value: 'go-b' })).resolves.toBe('B:go-b');

      // Header routing (withHeaders + per-call headers).
      const scoped = client.withHeaders({ 'x-route': 'b' });
      await expect(scoped.ping({ value: 'via-withHeaders' })).resolves.toBe('B:via-withHeaders');
      await expect(client.mutate({ n: 5 }, { headers: { 'x-route': 'b' } })).resolves.toBe(105);
      await expect(client.mutate({ n: 5 })).resolves.toBe(6);

      // Subscription routing with headers.
      const subA = await drain(client.events({ n: 2 }));
      const subB = await drain(client.events({ n: 2 }, { headers: { 'x-route': 'b' } }));
      expect(subA.values).toEqual(['A:0', 'A:1']);
      expect(subB.values).toEqual(['B:0', 'B:1']);

      // Client-level headers are visible on every operation.
      expect(observed.every((op) => op.headers['x-default'] === 'base')).toBe(true);
    } finally {
      await client.dispose();
    }

    expect(a.disposes).toBe(1);
    expect(b.disposes).toBe(1);
  });

  it('supports nested splitLinks for 3-way routing and only disposes initialized branches', async () => {
    const a = trackLink(localLink({ handlers: makeTaggedHandlers('A') }));
    const b = trackLink(localLink({ handlers: makeTaggedHandlers('B') }));
    const c = trackLink(localLink({ handlers: makeTaggedHandlers('C') }));

    const client = createClient(taggedRouter, {
      link: splitLink({
        condition: (op) => op.kind === 'mutation',
        true: a.link,
        false: splitLink({
          condition: (op) => op.kind === 'subscription',
          true: b.link,
          false: c.link,
        }),
      }),
    });

    try {
      await expect(client.mutate({ n: 1 })).resolves.toBe(2);
      await expect(client.ping({ value: 'hi' })).resolves.toBe('C:hi');
      // Subscription branch B was never used.
      expect(a.builds).toBe(1);
      expect(b.builds).toBe(0);
      expect(c.builds).toBe(1);
    } finally {
      await client.dispose();
    }

    expect(a.disposes).toBe(1);
    expect(b.disposes).toBe(0);
    expect(c.disposes).toBe(1);
  });

  it('surfaces a throwing condition() as RpcTransportError without breaking later calls', async () => {
    const a = localLink({ handlers: makeTaggedHandlers('A') });
    const b = localLink({ handlers: makeTaggedHandlers('B') });

    const client = createClient(taggedRouter, {
      link: splitLink({
        condition: (op) => {
          if (op.headers['x-boom'] === '1') throw new Error('condition failed');
          return true;
        },
        true: a,
        false: b,
      }),
    });

    try {
      const err = await rejectionOf(client.ping({ value: 'x' }, { headers: { 'x-boom': '1' } }));
      expect(err).toBeInstanceOf(RpcTransportError);

      const exit = await Effect.runPromiseExit(
        client.$effect.ping({ value: 'x' }, { headers: { 'x-boom': '1' } }),
      );
      expect(Exit.isFailure(exit)).toBe(true);

      const subFailed = await drain(client.events({ n: 2 }, { headers: { 'x-boom': '1' } }));
      expect(subFailed.error).toBeInstanceOf(RpcTransportError);

      // Subsequent calls still succeed.
      await expect(client.ping({ value: 'ok' })).resolves.toBe('A:ok');
    } finally {
      await client.dispose();
    }
  });

  it('respects AbortSignal across split branches', async () => {
    const slowRouter = Router.make({
      slow: query({ success: Schema.String }),
    });
    const slowHandlers = slowRouter.group.toLayer({
      slow: () => Effect.never,
    });
    const link = splitLink({
      condition: () => true,
      true: localLink({ handlers: slowHandlers }),
      false: localLink({ handlers: slowHandlers }),
    });
    const client = createClient(slowRouter, { link });
    try {
      const ac = new AbortController();
      ac.abort();
      expect(await rejectionOf(client.slow(undefined, { signal: ac.signal }))).toBeInstanceOf(
        RpcInterrupted,
      );
    } finally {
      await client.dispose();
    }
  });

  it('does not leak unused localLink layers', async () => {
    let built = false;
    const unusedHandlers = Layer.suspend(() => {
      built = true;
      return makeTaggedHandlers('unused');
    });
    const client = createClient(taggedRouter, {
      link: splitLink({
        condition: () => true,
        true: localLink({ handlers: makeTaggedHandlers('A') }),
        false: localLink({ handlers: unusedHandlers }),
      }),
    });
    try {
      await expect(client.ping({ value: 'lazy' })).resolves.toBe('A:lazy');
      expect(built).toBe(false);
    } finally {
      await client.dispose();
    }
  });

  it('does not invoke an unused custom branch makeClient callback', async () => {
    let called = false;
    const throwingBranch = Link.make(() => {
      called = true;
      throw new Error('unused branch should never be initialized');
    });
    const client = createClient(taggedRouter, {
      link: splitLink({
        condition: () => true,
        true: localLink({ handlers: makeTaggedHandlers('A') }),
        false: throwingBranch,
      }),
    });
    try {
      await expect(client.ping({ value: 'ok' })).resolves.toBe('A:ok');
      expect(called).toBe(false);
    } finally {
      await client.dispose();
    }
  });

  it('closes partially acquired branch resources on abort during initialization', async () => {
    let attempt = 0;
    let acquired = 0;
    let released = 0;
    let resolveAcquired: (() => void) | undefined;
    const firstAcquired = new Promise<void>((r) => {
      resolveAcquired = r;
    });
    const inner = localLink({ handlers: makeTaggedHandlers('A') });

    const slowInitLink = Link.make((group) =>
      Effect.gen(function* () {
        const current = ++attempt;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            acquired += 1;
            if (current === 1) resolveAcquired?.();
          }),
          () =>
            Effect.sync(() => {
              released += 1;
            }),
        );
        if (current === 1) return yield* Effect.never;
        return yield* inner.makeClient(group);
      }),
    );

    const client = createClient(taggedRouter, {
      link: splitLink({
        condition: () => true,
        true: slowInitLink,
        false: localLink({ handlers: makeTaggedHandlers('B') }),
      }),
    });

    try {
      const ac = new AbortController();
      const firstCall = client.ping({ value: 'first' }, { signal: ac.signal });
      await firstAcquired;
      ac.abort();
      expect(await rejectionOf(firstCall)).toBeInstanceOf(RpcInterrupted);
      // Partially acquired resource from the aborted attempt is closed immediately.
      expect(acquired).toBe(1);
      expect(released).toBe(1);

      // Retry cleanly initializes once with only 1 live resource.
      await expect(client.ping({ value: 'retry' })).resolves.toBe('A:retry');
      expect(acquired).toBe(2);
      expect(released).toBe(1);
    } finally {
      await client.dispose();
    }

    expect(released).toBe(2);
  });
});
