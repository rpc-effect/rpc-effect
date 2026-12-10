import { Effect, Schema } from 'effect';
import { mutation, PROTOCOL_VERSION_HEADER, Router } from '@rpc-effect/core';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Handlers, layerHttp, toWebHandler } from '../src/index.js';
import type { ServerOptions, WebHandler } from '../src/index.js';
import { runServer } from '../src/node.js';
import { readFrames } from './wire.js';

const router = Router.make({
  echo: mutation({ payload: { text: Schema.String }, success: Schema.String }),
});

let calls = 0;
const HandlersLive = Handlers.make(router, {
  echo: ({ text }) =>
    Effect.sync(() => {
      calls++;
      return text;
    }),
});

const message = (id: number, text: string) => ({
  _tag: 'Request',
  id: String(id),
  tag: 'echo',
  payload: { text },
  headers: [],
});

/** An NDJSON (or JSON) body with `count` echo calls of `text`. */
const body = (count: number, text = 'hi', format: 'ndjson' | 'json' = 'ndjson'): string => {
  const messages = Array.from({ length: count }, (_, i) => message(i + 1, text));
  return format === 'ndjson'
    ? messages.map((m) => `${JSON.stringify(m)}\n`).join('')
    : JSON.stringify(messages);
};

const post = (
  payload: string | ReadableStream<Uint8Array>,
  options: { readonly headers?: Record<string, string>; readonly format?: 'ndjson' | 'json' } = {},
): Request =>
  new Request('http://localhost/rpc', {
    method: 'POST',
    headers: { 'content-type': `application/${options.format ?? 'ndjson'}`, ...options.headers },
    body: payload,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `duplex` is required by undici for stream bodies but missing from the DOM `RequestInit` type
    ...({ duplex: 'half' } as object),
  });

/** A body streamed in chunks, so the request has no `content-length`. */
const streamed = (text: string, chunkSize = 64): ReadableStream<Uint8Array> => {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
};

let web: WebHandler | undefined;
const serve = async (options: Omit<ServerOptions, 'path'> = {}): Promise<WebHandler> => {
  calls = 0;
  web = await toWebHandler(router, { handlers: HandlersLive, ...options });
  return web;
};

afterEach(async () => {
  await web?.dispose();
  web = undefined;
});

const exits = async (response: Response) =>
  (await readFrames(response)).filter((frame) => frame._tag === 'Exit');

