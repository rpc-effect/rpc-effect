/**
 * Transports for `createClient`: `httpLink`, `httpBatchLink`, `wsLink`, `localLink`, `splitLink`
 * and custom `Link`s.
 *
 * A link turns the router's `RpcGroup` into a connected `effect/rpc` `RpcClient`. Network links
 * wrap an `RpcClient.Protocol` (`layerProtocolHttp`, `layerProtocolSocket`) and must match the
 * server's protocol and serialization (`@rpc-effect/server` defaults: HTTP + NDJSON);
 * `localLink` runs the handlers in-process with no serialization; `splitLink` routes each call
 * between two links by kind, path, annotations, input or headers.
 *
 * @since 0.1.0
 */
import { PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER, ProcedureKind } from '@rpc-effect/core';
import { Context, Effect, Exit, Layer, Predicate, Scope, Stream } from 'effect';
import {
  FetchHttpClient,
  Headers,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
} from 'effect/http';
import type { HttpClientResponse } from 'effect/http';
import { RpcClient, RpcClientError, RpcSerialization, RpcServer } from 'effect/rpc';
import type { Rpc, RpcGroup, RpcMessage } from 'effect/rpc';
import { Socket } from 'effect/socket';

const TypeId = '~@rpc-effect/client/Link' as const;

/**
 * A transport: turns an `RpcGroup` into a connected `effect/rpc` client.
 *
 * **When to use**
 *
 * Use as the type of the `link` option. Build one with {@link httpLink}, {@link wsLink},
 * {@link localLink}, or for a custom transport with `Link.make` / `Link.fromProtocol`.
 *
 * **Details**
 *
 * - `makeClient` runs once per `createClient` instance (lazily, on the first call) inside the
 *   client's scope; closing that scope (`client.dispose()`) releases connections, sockets and
 *   in-process servers.
 * - `Handlers` is a type-level marker used by {@link localLink}: it records which server services
 *   (handlers and server middleware) the link provides, so `createClient` can reject a local link
 *   whose handler layer does not implement every procedure of the router. Network links leave it
 *   as `unknown` (compatible with every router).
 *
 * @see {@link httpLink}
 * @see {@link wsLink}
 * @see {@link localLink}
 * @category models
 * @since 0.1.0
 */
export interface Link<in Handlers = unknown> {
  readonly [TypeId]: typeof TypeId;
  readonly makeClient: <Rpcs extends Rpc.Any>(
    group: RpcGroup.RpcGroup<Rpcs>,
  ) => Effect.Effect<
    RpcClient.RpcClient<Rpcs, RpcClientError.RpcClientError>,
    never,
    Scope.Scope | Rpc.MiddlewareClient<Rpcs>
  >;
  /** Type-level only: the server services a local link provides. Always `undefined` at runtime. */
  readonly '~handlers'?: (handlers: Handlers) => void;
}

/**
 * The `RpcSerialization` used by a link: `"ndjson"` (default), `"json"` or a custom layer.
 *
 * **Gotchas**
 *
 * - It must match the server's serialization; with a mismatch calls fail or never complete.
 *   Keep `"ndjson"` for subscriptions over HTTP.
 *
 * @category options
 * @since 0.1.0
 */
export type SerializationOption =
  | 'json'
  | 'ndjson'
  | Layer.Layer<RpcSerialization.RpcSerialization>;

/**
 * Headers for every request of a link: a static value, or a (possibly async) function evaluated
 * once per request (tRPC's `headers()` option).
 *
 * **Details**
 *
 * - Also the type of `createClient({ headers })` and `client.withHeaders(headers)`, where a
 *   function is evaluated once per call.
 * - If the function throws or rejects, the call fails with `RpcTransportError`.
 *
 * @category options
 * @since 0.1.0
 */
export type HeadersOption = Headers.Input | (() => Headers.Input | PromiseLike<Headers.Input>);

const serializationLayer = (
  option: SerializationOption | undefined,
): Layer.Layer<RpcSerialization.RpcSerialization> =>
  option === undefined || option === 'ndjson'
    ? RpcSerialization.layerNdjson
    : option === 'json'
      ? RpcSerialization.layerJson
      : option;

/**
 * Creates a link from a `makeClient` function. The function must work for any group (it is
 * usually `RpcClient.make(group)` with a protocol provided). It runs in the client's scope, so
 * resources acquired with `Effect.acquireRelease` are released by `client.dispose()`.
 */
const make = (makeClient: Link['makeClient']): Link => ({ [TypeId]: TypeId, makeClient });

/**
 * Creates a link from an `RpcClient.Protocol` layer. The layer is built in the client's scope,
 * so its resources (connections, sockets) live until `client.dispose()`. Layer construction
 * errors become defects (`RpcDefect`).
 */
