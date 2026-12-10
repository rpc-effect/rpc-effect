// Request size limits and the protocol version check, client and server together.
import { createServer } from 'node:http';
import { Effect, Layer, ManagedRuntime } from 'effect';
import { HttpRouter, HttpServer } from 'effect/http';
import { NodeHttpServer } from '@effect/platform-node';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  createClient,
  httpBatchLink,
  httpLink,
  RpcTransportError,
  wsLink,
} from '@rpc-effect/client';
import { PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
import { layerHttp } from '@rpc-effect/server';
import { runServer, type RunningServer } from '@rpc-effect/server/node';
import { appRouter, HandlersLive, User } from './fixtures.js';

const rejection = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
};

describe('maxBodySize and maxBatchSize over httpLink / httpBatchLink', () => {
  let server: RunningServer;

  beforeAll(async () => {
    server = await runServer(appRouter, {
      handlers: HandlersLive,
      port: 0,
      maxBodySize: 2048,
      maxBatchSize: 2,
    });
  });

  afterAll(async () => {
    await server?.dispose();
  });

  it('serves calls under the limits', async () => {
    await using client = createClient(appRouter, { link: httpLink({ url: server.url }) });
    await expect(client.user.create({ name: 'Ada' })).resolves.toBeInstanceOf(User);
  });

  it('rejects a body over maxBodySize with RpcTransportError reason PayloadTooLarge', async () => {
    await using client = createClient(appRouter, { link: httpLink({ url: server.url }) });
    const error = await rejection(client.user.create({ name: 'x'.repeat(5000) }));
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 413, reason: 'PayloadTooLarge' });
    expect(error).toHaveProperty('message', expect.stringContaining('2048 bytes'));
  });

  it('rejects a batch over maxBatchSize; httpBatchLink maxItems keeps batches under it', async () => {
    await using unbounded = createClient(appRouter, { link: httpBatchLink({ url: server.url }) });
    const results = await Promise.allSettled([
      unbounded.user.byId({ id: '1' }),
      unbounded.user.byId({ id: '2' }),
      unbounded.user.byId({ id: '3' }),
    ]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
    for (const result of results) {
      expect(result).toMatchObject({
        reason: {
          reason: 'PayloadTooLarge',
          status: 413,
          message: expect.stringContaining('at most 2'),
        },
      });
    }

    await using bounded = createClient(appRouter, {
      link: httpBatchLink({ url: server.url, maxItems: 2 }),
    });
    const users = await Promise.all([
      bounded.user.byId({ id: '1' }),
      bounded.user.byId({ id: '2' }),
      bounded.user.byId({ id: '3' }),
    ]);
    expect(users.every((user) => user instanceof User)).toBe(true);
  });
});

// Stands in for a client built with another major version of rpc-effect.
const otherVersion: typeof fetch = (input, init) => {
  const request = new Request(input, init);
  request.headers.set(PROTOCOL_VERSION_HEADER, '2');
  return fetch(request);
};

describe('protocol version', () => {
  let server: RunningServer;

  beforeAll(async () => {
    server = await runServer(appRouter, { handlers: HandlersLive, port: 0 });
  });

  afterAll(async () => {
    await server?.dispose();
  });

  it('refuses a client that speaks another version with reason ProtocolVersionMismatch', async () => {
    await using client = createClient(appRouter, {
      link: httpLink({ url: server.url, fetch: otherVersion }),
    });
    const error = await rejection(client.health());
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 400, reason: 'ProtocolVersionMismatch' });
    expect(error).toHaveProperty('message', expect.stringContaining('the client speaks version 2'));
    expect(error).toHaveProperty('message', expect.stringContaining('the server speaks version 1'));
  });

  it('accepts callers that send no version (curl, third-party clients)', async () => {
    const response = await fetch(server.url, {
      method: 'POST',
      headers: { 'content-type': 'application/ndjson' },
      body: `${JSON.stringify({ _tag: 'Request', id: '1', tag: 'health', payload: null, headers: [] })}\n`,
    });
    expect(response.status).toBe(200);
  });
});

describe('protocol version over websocket', () => {
  let runtime: ManagedRuntime.ManagedRuntime<HttpServer.HttpServer, unknown>;
  let port: number;

  beforeAll(async () => {
    const app = layerHttp(appRouter, { handlers: HandlersLive, protocol: 'websocket' });
    runtime = ManagedRuntime.make(
      HttpRouter.serve(app, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layer(() => createServer(), { port: 0 })),
      ),
    );
    const address = await runtime.runPromise(Effect.map(HttpServer.HttpServer, (s) => s.address));
    if (address._tag === 'UnixPathAddress') throw new Error('expected a TCP address');
    port = address.port;
  });

  afterAll(async () => {
    await runtime?.dispose();
  });

  it('wsLink states its version in the url and is accepted', async () => {
    await using client = createClient(appRouter, {
      link: wsLink({ url: `ws://localhost:${port}/rpc` }),
    });
    await expect(client.health()).resolves.toBe('ok');
  });

  it('refuses the upgrade of another version with 400 before the socket opens', async () => {
    const response = await fetch(`http://localhost:${port}/rpc?${PROTOCOL_VERSION_HEADER}=2`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      _tag: 'ProtocolVersionMismatch',
      clientVersion: '2',
      serverVersion: '1',
    });
  });
});
