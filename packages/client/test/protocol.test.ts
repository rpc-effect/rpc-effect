import { Layer } from 'effect';
import { Socket } from 'effect/socket';
import { PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { createClient, httpBatchLink, httpLink, RpcTransportError, wsLink } from '../src/index.js';
import { appRouter } from './fixtures.js';
import { rejectionOf } from './helpers.js';
import { startServer, type TestServer } from './servers.js';

/** A `fetch` that records each request and answers with `respond`. */
const recordingFetch = (respond: () => Response) => {
  const requests: Array<Request> = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    requests.push(new Request(input, init));
    return Promise.resolve(respond());
  };
  return { fetch, requests };
};

const refusal = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const links = {
  httpLink: (fetch: typeof globalThis.fetch) => httpLink({ url: 'http://localhost/rpc', fetch }),
  httpBatchLink: (fetch: typeof globalThis.fetch) =>
    httpBatchLink({ url: 'http://localhost/rpc', fetch }),
} as const;

describe.each(['httpLink', 'httpBatchLink'] as const)('%s and the wire protocol', (name) => {
  it('sends the protocol version header, even over a custom headers option', async () => {
    const { fetch, requests } = recordingFetch(() => new Response('', { status: 500 }));
    const client = createClient(appRouter, {
      link:
        name === 'httpLink'
          ? httpLink({
              url: 'http://localhost/rpc',
              fetch,
              headers: { [PROTOCOL_VERSION_HEADER]: '0' },
            })
          : links[name](fetch),
    });
    await rejectionOf(client.health());
    expect(requests[0]?.headers.get(PROTOCOL_VERSION_HEADER)).toBe(String(PROTOCOL_VERSION));
    await client.dispose();
  });

  it('rejects a 413 with RpcTransportError reason PayloadTooLarge and the server message', async () => {
    const { fetch } = recordingFetch(() =>
      refusal(413, { _tag: 'BatchTooLarge', message: 'at most 3 calls per request' }),
    );
    const client = createClient(appRouter, { link: links[name](fetch) });
    const error = await rejectionOf(client.health());
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 413, reason: 'PayloadTooLarge' });
    expect(error).toHaveProperty('message', expect.stringContaining('at most 3 calls per request'));
    await client.dispose();
  });

  it('rejects a version refusal with reason ProtocolVersionMismatch', async () => {
    const message = 'rpc-effect protocol version mismatch: the client speaks version 1, ...';
    const { fetch } = recordingFetch(() =>
      refusal(
        400,
        { _tag: 'ProtocolVersionMismatch', message },
        { [PROTOCOL_VERSION_HEADER]: '2' },
      ),
    );
    const client = createClient(appRouter, { link: links[name](fetch) });
    const error = await rejectionOf(client.health());
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 400, reason: 'ProtocolVersionMismatch' });
    expect(error).toHaveProperty('message', expect.stringContaining('protocol version mismatch'));
    await client.dispose();
  });

  it('keeps other statuses without a reason, with the start of a text body', async () => {
    const { fetch } = recordingFetch(() => new Response('upstream down', { status: 502 }));
    const client = createClient(appRouter, { link: links[name](fetch) });
    const error = await rejectionOf(client.health());
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 502 });
    expect(error).not.toHaveProperty('reason');
    expect(error).toHaveProperty('message', expect.stringContaining('upstream down'));
    await client.dispose();
  });
});

describe('wsLink and the wire protocol', () => {
  let server: TestServer;

  beforeAll(async () => {
    server = await startServer({ protocol: 'websocket' });
  });

  afterAll(async () => {
    await server.dispose();
  });

  it('sends the protocol version as a query parameter of the socket url', async () => {
    const urls: Array<string> = [];
    const recording = Layer.succeed(Socket.WebSocketConstructor)((url, options) => {
      urls.push(url);
      if (options !== undefined && typeof options !== 'string' && !Array.isArray(options)) {
        throw new TypeError('unexpected WebSocket options');
      }
      return new globalThis.WebSocket(url, options);
    });
    const client = createClient(appRouter, {
      link: wsLink({ url: `${server.wsUrl}?token=abc`, WebSocket: recording }),
    });
    await expect(client.health()).resolves.toBe('ok');
    const url = new URL(urls[0] ?? '');
    expect(url.searchParams.get(PROTOCOL_VERSION_HEADER)).toBe(String(PROTOCOL_VERSION));
    expect(url.searchParams.get('token')).toBe('abc');
    await client.dispose();
  });
});