const fromProtocol = <E>(protocol: Layer.Layer<RpcClient.Protocol, E>): Link =>
  make((group) =>
    Effect.gen(function* () {
      const context = yield* Layer.build(Layer.orDie(protocol));
      return yield* RpcClient.make(group).pipe(Effect.provideContext(context));
    }),
  );

/**
 * Link constructors for custom transports: `Link.make(makeClient)` and
 * `Link.fromProtocol(protocolLayer)`.
 *
 * **When to use**
 *
 * Use when none of {@link httpLink}, {@link wsLink} or {@link localLink} fits, e.g. a
 * `MessagePort`, a worker or an `RpcClient.Protocol` you already have. `Link.fromProtocol` is the
 * simple path; `Link.make` gives full control over how the `RpcClient` is created.
 *
 * **Details**
 *
 * - Both run lazily on the client's first call, once per `createClient` instance, inside the
 *   client's scope (released by `client.dispose()`).
 * - Links built this way are typed `Link<unknown>`, so they fit every router.
 *
 * **Example** (An HTTP link with a custom `HttpClient` from `effect/http`)
 *
 * ```ts
 * import { Layer, Schema } from 'effect';
 * import { FetchHttpClient } from 'effect/http';
 * import { RpcClient, RpcSerialization } from 'effect/rpc';
 * import { query, Router } from '@rpc-effect/core';
 * import { createClient, Link } from '@rpc-effect/client';
 *
 * const appRouter = Router.make({ health: query({ success: Schema.Literal('ok') }) });
 *
 * const link = Link.fromProtocol(
 *   RpcClient.layerProtocolHttp({ url: 'http://localhost:3000/rpc' }).pipe(
 *     Layer.provide([FetchHttpClient.layer, RpcSerialization.layerNdjson]),
 *   ),
 * );
 *
 * const client = createClient(appRouter, { link });
 * ```
 *
 * @see {@link httpLink}
 * @category links
 * @since 0.1.0
 */
export const Link = {
  make,
  fromProtocol,
} as const;

const assertAbsoluteUrl = (link: string, url: string, schemes: ReadonlyArray<string>): void => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      `${link}: url must be an absolute URL (e.g. "${schemes[0]}://localhost:3000/rpc"), got "${url}". ` +
        `In the browser, build it from the page origin: new URL("/rpc", location.origin).href`,
    );
  }
  if (!schemes.includes(parsed.protocol.slice(0, -1))) {
    throw new Error(
      `${link}: url must use ${schemes.map((s) => `${s}:`).join(' or ')}, got "${url}"`,
    );
  }
};

const resolveHeaders = (
  link: string,
  headers: HeadersOption,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<Headers.Headers, HttpClientError.HttpClientError> =>
  typeof headers === 'function'
    ? Effect.tryPromise({
        try: async () => Headers.fromInput(await headers()),
        catch: (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause,
              description: `The headers() function of ${link} threw`,
            }),
          }),
      })
    : Effect.succeed(Headers.fromInput(headers));

/** Longest server message kept in a status error's description. */
const maxDescription = 500;

/**
 * The server's explanation of a non-2xx response: the `message` of a JSON body (what the rpc-effect
 * server sends when it refuses a request), else the start of the text body.
 */
const describeResponse = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<string | undefined> =>
  response.text.pipe(
    Effect.map((text) => {
      let described = text.trim();
      try {
        const parsed: unknown = JSON.parse(described);
        if (Predicate.hasProperty(parsed, 'message') && typeof parsed.message === 'string') {
          described = parsed.message;
        }
      } catch {
        // not JSON: keep the text
      }
      if (described === '') return undefined;
      return described.length > maxDescription
        ? `${described.slice(0, maxDescription)}...`
        : described;
    }),
    Effect.orElseSucceed(() => undefined),
  );

/** `HttpClientResponse.filterStatusOk`, with the server's explanation as the description. */
const failOnNonOkStatus = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError> =>
  response.status >= 200 && response.status < 300
    ? Effect.succeed(response)
    : Effect.flatMap(describeResponse(response), (description) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.StatusCodeError({
              request: response.request,
              response,
              description: description ?? 'non 2xx status code',
            }),
          }),
        ),
      );

/**
 * The `HttpClient` of the HTTP links: the global or custom `fetch`, non-2xx responses as errors
 * (with the server's explanation), the `headers` option resolved once per request and the
 * protocol version header.
 */
