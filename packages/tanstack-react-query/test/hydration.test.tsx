// @vitest-environment jsdom
// Schema-aware SSR hydration: `dehydrate` encodes with the procedures' schemas, `hydrate` /
// `HydrationBoundary` restore class instances, typed errors and defects.
import { createClient, localLink } from '@rpc-effect/client';
import { query, Router, RpcDefect } from '@rpc-effect/core';
import { Handlers } from '@rpc-effect/server';
import { testServerAndClient } from '@rpc-effect/test-utils';
import { QueryClientProvider, useQuery, type DehydratedState } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { Effect, Option, Schema } from 'effect';
import * as React from 'react';
import { assert, describe, expect, test } from 'vite-plus/test';
import {
  createHydrationHandoff,
  createHydrationHelpers,
  createRpcContext,
  createRpcOptionsProxy,
  dehydrate,
  hydrate,
} from '../src/index.js';
import { appRouter, makeFixture, Post, PostNotFound, type AppRouter } from './fixtures.js';
import { makeQueryClient } from './helpers.js';

const { RpcProvider, useRpc } = createRpcContext<AppRouter>();
const helpers = createHydrationHelpers(appRouter);
const todosDate = new Date('2020-01-01T00:00:00.000Z');

/** Prefetches on a "server" query client and dehydrates it (as JSON, like an SSR payload). */
const serverState = async (keyPrefix?: string) => {
  const fixture = makeFixture();
  const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
  const queryClient = makeQueryClient();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `keyPrefix: boolean` flags accept a set or missing prefix; the conditional spread is not provable to the options type
  const rpc = createRpcOptionsProxy<AppRouter, { keyPrefix: boolean }>({
    client,
    queryClient,
    ...(keyPrefix !== undefined && { keyPrefix }),
  } as never);
  await queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 1 }));
  await queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 404 }));
  await queryClient.prefetchQuery(rpc.boom.queryOptions());
  await queryClient.prefetchInfiniteQuery({
    ...rpc.post.list.infiniteQueryOptions({}, { getNextPageParam: (page) => page.nextCursor }),
    pages: 2,
  });
  const todos = { at: todosDate };
  queryClient.setQueryData(['todos'], todos);
  const state = helpers.dehydrate(queryClient, keyPrefix === undefined ? {} : { keyPrefix });
  await client.dispose();
  queryClient.clear();
  const json: DehydratedState = JSON.parse(JSON.stringify(state));
  return { state, json, todos };
};

const keyOf = (state: DehydratedState, fragment: string) =>
  state.queries.find((q) => JSON.stringify(q.queryKey).includes(fragment));

describe('dehydrate', () => {
  test('encodes data and errors of the router queries to JSON-safe values', async () => {
    const { state, todos } = await serverState();
    const byId = keyOf(state, '"id":1');
    expect(byId?.state.data).toEqual({
      id: 1,
      title: 'Hello world',
      createdAt: '2026-01-02T03:04:05.000Z',
    });
    expect(byId?.state.data).not.toBeInstanceOf(Post);
    // failed queries are included with their error encoded as an Exit
    const notFound = keyOf(state, '"id":404');
    expect(notFound?.state.status).toBe('error');
    expect(notFound?.state.fetchFailureReason).toBeNull();
    expect(notFound?.state.error).toEqual({
      _tag: 'Failure',
      cause: [{ _tag: 'Fail', error: { _tag: 'PostNotFound', id: 404 } }],
    });
    const boom = keyOf(state, 'boom');
    expect(boom?.state.error).toMatchObject({ _tag: '@rpc-effect/RpcDefect', message: 'kaboom' });
    // infinite queries: every page and pageParam is encoded
    const list = keyOf(state, 'list');
    expect(list?.state.data).toMatchObject({
      pages: [
        { items: [{ title: 'Hello world', createdAt: '2026-01-02T03:04:05.000Z' }], nextCursor: 1 },
        { items: [{ title: 'Post 2' }], nextCursor: 2 },
      ],
      pageParams: [{}, { cursor: 1 }],
    });
    // unknown keys pass through unchanged
    expect(keyOf(state, 'todos')?.state.data).toBe(todos);
    expect(keyOf(state, 'todos')).not.toHaveProperty('effectTrpc');
    expect(keyOf(state, 'byId')).toHaveProperty('effectTrpc', { type: 'query' });
  });

  test('dehydrateErrors: false leaves failed queries out', async () => {
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const queryClient = makeQueryClient();
    const rpc = createRpcOptionsProxy({ client, queryClient });
    await queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 404 }));
    await queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 2 }));
    const state = dehydrate(appRouter, queryClient, { dehydrateErrors: false });
    expect(state.queries.map((q) => q.queryKey)).toEqual([
      [['post', 'byId'], { input: { id: 2 }, type: 'query' }],
    ]);
    await client.dispose();
  });
});