describe('request size limits', () => {
  it('accepts large bodies and batches when no limit is set (the default)', async () => {
    const { handler } = await serve();
    const big = await handler(post(body(1, 'x'.repeat(1_000_000))));
    expect(big.status).toBe(200);
    const many = await handler(post(body(200)));
    expect(many.status).toBe(200);
    expect(await exits(many)).toHaveLength(200);
  });

  describe('maxBodySize', () => {
    const limit = 1024;

    it('accepts a body at or under the limit', async () => {
      const { handler } = await serve({ maxBodySize: limit });
      const payload = body(1, 'x'.repeat(100));
      expect(payload.length).toBeLessThan(limit);
      const response = await handler(post(payload));
      expect(response.status).toBe(200);
      expect(await exits(response)).toHaveLength(1);
      expect(calls).toBe(1);
    });

    it('answers 413 on a content-length over the limit without reading the body', async () => {
      const { handler } = await serve({ maxBodySize: limit });
      let pulled = false;
      // highWaterMark 0: `pull` runs only when someone reads the body.
      const lazy = new ReadableStream<Uint8Array>(
        {
          pull() {
            pulled = true;
            throw new Error('the body must not be read');
          },
        },
        { highWaterMark: 0 },
      );
      const response = await handler(post(lazy, { headers: { 'content-length': '5000' } }));
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ _tag: 'PayloadTooLarge' });
      expect(pulled).toBe(false);
      expect(calls).toBe(0);
    });

    it('answers 413 on a streamed body without content-length once it passes the limit', async () => {
      const { handler } = await serve({ maxBodySize: limit });
      const response = await handler(post(streamed(body(1, 'x'.repeat(10 * limit)))));
      expect(response.status).toBe(413);
      const json: unknown = await response.json();
      expect(json).toMatchObject({ _tag: 'PayloadTooLarge' });
      expect(JSON.stringify(json)).toContain(`${limit} bytes`);
      expect(calls).toBe(0);
    });

    it('accepts a streamed body under the limit', async () => {
      const { handler } = await serve({ maxBodySize: limit });
      const response = await handler(post(streamed(body(2))));
      expect(response.status).toBe(200);
      expect(await exits(response)).toHaveLength(2);
    });
  });

  describe('maxBatchSize', () => {
    it.each(['ndjson', 'json'] as const)(
      'accepts up to the limit and refuses more (%s)',
      async (format) => {
        const { handler } = await serve({ maxBatchSize: 3, serialization: format });
        const ok = await handler(post(body(3, 'hi', format), { format }));
        expect(ok.status).toBe(200);
        expect(calls).toBe(3);

        calls = 0;
        const refused = await handler(post(body(4, 'hi', format), { format }));
        expect(refused.status).toBe(413);
        const json: unknown = await refused.json();
        expect(json).toMatchObject({ _tag: 'BatchTooLarge' });
        expect(JSON.stringify(json)).toContain('at most 3');
        expect(calls).toBe(0);
      },
    );

    it('combines with maxBodySize', async () => {
      const { handler } = await serve({ maxBatchSize: 2, maxBodySize: 10_000 });
      expect((await handler(post(body(2)))).status).toBe(200);
      expect((await handler(post(body(3)))).status).toBe(413);
      expect((await handler(post(streamed(body(1, 'x'.repeat(20_000)))))).status).toBe(413);
    });
  });

  it('rejects a limit that is not a positive integer', () => {
    expect(() => layerHttp(router, { maxBodySize: 0 })).toThrow(
      /maxBodySize must be a positive integer/,
    );
    expect(() => layerHttp(router, { maxBatchSize: 1.5 })).toThrow(/maxBatchSize/);
  });

  it('applies to the Node adapter', async () => {
    calls = 0;
    await using server = await runServer(router, {
      handlers: HandlersLive,
      port: 0,
      maxBodySize: 1024,
      maxBatchSize: 2,
    });
    const send = (payload: string | ReadableStream<Uint8Array>) =>
      fetch(server.url, {
        method: 'POST',
        headers: { 'content-type': 'application/ndjson' },
        body: payload,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see `post`
        ...({ duplex: 'half' } as object),
      });
    expect((await send(body(2))).status).toBe(200);
    expect((await send(body(3))).status).toBe(413);
    expect((await send(body(1, 'x'.repeat(5000)))).status).toBe(413);
    expect((await send(streamed(body(1, 'x'.repeat(5000))))).status).toBe(413);
    expect(calls).toBe(2);
  });
});

describe('protocol version header', () => {
  it('accepts requests without the header and with the current version', async () => {
    const { handler } = await serve();
    expect((await handler(post(body(1)))).status).toBe(200);
    expect(
      (await handler(post(body(1), { headers: { [PROTOCOL_VERSION_HEADER]: '1' } }))).status,
    ).toBe(200);
    expect(calls).toBe(2);
  });

  it('answers 400 naming both versions to another version, without running handlers', async () => {
    const { handler } = await serve();
    const response = await handler(post(body(1), { headers: { [PROTOCOL_VERSION_HEADER]: '99' } }));
    expect(response.status).toBe(400);
    expect(response.headers.get(PROTOCOL_VERSION_HEADER)).toBe('1');
    const json: unknown = await response.json();
    expect(json).toMatchObject({
      _tag: 'ProtocolVersionMismatch',
      clientVersion: '99',
      serverVersion: '1',
    });
    expect(JSON.stringify(json)).toContain('the client speaks version 99');
    expect(calls).toBe(0);
  });
});