const httpClientLayer = (
  link: string,
  options: HttpLinkOptions,
): Layer.Layer<HttpClient.HttpClient> => {
  const { headers, fetch } = options;
  // Every request also listens to a signal aborted when the client's layer is released, so
  // `client.dispose()` ends the requests still open. A batched POST runs outside its callers, and
  // its own abort depends on the protocol's per-client fiber having started, which a client that
  // never needed a response may not have done by the time it is disposed.
  const abortOnRelease = Layer.effect(FetchHttpClient.Fetch)(
    Effect.map(
      // Each request's controller, held weakly. The listener on the request's own signal keeps a
      // controller alive exactly as long as Effect keeps that request, so the set never retains a
      // finished request; dead entries are pruned as requests come in. (No `AbortSignal.any`:
      // older browsers lack it. Without `WeakRef` requests are not tracked: they still end through
      // Effect's own interruption, as before.)
      Effect.acquireRelease(
        Effect.sync(() => ({
          released: false,
          open: new Set<WeakRef<AbortController>>(),
          prune: 64,
        })),
        (state) =>
          Effect.sync(() => {
            state.released = true;
            for (const ref of state.open) ref.deref()?.abort();
            state.open.clear();
          }),
      ),
      (state): typeof globalThis.fetch =>
        (input, init) => {
          const controller = new AbortController();
          const signal = init?.signal ?? undefined;
          if (state.released || signal?.aborted === true) controller.abort(signal?.reason);
          else {
            const ref = typeof WeakRef === 'function' ? new WeakRef(controller) : undefined;
            if (ref !== undefined) {
              state.open.add(ref);
              if (state.open.size >= state.prune) {
                for (const entry of state.open)
                  if (entry.deref() === undefined) state.open.delete(entry);
                state.prune = Math.max(64, state.open.size * 2);
              }
            }
            signal?.addEventListener(
              'abort',
              () => {
                if (ref !== undefined) state.open.delete(ref);
                controller.abort(signal.reason);
              },
              { once: true },
            );
          }
          return (fetch ?? globalThis.fetch)(input, { ...init, signal: controller.signal });
        },
    ),
  );
  const fetchLayer = FetchHttpClient.layer.pipe(Layer.provide(abortOnRelease));
  return Layer.effect(HttpClient.HttpClient)(
    Effect.gen(function* () {
      const ok = HttpClient.transformResponse(
        yield* HttpClient.HttpClient,
        Effect.flatMap(failOnNonOkStatus),
      );
      const withHeaders =
        headers === undefined
          ? ok
          : ok.pipe(
              HttpClient.mapRequestEffect((request) =>
                Effect.map(resolveHeaders(link, headers, request), (resolved) =>
                  HttpClientRequest.setHeaders(request, resolved),
                ),
              ),
            );
      // Applied after the `headers` option, so it always states the version this build speaks.
      return HttpClient.mapRequest(
        withHeaders,
        HttpClientRequest.setHeader(PROTOCOL_VERSION_HEADER, String(PROTOCOL_VERSION)),
      );
    }),
  ).pipe(Layer.provide(fetchLayer));
};

/**
 * Options of {@link httpLink}.
 *
 * @category options
 * @since 0.1.0
 */
export interface HttpLinkOptions {
  /** ABSOLUTE url of the rpc endpoint, e.g. `"http://localhost:3000/rpc"`. */
  readonly url: string | URL;
  /** HTTP headers sent with every request; a function is evaluated once per request. */
  readonly headers?: HeadersOption | undefined;
  /** Custom `fetch` (a test double, a web handler adapter, a polyfill, ...). */
  readonly fetch?: typeof globalThis.fetch | undefined;
  /** Wire format, must match the server. Default `"ndjson"` (required for streaming). */
  readonly serialization?: SerializationOption | undefined;
}