describe('hydrate', () => {
  test('HydrationBoundary renders hydrated class instances (methods, Dates)', async () => {
    const { json } = await serverState();
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const queryClient = makeQueryClient();
    const seen: Array<unknown> = [];

    function Post1() {
      const rpc = useRpc();
      const post = useQuery({ ...rpc.post.byId.queryOptions({ id: 1 }), staleTime: Infinity });
      seen.push(post.data);
      if (!post.data) return <>...</>;
      return <pre>{`${post.data.shout()}|${post.data.createdAt.toISOString()}`}</pre>;
    }

    const utils = render(
      <QueryClientProvider client={queryClient}>
        <RpcProvider client={client} queryClient={queryClient}>
          <helpers.HydrationBoundary state={json}>
            <Post1 />
          </helpers.HydrationBoundary>
        </RpcProvider>
      </QueryClientProvider>,
    );
    try {
      // hydrated during the first render: no loading state, no request
      expect(utils.container.textContent).toBe('HELLO WORLD!|2026-01-02T03:04:05.000Z');
      expect(seen[0]).toBeInstanceOf(Post);
      expect(fixture.state.headers).toHaveLength(0);

      const rpc = createRpcOptionsProxy({ client, queryClient });
      const error = queryClient.getQueryState(rpc.post.byId.queryKey({ id: 404 }))?.error;
      expect(error).toBeInstanceOf(PostNotFound);
      expect(error?._tag === 'PostNotFound' && error.id).toBe(404);
      expect(
        queryClient.getQueryState(rpc.post.byId.queryKey({ id: 404 }))?.fetchFailureReason,
      ).toBe(error);
      expect(queryClient.getQueryState(rpc.boom.queryKey())?.error).toBeInstanceOf(RpcDefect);

      const listData = queryClient.getQueryData(rpc.post.list.infiniteQueryKey({}));
      const pages = listData?.pages;
      expect(pages?.map((page) => page.items[0]?.shout())).toEqual(['HELLO WORLD!', 'POST 2!']);
      expect(pages?.[0]?.items[0]?.createdAt).toBeInstanceOf(Date);
      expect(listData?.pageParams).toEqual([undefined, 1]);

      // unknown keys are hydrated untouched (here: whatever JSON made of them)
      expect(queryClient.getQueryData(['todos'])).toEqual({ at: todosDate.toISOString() });
    } finally {
      cleanup();
      queryClient.clear();
      await client.dispose();
    }
  });

  test('hydrate() restores instances imperatively, also for prefixed keys', async () => {
    const { json } = await serverState('tenant-1');
    expect(keyOf(json, 'tenant-1')).toBeDefined();
    const queryClient = makeQueryClient();
    hydrate(appRouter, queryClient, json, { keyPrefix: 'tenant-1' });
    const post = queryClient.getQueryData([
      ['tenant-1'],
      ['post', 'byId'],
      { input: { id: 1 }, type: 'query' },
    ]);
    assert(post instanceof Post);
    expect(post.createdAt).toBeInstanceOf(Date);
    const error = queryClient.getQueryState([
      ['tenant-1'],
      ['post', 'byId'],
      { input: { id: 404 }, type: 'query' },
    ])?.error;
    expect(error).toBeInstanceOf(PostNotFound);
    // a null / undefined state is ignored
    expect(() => helpers.hydrate(queryClient, undefined)).not.toThrow();
    queryClient.clear();
  });

  test('routers sharing a QueryClient: each keyPrefix owns its own queries', async () => {
    // The same encoded shape: only the key prefix tells the two routers' queries apart.
    class ItemA extends Schema.Class<ItemA>('ItemA')({ v: Schema.String }) {}
    class ItemB extends Schema.Class<ItemB>('ItemB')({ v: Schema.String }) {}
    const routerA = Router.make({ item: query({ success: ItemA }) });
    const routerB = Router.make({ item: query({ success: ItemB }) });
    const clientA = createClient(routerA, {
      link: localLink({
        handlers: Handlers.make(routerA, { item: () => Effect.succeed(new ItemA({ v: 'a' })) }),
      }),
    });
    const clientB = createClient(routerB, {
      link: localLink({
        handlers: Handlers.make(routerB, { item: () => Effect.succeed(new ItemB({ v: 'b' })) }),
      }),
    });
    const server = makeQueryClient();
    const rpcA = createRpcOptionsProxy<typeof routerA, { keyPrefix: true }>({
      client: clientA,
      queryClient: server,
      keyPrefix: 'a',
    });
    const rpcB = createRpcOptionsProxy<typeof routerB, { keyPrefix: true }>({
      client: clientB,
      queryClient: server,
      keyPrefix: 'b',
    });
    await server.prefetchQuery(rpcA.item.queryOptions());
    await server.prefetchQuery(rpcB.item.queryOptions());
    const helpersA = createHydrationHelpers(routerA, { keyPrefix: 'a' });
    const helpersB = createHydrationHelpers(routerB, { keyPrefix: 'b' });
    const stateA: DehydratedState = JSON.parse(JSON.stringify(helpersA.dehydrate(server)));
    const stateB: DehydratedState = JSON.parse(JSON.stringify(helpersB.dehydrate(server)));
    // Each state holds only its own router's query (never encoded with the other's schema).
    expect(stateA.queries.map((q) => q.queryKey[0])).toEqual([['a']]);
    expect(stateB.queries.map((q) => q.queryKey[0])).toEqual([['b']]);

    const browser = makeQueryClient();
    // A boundary of the other router ignores the state; the owning one restores its class.
    helpersA.hydrate(browser, stateB);
    helpersB.hydrate(browser, stateA);
    expect(browser.getQueryCache().getAll()).toHaveLength(0);
    helpersA.hydrate(browser, stateA);
    helpersB.hydrate(browser, stateB);
    expect(browser.getQueryData(rpcA.item.queryKey())).toBeInstanceOf(ItemA);
    expect(browser.getQueryData(rpcB.item.queryKey())).toBeInstanceOf(ItemB);
    await Promise.all([clientA.dispose(), clientB.dispose()]);
  });

  test('composes with serializeData / deserializeData', async () => {
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const queryClient = makeQueryClient();
    const rpc = createRpcOptionsProxy({ client, queryClient });
    await queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 2 }));
    queryClient.setQueryData(['plain'], 'value');
    const state = helpers.dehydrate(queryClient, {
      serializeData: (data: unknown) => ({ wrapped: data }),
    });
    expect(keyOf(state, 'plain')?.state.data).toEqual({ wrapped: 'value' });
    expect(keyOf(state, 'byId')?.state.data).toMatchObject({ wrapped: { title: 'Post 2' } });

    const target = makeQueryClient();
    const json: DehydratedState = JSON.parse(JSON.stringify(state));
    helpers.hydrate(target, json, {
      defaultOptions: { deserializeData: (data: { wrapped: unknown }) => data.wrapped },
    });
    expect(target.getQueryData(['plain'])).toBe('value');
    expect(target.getQueryData(rpc.post.byId.queryKey({ id: 2 }))).toBeInstanceOf(Post);
    await client.dispose();
  });

  test('pending queries: the dehydrated promise resolves to decoded instances', async () => {
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const queryClient = makeQueryClient();
    const rpc = createRpcOptionsProxy({ client, queryClient });
    void queryClient.prefetchQuery(rpc.post.byId.queryOptions({ id: 3 }));
    const state = helpers.dehydrate(queryClient, { shouldDehydrateQuery: () => true });
    expect(state.queries[0]?.state.status).toBe('pending');
    const promise = state.queries[0]?.promise;
    await expect(promise).resolves.toMatchObject({
      title: 'Post 3',
      createdAt: '2026-01-02T03:04:05.000Z',
    });

    const target = makeQueryClient();
    helpers.hydrate(target, state);
    const post = await target.fetchQuery({
      ...rpc.post.byId.queryOptions({ id: 3 }),
      staleTime: Infinity,
    });
    expect(post).toBeInstanceOf(Post);
    await client.dispose();
  });

  test('queries that fail to decode are dropped (and refetched by the client)', async () => {
    const { json } = await serverState();
    const broken = structuredClone(json);
    const byId = keyOf(broken, '"id":1');
    (byId!.state as { data: unknown }).data = { id: 'not a number' };
    const queryClient = makeQueryClient();
    hydrate(appRouter, queryClient, broken);
    expect(
      queryClient.getQueryData([['post', 'byId'], { input: { id: 1 }, type: 'query' }]),
    ).toBeUndefined();
    expect(queryClient.getQueryData(['todos'])).toBeDefined();
  });

  test('infinite query pageParams: encodes and restores bigint, Date, undefined, null and string cursors including HTTP refetch', async () => {
    const firstDate = new Date('2026-01-02T03:04:05.000Z');
    const secondDate = new Date('2026-02-03T04:05:06.000Z');
    const cursorRouter = Router.make({
      bigintFeed: query({
        payload: { cursor: Schema.optional(Schema.BigInt) },
        success: Schema.Struct({ label: Schema.String, next: Schema.NullOr(Schema.BigInt) }),
      }),
      nullableBigintFeed: query({
        payload: { cursor: Schema.optional(Schema.NullOr(Schema.BigInt)) },
        success: Schema.Struct({ label: Schema.String, next: Schema.NullOr(Schema.BigInt) }),
      }),
      dateFeed: query({
        payload: { cursor: Schema.optional(Schema.Date) },
        success: Schema.Struct({ label: Schema.String, next: Schema.NullOr(Schema.Date) }),
      }),
      stringFeed: query({
        payload: { cursor: Schema.optional(Schema.String) },
        success: Schema.Struct({ label: Schema.String, next: Schema.NullOr(Schema.String) }),
      }),
    });

    const seenDateCursors: Array<Date | undefined> = [];
    const seenBigintCursors: Array<bigint | undefined> = [];
    const cursorHandlers = Handlers.make(cursorRouter, {
      bigintFeed: ({ cursor }) =>
        Effect.sync(() => {
          seenBigintCursors.push(cursor);
          if (cursor === undefined) return { label: 'absent', next: 1n };
          return { label: `n:${cursor.toString()}`, next: cursor === 1n ? 2n : null };
        }),
      nullableBigintFeed: ({ cursor }) =>
        Effect.succeed({
          label: cursor === null ? 'null' : cursor === undefined ? 'undef' : cursor.toString(),
          next: cursor === null ? 10n : null,
        }),
      dateFeed: ({ cursor }) =>
        Effect.sync(() => {
          seenDateCursors.push(cursor);
          if (cursor === undefined) return { label: 'init', next: firstDate };
          expect(cursor).toBeInstanceOf(Date);
          return {
            label: cursor.toISOString(),
            next: cursor.getTime() === firstDate.getTime() ? secondDate : null,
          };
        }),
      stringFeed: ({ cursor }) =>
        Effect.succeed({ label: cursor ?? 'start', next: cursor === undefined ? 'p2' : null }),
    });

    await using env = await testServerAndClient(cursorRouter, { handlers: cursorHandlers });
    const cursorHelpers = createHydrationHelpers(cursorRouter);
    const serverQc = makeQueryClient();
    const serverRpc = createRpcOptionsProxy({ client: env.client, queryClient: serverQc });

    const bigintExplicit = serverRpc.bigintFeed.infiniteQueryOptions(
      { cursor: 1n },
      { getNextPageParam: (p) => p.next },
    );
    const nullableBigint = serverRpc.nullableBigintFeed.infiniteQueryOptions(
      {},
      { initialCursor: null, getNextPageParam: (p) => p.next },
    );
    const dateOpts = serverRpc.dateFeed.infiniteQueryOptions(
      { cursor: firstDate },
      { getNextPageParam: (p) => p.next },
    );
    const stringOpts = serverRpc.stringFeed.infiniteQueryOptions(
      {},
      { getNextPageParam: (p) => p.next },
    );

    await serverQc.fetchInfiniteQuery({ ...bigintExplicit, pages: 2 });
    await serverQc.fetchInfiniteQuery({ ...nullableBigint, pages: 2 });
    await serverQc.fetchInfiniteQuery({ ...dateOpts, pages: 2 });
    await serverQc.fetchInfiniteQuery({ ...stringOpts, pages: 2 });

    // JSON.stringify must succeed (no BigInt TypeError) and preserve undefined vs null.
    const serialized = JSON.stringify(cursorHelpers.dehydrate(serverQc));
    const wire: DehydratedState = JSON.parse(serialized);

    const browserQc = makeQueryClient();
    const browserRpc = createRpcOptionsProxy({ client: env.client, queryClient: browserQc });
    cursorHelpers.hydrate(browserQc, wire);

    const bigintData = browserQc.getQueryData(browserRpc.bigintFeed.infiniteQueryKey({}));
    expect(bigintData?.pageParams).toEqual([1n, 2n]);
    expect(bigintData?.pages.map((p) => p.label)).toEqual(['n:1', 'n:2']);

    const nullableData = browserQc.getQueryData(browserRpc.nullableBigintFeed.infiniteQueryKey({}));
    expect(nullableData?.pageParams).toEqual([null, 10n]);
    expect(nullableData?.pages.map((p) => p.label)).toEqual(['null', '10']);

    const dateData = browserQc.getQueryData(browserRpc.dateFeed.infiniteQueryKey({}));
    expect(dateData?.pageParams[0]).toBeInstanceOf(Date);
    expect(dateData?.pageParams[1]).toBeInstanceOf(Date);
    expect(dateData?.pageParams).toEqual([firstDate, secondDate]);

    const stringData = browserQc.getQueryData(browserRpc.stringFeed.infiniteQueryKey({}));
    expect(stringData?.pageParams).toEqual([undefined, 'p2']);

    // HTTP-backed refetch after hydration sends decoded Date and bigint cursors cleanly.
    seenDateCursors.length = 0;
    seenBigintCursors.length = 0;
    const refetchedDate = await browserQc.fetchInfiniteQuery({
      ...browserRpc.dateFeed.infiniteQueryOptions(
        { cursor: firstDate },
        { getNextPageParam: (p) => p.next },
      ),
      staleTime: 0,
    });
    expect(refetchedDate.pageParams).toEqual([firstDate, secondDate]);
    expect(seenDateCursors).toEqual([firstDate, secondDate]);

    const refetchedBigint = await browserQc.fetchInfiniteQuery({
      ...browserRpc.bigintFeed.infiniteQueryOptions(
        { cursor: 1n },
        { getNextPageParam: (p) => p.next },
      ),
      staleTime: 0,
    });
    expect(refetchedBigint.pageParams).toEqual([1n, 2n]);
    expect(seenBigintCursors).toEqual([1n, 2n]);

    // Absent initial cursor on a BigInt-cursor query survives JSON as undefined (not null) and refetches.
    const absentServerQc = makeQueryClient();
    const absentServerRpc = createRpcOptionsProxy({
      client: env.client,
      queryClient: absentServerQc,
    });
    await absentServerQc.fetchInfiniteQuery({
      ...absentServerRpc.bigintFeed.infiniteQueryOptions({}, { getNextPageParam: (p) => p.next }),
      pages: 2,
    });
    const absentWire: DehydratedState = JSON.parse(
      JSON.stringify(cursorHelpers.dehydrate(absentServerQc)),
    );
    const absentBrowserQc = makeQueryClient();
    const absentBrowserRpc = createRpcOptionsProxy({
      client: env.client,
      queryClient: absentBrowserQc,
    });
    cursorHelpers.hydrate(absentBrowserQc, absentWire);
    expect(
      absentBrowserQc.getQueryData(absentBrowserRpc.bigintFeed.infiniteQueryKey({}))?.pageParams,
    ).toEqual([undefined, 1n]);

    seenBigintCursors.length = 0;
    await absentBrowserQc.fetchInfiniteQuery({
      ...absentBrowserRpc.bigintFeed.infiniteQueryOptions({}, { getNextPageParam: (p) => p.next }),
      staleTime: 0,
    });
    expect(seenBigintCursors).toEqual([undefined, 1n]);

    serverQc.clear();
    browserQc.clear();
    absentServerQc.clear();
    absentBrowserQc.clear();
  });

  test('infinite query hydration accepts a class cursor kept as its constructor input', () => {
    class Cur extends Schema.Class<Cur>('Cur')({ id: Schema.String }) {}
    const classRouter = Router.make({
      byCursor: query({
        payload: { cursor: Schema.optional(Cur) },
        success: Schema.Struct({ label: Schema.String }),
      }),
    });
    const classHelpers = createHydrationHelpers(classRouter);
    const serverQc = makeQueryClient();
    const browserQc = makeQueryClient();
    const key = [['byCursor'], { type: 'infinite' }] as const;

    // The RPC client constructs `Cur` for the request; the cached page param stays the plain input.
    serverQc.setQueryData(key, {
      pages: [{ label: 'first' }, { label: 'second' }],
      pageParams: [undefined, { id: 'a' }],
    });

    const wire: DehydratedState = JSON.parse(JSON.stringify(classHelpers.dehydrate(serverQc)));
    classHelpers.hydrate(browserQc, wire);

    const pageParams = browserQc.getQueryData<{ pageParams: ReadonlyArray<unknown> }>(
      key,
    )?.pageParams;
    expect(pageParams?.[0]).toBeUndefined();
    expect(pageParams?.[1]).toBeInstanceOf(Cur);
    expect(pageParams?.[1]).toMatchObject({ id: 'a' });

    serverQc.clear();
    browserQc.clear();
  });

  test('infinite query dehydration omits a query whose cursor codec cannot be built, not the whole state', async () => {
    const symbolRouter = Router.make({
      symbolCursor: query({
        payload: {
          cursor: Schema.optional(Schema.Struct({ [Symbol.for('token')]: Schema.String })),
        },
        success: Schema.String,
      }),
      plain: query({ success: Schema.String }),
    });
    const symbolHelpers = createHydrationHelpers(symbolRouter);
    const serverQc = makeQueryClient();
    const infiniteKey = [['symbolCursor'], { type: 'infinite' }] as const;
    const plainKey = [['plain'], { type: 'query' }] as const;
    serverQc.setQueryData(infiniteKey, { pages: ['ok'], pageParams: [undefined] });
    serverQc.setQueryData(plainKey, 'kept');
    // A pending prefetch is omitted too, not handed over with a promise that rejects later.
    const pendingKey = [['symbolCursor'], { input: {}, type: 'infinite' }] as const;
    void serverQc.prefetchInfiniteQuery({
      queryKey: pendingKey,
      queryFn: () => new Promise<string>(() => {}),
      initialPageParam: undefined,
      getNextPageParam: () => undefined,
    });

    // A failure without data has no page params: its error is still dehydrated.
    const failedKey = [['symbolCursor'], { input: { failed: true }, type: 'infinite' }] as const;
    await serverQc.prefetchInfiniteQuery({
      queryKey: failedKey,
      queryFn: () => Promise.reject(new RpcDefect({ message: 'down', cause: undefined })),
      initialPageParam: undefined,
      getNextPageParam: () => undefined,
      retry: false,
    });

    const state = symbolHelpers.dehydrate(serverQc, { shouldDehydrateQuery: () => true });

    expect(state.queries.map((dehydrated) => dehydrated.queryKey)).toEqual(
      expect.arrayContaining([plainKey, failedKey]),
    );
    expect(state.queries).toHaveLength(2);
    serverQc.clear();
  });

  test('infinite query hydration keeps an absent page param distinct from a cursor encoded as a missing key', () => {
    const keyRouter = Router.make({
      optionKey: query({
        payload: { cursor: Schema.OptionFromOptionalKey(Schema.String) },
        success: Schema.Struct({ label: Schema.String }),
      }),
    });
    const keyHelpers = createHydrationHelpers(keyRouter);
    const serverQc = makeQueryClient();
    const browserQc = makeQueryClient();
    const key = [['optionKey'], { type: 'infinite' }] as const;

    serverQc.setQueryData(key, {
      pages: [{ label: 'absent' }, { label: 'none' }, { label: 'some' }],
      pageParams: [undefined, Option.none(), Option.some('p3')],
    });

    const wire: DehydratedState = JSON.parse(JSON.stringify(keyHelpers.dehydrate(serverQc)));
    keyHelpers.hydrate(browserQc, wire);

    expect(browserQc.getQueryData<{ pageParams: ReadonlyArray<unknown> }>(key)?.pageParams).toEqual(
      [undefined, Option.none(), Option.some('p3')],
    );

    serverQc.clear();
    browserQc.clear();
  });

  test('infinite query hydration keeps raw null distinct from schema-encoded null', () => {
    const nullRouter = Router.make({
      optionalString: query({
        payload: { cursor: Schema.optional(Schema.String) },
        success: Schema.Struct({ label: Schema.String }),
      }),
      optionCursor: query({
        payload: { cursor: Schema.OptionFromNullOr(Schema.String) },
        success: Schema.Struct({ label: Schema.String }),
      }),
    });
    const nullHelpers = createHydrationHelpers(nullRouter);
    const serverQc = makeQueryClient();
    const browserQc = makeQueryClient();
    const optionalKey = [['optionalString'], { type: 'infinite' }] as const;
    const optionKey = [['optionCursor'], { type: 'infinite' }] as const;

    serverQc.setQueryData(optionalKey, {
      pages: [{ label: 'first' }, { label: 'second' }],
      pageParams: [null, 'p2'],
    });
    serverQc.setQueryData(optionKey, {
      pages: [{ label: 'none' }, { label: 'some' }],
      pageParams: [Option.none(), Option.some('p2')],
    });

    const wire: DehydratedState = JSON.parse(JSON.stringify(nullHelpers.dehydrate(serverQc)));
    nullHelpers.hydrate(browserQc, wire);

    expect(
      browserQc.getQueryData<{ pageParams: ReadonlyArray<unknown> }>(optionalKey)?.pageParams,
    ).toEqual([null, 'p2']);
    expect(
      browserQc.getQueryData<{ pageParams: ReadonlyArray<unknown> }>(optionKey)?.pageParams,
    ).toEqual([Option.none(), Option.some('p2')]);

    serverQc.clear();
    browserQc.clear();
  });
});