/**
 * A link over HTTP (`fetch`), one POST per call. Responses are streamed with NDJSON, so
 * subscriptions work over plain HTTP.
 *
 * **When to use**
 *
 * Use for browsers and servers talking to an `@rpc-effect/server` endpoint (`toWebHandler`,
 * `layerHttp`, `runServer`). Prefer {@link wsLink} for many concurrent subscriptions over one
 * connection and {@link localLink} for in-process calls.
 *
 * **Details**
 *
 * - The server must use `RpcServer.layerHttp` with `protocol: "http"` and the same
 *   serialization (the `@rpc-effect/server` adapters do).
 * - Non-2xx responses and network errors surface as `RpcTransportError`. For a non-2xx response
 *   it carries the HTTP `status` and the server's explanation in `message`; a refused request
 *   also gets a `reason`: `"PayloadTooLarge"` (`413`, the server's `maxBodySize` /
 *   `maxBatchSize`) or `"ProtocolVersionMismatch"` (client and server on different major
 *   versions).
 * - Every request carries the `x-rpc-effect-protocol` header (`PROTOCOL_VERSION` from
 *   `@rpc-effect/core`), so the server can refuse a client that speaks another wire format.
 * - `headers` are sent as HTTP headers; a function is evaluated once per request. They reach
 *   server middleware and handlers as `headers`.
 * - `fetch` replaces the global fetch, e.g. to call a `toWebHandler` handler without a network.
 *
 * **Gotchas**
 *
 * - `url` must be absolute `http:` / `https:`; a relative URL like `"/rpc"` throws when the link
 *   is created. In the browser use `new URL('/rpc', location.origin).href`.
 * - Cross-origin endpoints: the CORS preflight must allow the `x-rpc-effect-protocol` header
 *   (and `content-type`) in `Access-Control-Allow-Headers`, and expose it in
 *   `Access-Control-Expose-Headers` so a version mismatch reports
 *   `reason: "ProtocolVersionMismatch"`.
 *
 * **Example** (Calling a server with an auth header)
 *
 * ```ts
 * import { Schema } from 'effect';
 * import { query, Router } from '@rpc-effect/core';
 * import { createClient, httpLink } from '@rpc-effect/client';
 *
 * class Post extends Schema.Class<Post>('Post')({ id: Schema.Number, title: Schema.String }) {}
 * const appRouter = Router.make({
 *   post: { byId: query({ payload: { id: Schema.Number }, success: Post }) },
 * });
 *
 * declare const getToken: () => Promise<string>;
 *
 * const client = createClient(appRouter, {
 *   link: httpLink({
 *     url: 'http://localhost:3000/rpc', // must be absolute
 *     headers: async () => ({ authorization: `Bearer ${await getToken()}` }), // per request
 *   }),
 * });
 *
 * const post = await client.post.byId({ id: 1 }); // a Post instance
 * ```
 *
 * @see {@link HttpLinkOptions}
 * @category links
 * @since 0.1.0
 */
export const httpLink = (options: HttpLinkOptions): Link => {
  const url = String(options.url);
  assertAbsoluteUrl('httpLink', url, ['http', 'https']);
  return fromProtocol(
    RpcClient.layerProtocolHttp({ url }).pipe(
      Layer.provide([
        httpClientLayer('httpLink', options),
        serializationLayer(options.serialization),
      ]),
    ),
  );
};

/**
 * Options of {@link httpBatchLink}: the {@link HttpLinkOptions} plus `maxItems`.
 *
 * @category options
 * @since 0.1.0
 */
export type HttpBatchLinkOptions = HttpLinkOptions & {
  /**
   * Maximum number of calls in one POST (a positive integer); default: no limit. Keep it at or
   * below the server's `maxBatchSize`, or larger batches fail with `RpcTransportError`
   * (`reason: "PayloadTooLarge"`).
   */
  readonly maxItems?: number | undefined;
};

const queryTags = <Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>): ReadonlySet<string> =>
  new Set(
    Array.from(group.requests.values())
      .filter((rpc) => Context.get(rpc.annotations, ProcedureKind) === 'query')
      .map((rpc) => rpc._tag),
  );

/**
 * A link over HTTP (`fetch`) that sends the queries called in the same tick in one POST (tRPC's
 * `httpBatchLink`). Responses stream back per call with NDJSON, so each call settles as soon as
 * its own result arrives.
 *
 * **When to use**
 *
 * Use instead of {@link httpLink} when a page fires many queries at once (e.g. several
 * `useQuery` hooks) and one request per query is too many. Prefer {@link httpLink} when calls
 * set response headers or cookies, and {@link wsLink} for many concurrent subscriptions.
 *
 * **Details**
 *
 * - Built on `effect/rpc`'s batching HTTP protocol (`RpcClient.makeProtocolHttp` with `batch`).
 *   The first query opens a batch that is sent 1 ms later (`setTimeout(1)`, which is what Node
 *   makes of `setTimeout(0)`), so the queries called in the same tick share its POST. A batch
 *   holding `maxItems` calls is sent at once and the next query opens a new one.
 * - Mutations and subscriptions are not batched: each gets its own POST, like {@link httpLink}.
 * - The options of {@link httpLink} apply per POST: a `headers` function runs once per POST,
 *   and a non-2xx response or a network error fails every call of the POST with
 *   `RpcTransportError`. A typed failure or defect only fails its own call.
 * - Rpc headers (`createClient({ headers })`, `withHeaders`, per-call `headers`) travel with
 *   each call, so calls with different headers still share a POST.
 * - Aborting a call (`signal`, fiber interruption) rejects it at once with `RpcInterrupted`;
 *   the POST goes on for the other calls.
 * - Works with every `@rpc-effect/server` HTTP adapter; no server option is needed.
 *
 * **Gotchas**
 *
 * - The calls of a batch share one HTTP response: headers and cookies a handler sets apply to
 *   all of them and only if set before the first response chunk is written. Keep a `login`
 *   mutation (never batched) for cookies.
 * - A batch POST is never aborted for its callers, not even when every call of it is aborted:
 *   the server runs aborted calls to the end. `client.dispose()` aborts the POSTs still open.
 * - With `serialization: 'json'` the server answers only when every call of the POST has
 *   finished, so one slow (or aborted but still running) query holds back the others. Keep the
 *   default `"ndjson"`.
 * - `url` must be absolute `http:` / `https:` and `maxItems` a positive integer; otherwise the
 *   link throws when it is created.
 * - A server with `maxBatchSize` refuses a larger batch (every call of it fails with
 *   `RpcTransportError`, `reason: "PayloadTooLarge"`): set `maxItems` at or below it.
 *
 * **Example** (Two queries in one request)
 *
 * ```ts
 * import { Schema } from 'effect';
 * import { query, Router } from '@rpc-effect/core';
 * import { createClient, httpBatchLink } from '@rpc-effect/client';
 *
 * class Post extends Schema.Class<Post>('Post')({ id: Schema.Number, title: Schema.String }) {}
 * const appRouter = Router.make({
 *   post: { byId: query({ payload: { id: Schema.Number }, success: Post }) },
 * });
 *
 * const client = createClient(appRouter, {
 *   link: httpBatchLink({ url: 'http://localhost:3000/rpc', maxItems: 10 }),
 * });
 *
 * // Called in the same tick: one POST carries both queries.
 * const [first, second] = await Promise.all([
 *   client.post.byId({ id: 1 }),
 *   client.post.byId({ id: 2 }),
 * ]);
 * ```
 *
 * @see {@link HttpBatchLinkOptions}
 * @see {@link httpLink}
 * @category links
 * @since 0.1.0
 */
export const httpBatchLink = (options: HttpBatchLinkOptions): Link => {
  const url = String(options.url);
  assertAbsoluteUrl('httpBatchLink', url, ['http', 'https']);
  const { maxItems } = options;
  if (maxItems !== undefined && !(Number.isInteger(maxItems) && maxItems > 0)) {
    throw new Error(`httpBatchLink: maxItems must be a positive integer, got ${maxItems}`);
  }
  const transport = Layer.mergeAll(
    httpClientLayer('httpBatchLink', options),
    serializationLayer(options.serialization),
  );
  return make((group) => {
    const queries = queryTags(group);
    // Two upstream protocols over one HTTP client: queries go to the batching one.
    const protocol = Layer.effect(RpcClient.Protocol)(
      Effect.gen(function* () {
        const client = HttpClient.mapRequest(
          yield* HttpClient.HttpClient,
          HttpClientRequest.prependUrl(url),
        );
        // A timer, not 0: a 0 window only yields to the fiber scheduler.
        const batch = { window: '1 millis', maxSize: maxItems } as const;
        const batched = yield* RpcClient.makeProtocolHttp(client, { batch });
        const single = yield* RpcClient.makeProtocolHttp(client);
        return RpcClient.Protocol.of({
          ...single,
          // Each protocol writes the responses of its own requests, so both run (until disposed).
          run: (clientId, f) => Effect.raceFirst(batched.run(clientId, f), single.run(clientId, f)),
          send: (clientId, message) =>
            message._tag === 'Request' && queries.has(message.tag)
              ? batched.send(clientId, message)
              : single.send(clientId, message),
        });
      }),
    ).pipe(Layer.provide(transport));
    return fromProtocol(protocol).makeClient(group);
  });
};

/**
 * Options of {@link wsLink}.
 *
 * @category options
 * @since 0.1.0
 */
export interface WsLinkOptions {
  /** ABSOLUTE WebSocket url of the rpc endpoint, e.g. `"ws://localhost:3000/rpc"`. */
  readonly url: string | URL;
  /** Wire format, must match the server. Default `"ndjson"`. */
  readonly serialization?: SerializationOption | undefined;
  /** Reconnect on transient socket errors instead of failing in-flight calls. Default `false`. */
  readonly retryTransientErrors?: boolean | undefined;
  /**
   * The WebSocket implementation. Defaults to `globalThis.WebSocket` (browsers, Node >= 22,
   * Deno, Bun).
   */
  readonly WebSocket?: Layer.Layer<Socket.WebSocketConstructor> | undefined;
}

/** Adds the protocol version as a query parameter: browsers cannot set WebSocket headers. */
const withProtocolVersion = (url: string): string => {
  const parsed = new URL(url);
  parsed.searchParams.set(PROTOCOL_VERSION_HEADER, String(PROTOCOL_VERSION));
  return parsed.href;
};