describe('createHydrationHandoff', () => {
  test('partitions mixed caches, preserves relative order, mutations, and reassembles other-queries-first', async () => {
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const serverQc = makeQueryClient();
    const rpc = createRpcOptionsProxy({ client, queryClient: serverQc });

    serverQc.setQueryData(['other-first'], { at: todosDate });
    await serverQc.prefetchQuery(rpc.post.byId.queryOptions({ id: 1 }));
    serverQc.setQueryData(['other-second'], 42n);
    await serverQc.prefetchQuery(rpc.post.byId.queryOptions({ id: 404 }));
    await serverQc.prefetchInfiniteQuery({
      ...rpc.post.list.infiniteQueryOptions({}, { getNextPageParam: (page) => page.nextCursor }),
      pages: 2,
    });

    // Seed a paused/pending mutation so TanStack includes it in `mutations`.
    const mutation = serverQc
      .getMutationCache()
      .build(serverQc, { mutationKey: ['save'], mutationFn: async () => 'done' });
    mutation.state.isPaused = true;

    const handoff = createHydrationHandoff(appRouter);
    const { encodedQueries, otherState } = handoff.dehydrate(serverQc, {
      shouldDehydrateMutation: () => true,
    });

    // Encoded partition holds only router queries in relative order and is JSON-safe.
    expect(encodedQueries.queries.map((q) => q.queryKey)).toEqual([
      [['post', 'byId'], { input: { id: 1 }, type: 'query' }],
      [['post', 'byId'], { input: { id: 404 }, type: 'query' }],
      [['post', 'list'], { input: {}, type: 'infinite' }],
    ]);
    const wireEncoded = JSON.parse(JSON.stringify(encodedQueries));

    // Other partition holds unrelated queries (preserving Date/bigint) and all mutations.
    expect(otherState.queries.map((q) => q.queryKey)).toEqual([['other-first'], ['other-second']]);
    expect(otherState.queries[0]?.state.data).toEqual({ at: todosDate });
    expect(otherState.queries[1]?.state.data).toBe(42n);
    expect(otherState.mutations).toHaveLength(1);
    expect(otherState.mutations[0]?.mutationKey).toEqual(['save']);

    const browserQc = makeQueryClient();
    const observedOrder: Array<ReadonlyArray<unknown>> = [];
    const unsubscribe = browserQc.getQueryCache().subscribe((event) => {
      if (event.type === 'added') observedOrder.push(event.query.queryKey);
    });

    handoff.hydrate(browserQc, {
      encodedQueries: wireEncoded,
      otherState: structuredClone(otherState),
    });
    unsubscribe();

    // Other queries are reassembled before encoded router queries, preserving order in each partition.
    expect(observedOrder).toEqual([
      ['other-first'],
      ['other-second'],
      [['post', 'byId'], { input: { id: 1 }, type: 'query' }],
      [['post', 'byId'], { input: { id: 404 }, type: 'query' }],
      [['post', 'list'], { input: {}, type: 'infinite' }],
    ]);

    const hydratedPost = browserQc.getQueryData(rpc.post.byId.queryKey({ id: 1 }));
    expect(hydratedPost).toBeInstanceOf(Post);
    expect(hydratedPost?.shout()).toBe('HELLO WORLD!');
    expect(hydratedPost?.createdAt).toBeInstanceOf(Date);
    expect(browserQc.getQueryState(rpc.post.byId.queryKey({ id: 404 }))?.error).toBeInstanceOf(
      PostNotFound,
    );
    const hydratedList = browserQc.getQueryData(rpc.post.list.infiniteQueryKey({}));
    expect(hydratedList?.pages.map((p) => p.items[0]?.shout())).toEqual([
      'HELLO WORLD!',
      'POST 2!',
    ]);
    expect(hydratedList?.pageParams).toEqual([undefined, 1]);
    expect(browserQc.getQueryData(['other-first'])).toEqual({ at: todosDate });
    expect(browserQc.getQueryData(['other-second'])).toBe(42n);
    expect(browserQc.getMutationCache().getAll()).toHaveLength(1);

    // Repeated hydration is safe and preserves decoded instances.
    handoff.hydrate(browserQc, {
      encodedQueries: wireEncoded,
      otherState: structuredClone(otherState),
    });
    expect(browserQc.getQueryData(rpc.post.byId.queryKey({ id: 1 }))).toBeInstanceOf(Post);

    serverQc.clear();
    browserQc.clear();
    await client.dispose();
  });

  test('supports keyPrefix, empty-prefix normalization, foreign-router filtering, pending promises, custom serializers, and empty state', async () => {
    const fixture = makeFixture();
    const client = createClient(appRouter, { link: localLink({ handlers: fixture.handlers }) });
    const serverQc = makeQueryClient();
    const plainRpc = createRpcOptionsProxy({ client, queryClient: serverQc });
    const prefixedRpc = createRpcOptionsProxy<AppRouter, { keyPrefix: true }>({
      client,
      queryClient: serverQc,
      keyPrefix: 'tenant',
    });

    await serverQc.prefetchQuery(plainRpc.post.byId.queryOptions({ id: 1 }));
    await serverQc.prefetchQuery(prefixedRpc.post.byId.queryOptions({ id: 2 }));
    serverQc.setQueryData(['other'], 'plain');

    // Empty prefix normalizes to unprefixed ownership and filters foreign-prefixed queries out.
    const emptyPrefixHandoff = createHydrationHandoff(appRouter, { keyPrefix: '' });
    const unprefixed = emptyPrefixHandoff.dehydrate(serverQc);
    expect(unprefixed.encodedQueries.queries.map((q) => q.queryKey)).toEqual([
      [['post', 'byId'], { input: { id: 1 }, type: 'query' }],
    ]);
    expect(unprefixed.otherState.queries.map((q) => q.queryKey)).toEqual([['other']]);

    // Prefixed handoff owns only its prefix and composes with serializeData/deserializeData.
    const prefixedHandoff = createHydrationHandoff(appRouter, { keyPrefix: 'tenant' });
    const serialized = prefixedHandoff.dehydrate(serverQc, {
      serializeData: (value: unknown) => ({ wrapped: value }),
    });
    expect(serialized.encodedQueries.queries.map((q) => q.queryKey)).toEqual([
      [['tenant'], ['post', 'byId'], { input: { id: 2 }, type: 'query' }],
    ]);
    expect(serialized.otherState.queries[0]?.state.data).toEqual({ wrapped: 'plain' });

    const browserQc = makeQueryClient();
    prefixedHandoff.hydrate(
      browserQc,
      {
        encodedQueries: JSON.parse(JSON.stringify(serialized.encodedQueries)),
        otherState: JSON.parse(JSON.stringify(serialized.otherState)),
      },
      { defaultOptions: { deserializeData: (value: { wrapped: unknown }) => value.wrapped } },
    );
    expect(browserQc.getQueryData(prefixedRpc.post.byId.queryKey({ id: 2 }))).toBeInstanceOf(Post);
    expect(browserQc.getQueryData(['other'])).toBe('plain');

    // Pending queries preserve live promises through shared handoff operations.
    const pendingServerQc = makeQueryClient();
    const pendingRpc = createRpcOptionsProxy({ client, queryClient: pendingServerQc });
    void pendingServerQc.prefetchQuery(pendingRpc.post.byId.queryOptions({ id: 3 }));
    const handoff = createHydrationHandoff(appRouter);
    const pendingState = handoff.dehydrate(pendingServerQc, { shouldDehydrateQuery: () => true });
    expect(pendingState.encodedQueries.queries[0]?.promise).toBeDefined();

    const pendingBrowserQc = makeQueryClient();
    handoff.hydrate(pendingBrowserQc, pendingState);
    const resolved = await pendingBrowserQc.fetchQuery({
      ...pendingRpc.post.byId.queryOptions({ id: 3 }),
      staleTime: Infinity,
    });
    expect(resolved).toBeInstanceOf(Post);

    // Empty state dehydrates and hydrates cleanly.
    const emptyServerQc = makeQueryClient();
    const emptyState = handoff.dehydrate(emptyServerQc);
    expect(emptyState.encodedQueries.queries).toEqual([]);
    expect(emptyState.otherState.queries).toEqual([]);
    expect(emptyState.otherState.mutations).toEqual([]);
    const emptyBrowserQc = makeQueryClient();
    handoff.hydrate(emptyBrowserQc, emptyState);
    expect(emptyBrowserQc.getQueryCache().getAll()).toEqual([]);

    serverQc.clear();
    browserQc.clear();
    pendingServerQc.clear();
    pendingBrowserQc.clear();
    emptyServerQc.clear();
    emptyBrowserQc.clear();
    await client.dispose();
  });
});