/**
 * A link over a single multiplexed WebSocket connection (opened lazily on the first call,
 * closed by `client.dispose()`).
 *
 * **When to use**
 *
 * Use for real-time apps with many concurrent calls and subscriptions. Prefer {@link httpLink}
 * when the server only speaks HTTP (e.g. a `toWebHandler` fetch handler).
 *
 * **Details**
 *
 * - The server must use `RpcServer.layerHttp` with `protocol: "websocket"` and the same
 *   serialization, e.g. `layerHttp(router, { protocol: 'websocket', serialization: 'ndjson' })`
 *   from `@rpc-effect/server`.
 * - Rpc headers (`createClient({ headers })`, per-call `headers`) are sent with each rpc message.
 * - The url gets the protocol version as the `x-rpc-effect-protocol` query parameter (browsers
 *   cannot set WebSocket headers); other query parameters are kept.
 *
 * **Gotchas**
 *
 * - `url` must be absolute `ws:` / `wss:`; anything else throws when the link is created.
 * - A server on another protocol version refuses the upgrade with `400`. The WebSocket API does
 *   not expose that status, so calls fail with a plain `RpcTransportError` (no `reason`).
 * - Both the link and `layerHttp(..., { protocol: 'websocket' })` default to `"ndjson"`; if you
 *   set `serialization` on one side, set the same value on the other.
 *
 * **Example** (One WebSocket for every call)
 *
 * ```ts
 * import { Schema } from 'effect';
 * import { query, Router, subscription } from '@rpc-effect/core';
 * import { createClient, wsLink } from '@rpc-effect/client';
 *
 * const appRouter = Router.make({
 *   health: query({ success: Schema.Literal('ok') }),
 *   countdown: subscription({ payload: { from: Schema.Number }, success: Schema.Number }),
 * });
 *
 * const client = createClient(appRouter, {
 *   link: wsLink({ url: 'ws://localhost:3000/rpc', serialization: 'json' }),
 * });
 *
 * for await (const n of client.countdown({ from: 3 })) console.log(n);
 * await client.dispose(); // closes the socket
 * ```
 *
 * @see {@link WsLinkOptions}
 * @category links
 * @since 0.1.0
 */
export const wsLink = (options: WsLinkOptions): Link => {
  const url = String(options.url);
  assertAbsoluteUrl('wsLink', url, ['ws', 'wss']);
  return fromProtocol(
    RpcClient.layerProtocolSocket({ retryTransientErrors: options.retryTransientErrors }).pipe(
      Layer.provide([
        Socket.layerWebSocket(withProtocolVersion(url)).pipe(
          Layer.provide(options.WebSocket ?? Socket.layerWebSocketConstructorGlobal),
        ),
        serializationLayer(options.serialization),
      ]),
    ),
  );
};

/**
 * Options of {@link localLink}.
 *
 * @category options
 * @since 0.1.0
 */
export interface LocalLinkOptions<Handlers> {
  /**
   * The server implementation: the handlers layer (`router.group.toLayer({...})`) merged with the
   * server-side middleware layers. It is built once per client and released by `dispose()`.
   */
  readonly handlers: Layer.Layer<Handlers, unknown>;
}

/** Placeholder for the server-to-client callback until the client side exists. */
const ignoreMessage = (): Effect.Effect<void> => Effect.void;

/**
 * An in-process link: runs the router's handlers in the same process, with no serialization
 * (values are passed by reference).
 *
 * **When to use**
 *
 * Use in tests, SSR and server-side code that should use the client API. Prefer
 * `createCaller` from `@rpc-effect/server` when you do not need the client API.
 *
 * **Details**
 *
 * - Handler defects become `RpcDefect` without breaking later calls; interruption reaches the
 *   handler.
 * - The handler layer is built once per client (on the first call) and released by
 *   `dispose()`. Layer construction errors become defects (`RpcDefect`).
 * - The returned link is typed with the services the layer provides: `createClient` rejects it
 *   when a procedure handler (or a server middleware) of the router is missing.
 *
 * **Example** (Testing against in-process handlers)
 *
 * ```ts
 * import { Effect, Schema } from 'effect';
 * import { query, Router } from '@rpc-effect/core';
 * import { createClient, localLink } from '@rpc-effect/client';
 *
 * class Post extends Schema.Class<Post>('Post')({ id: Schema.Number, title: Schema.String }) {}
 * class PostNotFound extends Schema.TaggedError<PostNotFound>()('PostNotFound', {
 *   id: Schema.Number,
 * }) {}
 *
 * const appRouter = Router.make({
 *   post: { byId: query({ payload: { id: Schema.Number }, success: Post, error: PostNotFound }) },
 * });
 *
 * // `Handlers.make` from @rpc-effect/server returns the same kind of layer.
 * const handlers = appRouter.group.toLayer({
 *   'post.byId': ({ id }) =>
 *     id === 1 ? Effect.succeed(new Post({ id, title: 'Hello' })) : Effect.fail(new PostNotFound({ id })),
 * });
 *
 * const client = createClient(appRouter, { link: localLink({ handlers }) });
 * const post = await client.post.byId({ id: 1 });
 * await client.dispose(); // releases the handler layer
 * ```
 *
 * @see {@link createClient}
 * @category links
 * @since 0.1.0
 */
export const localLink = <Handlers>(options: LocalLinkOptions<Handlers>): Link<Handlers> =>
  make(<Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>) =>
    Effect.gen(function* () {
      // The layer provides `Handlers`; `createClient` checks (via `Link<Handlers>`) that it covers
      // `Rpc.ToHandler<Rpcs> | Rpc.Middleware<Rpcs>`, which is not expressible on this generic.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above: `createClient` type-checks that `Handlers` covers these services
      const context = (yield* Layer.build(
        // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- the public `handlers` option accepts any layer error; `orDie` turns it into a defect
        Layer.orDie(options.handlers),
      )) as unknown as Context.Context<Rpc.ToHandler<Rpcs> | Rpc.Middleware<Rpcs>>;
      let toClient: (message: RpcMessage.FromServer<Rpcs>) => Effect.Effect<void> = ignoreMessage;
      const server = yield* RpcServer.makeNoSerialization(group, {
        disableFatalDefects: true,
        onFromServer: (message) => toClient(message),
      }).pipe(Effect.provideContext(context));
      const { client, write } = yield* RpcClient.makeNoSerialization(group, {
        supportsAck: true,
        onFromClient: ({ message }) => server.write(0, message),
      });
      toClient = write;
      return client;
    }),
  );

/**
 * Call metadata passed to the `condition` predicate of {@link splitLink}.
 *
 * **Details**
 *
 * - `path` is the dot-joined procedure tag (`"post.byId"`).
 * - `kind` is `"query"`, `"mutation"` or `"subscription"`.
 * - `annotations` carries every key attached with `.annotate(Key, value)` on the procedure; read a
 *   key with `Context.get(op.annotations, Key)`.
 * - `input` is the payload passed to the call (`undefined` for procedures without input).
 * - `headers` are the resolved rpc headers for this call (client-level, `withHeaders` and
 *   per-call headers merged).
 *
 * @see {@link SplitLinkOptions}
 * @see {@link splitLink}
 * @category models
 * @since 0.1.0
 */
export interface SplitLinkOperation {
  /** The procedure's dot-joined path (its rpc tag), e.g. `"post.byId"`. */
  readonly path: string;
  /** The procedure kind: `"query"`, `"mutation"` or `"subscription"`. */
  readonly kind: ProcedureKind;
  /** Procedure annotations set with `.annotate(Key, value)`. */
  readonly annotations: Context.Context<never>;
  /** The input passed to the call (`undefined` when the procedure takes no input). */
  readonly input: unknown;
  /** Resolved rpc headers for this call. */
  readonly headers: Headers.Headers;
}

/**
 * Options of {@link splitLink}.
 *
 * @see {@link SplitLinkOperation}
 * @see {@link splitLink}
 * @category options
 * @since 0.1.0
 */
export interface SplitLinkOptions<TrueHandlers = unknown, FalseHandlers = unknown> {
  /**
   * Decides which branch handles a call: `true` routes to `options.true`, `false` to
   * `options.false`. Evaluated once per call; throwing fails the call with `RpcTransportError`.
   */
  readonly condition: (op: SplitLinkOperation) => boolean;
  /** Link used when `condition(op)` returns `true`. */
  readonly true: Link<TrueHandlers>;
  /** Link used when `condition(op)` returns `false`. */
  readonly false: Link<FalseHandlers>;
}

const cacheBranch = <Rpcs extends Rpc.Any, H>(
  link: Link<H>,
  group: RpcGroup.RpcGroup<Rpcs>,
  scope: Scope.Scope,
  context: Context.Context<Rpc.MiddlewareClient<Rpcs>>,
) =>
  Effect.cached(
    Effect.gen(function* () {
      const childScope = yield* Scope.fork(scope);
      return yield* Effect.suspend(() => link.makeClient(group)).pipe(
        Effect.provideContext(Context.add(context, Scope.Scope, childScope)),
        Effect.onError((cause) => Scope.close(childScope, Exit.failCause(cause))),
      );
    }),
  );

/**
 * Routes each call to one of two links based on a per-call predicate (tRPC's `splitLink`).
 *
 * **When to use**
 *
 * Use when different procedures or calls need different transports on one client — for example,
 * sending `subscription` procedures over {@link wsLink} while keeping queries and mutations on
 * {@link httpBatchLink}, or routing annotated / header-flagged calls to a separate endpoint.
 *
 * **Details**
 *
 * - Both branch links are built lazily on the first call routed to them and cached for the
 *   lifetime of the client. A branch that no call ever selects is never connected (so routing
 *   subscriptions to `wsLink` opens no WebSocket until a subscription actually runs).
 * - Disposing the client (`client.dispose()`) releases every branch that was initialized.
 * - `splitLink` calls can be nested in `true` or `false` to route across more than two links.
 * - If `condition(op)` throws, the call fails with `RpcTransportError` (same as a throwing
 *   `headers()` function) without breaking subsequent calls.
 *
 * **Gotchas**
 *
 * - When a branch is a {@link localLink}, `createClient` still requires that link's handler layer
 *   to cover the router's procedures because `condition` is evaluated dynamically at call time.
 * - `op.headers` contains the client's rpc headers (`createClient({ headers })`, `withHeaders`,
 *   per-call `{ headers }`), not transport-level `httpLink({ headers })` headers.
 *
 * **Example** (Subscriptions over WebSocket, queries and mutations over batched HTTP)
 *
 * ```ts
 * import { Schema } from 'effect';
 * import { query, Router, subscription } from '@rpc-effect/core';
 * import { createClient, httpBatchLink, splitLink, wsLink } from '@rpc-effect/client';
 *
 * const appRouter = Router.make({
 *   health: query({ success: Schema.Literal('ok') }),
 *   ticks: subscription({ success: Schema.Finite }),
 * });
 *
 * const client = createClient(appRouter, {
 *   link: splitLink({
 *     condition: (op) => op.kind === 'subscription',
 *     true: wsLink({ url: 'ws://localhost:3000/rpc' }),
 *     false: httpBatchLink({ url: 'http://localhost:3000/rpc' }),
 *   }),
 * });
 *
 * const status = await client.health(); // sent over httpBatchLink; no WebSocket opened yet
 * await client.dispose();
 * ```
 *
 * @see {@link SplitLinkOptions}
 * @see {@link SplitLinkOperation}
 * @category links
 * @since 0.1.0
 */
export const splitLink = <TrueHandlers = unknown, FalseHandlers = unknown>(
  options: SplitLinkOptions<TrueHandlers, FalseHandlers>,
): Link<TrueHandlers & FalseHandlers> =>
  make(<Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const context = yield* Effect.context<Rpc.MiddlewareClient<Rpcs>>();
      const getTrue = yield* cacheBranch(options.true, group, scope, context);
      const getFalse = yield* cacheBranch(options.false, group, scope, context);

      const select = (
        op: SplitLinkOperation,
      ): Effect.Effect<
        RpcClient.RpcClient<Rpcs, RpcClientError.RpcClientError>,
        RpcClientError.RpcClientError
      > =>
        Effect.try({
          try: () => options.condition(op),
          catch: (cause) =>
            new RpcClientError.RpcClientError({
              reason: new RpcClientError.RpcClientDefect({
                message: 'The condition() function of splitLink threw',
                cause,
              }),
            }),
        }).pipe(Effect.flatMap((matched) => (matched ? getTrue : getFalse)));

      const client: Record<string, unknown> = Object.create(null);
      for (const rpc of group.requests.values()) {
        const tag = rpc._tag;
        const kind = Context.get(rpc.annotations, ProcedureKind);
        const annotations = rpc.annotations;
        if (kind === 'subscription') {
          client[tag] = (input: unknown, callOptions?: { readonly headers?: Headers.Input }) =>
            Stream.unwrap(
              select({
                path: tag,
                kind,
                annotations,
                input,
                headers:
                  callOptions?.headers === undefined
                    ? Headers.empty
                    : Headers.fromInput(callOptions.headers),
              }).pipe(
                Effect.map((branch) => {
                  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `branch` is an `RpcClient<Rpcs>` and `tag` is a subscription rpc in `group`
                  const call = Reflect.get(branch, tag) as (
                    payload: unknown,
                    opts?: { readonly headers?: Headers.Input },
                  ) => Stream.Stream<unknown, unknown>;
                  return call(input, callOptions);
                }),
              ),
            );
        } else {
          client[tag] = (input: unknown, callOptions?: { readonly headers?: Headers.Input }) =>
            select({
              path: tag,
              kind,
              annotations,
              input,
              headers:
                callOptions?.headers === undefined
                  ? Headers.empty
                  : Headers.fromInput(callOptions.headers),
            }).pipe(
              Effect.flatMap((branch) => {
                // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `branch` is an `RpcClient<Rpcs>` and `tag` is a query/mutation rpc in `group`; the domain error union is restored by `Client<R>`
                const call = Reflect.get(branch, tag) as (
                  payload: unknown,
                  opts?: { readonly headers?: Headers.Input },
                ) => Effect.Effect<unknown, unknown>;
                // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- the erased domain error union is restored by `Client<R>`
                return call(input, callOptions);
              }),
            );
        }
      }
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every tag in `group` is populated above and delegates to a branch `RpcClient<Rpcs, RpcClientError>`
      return client as unknown as RpcClient.RpcClient<Rpcs, RpcClientError.RpcClientError>;
    }),
  );
