// Checks run on an rpc HTTP request before `effect/rpc` sees it: the protocol version header, the
// body size and the number of calls in one request. A refused request is answered here, without
// running any handler.
import { ByteSize, Effect } from 'effect';
import type { Scope } from 'effect';
import { HttpServerRequest, HttpServerResponse } from 'effect/http';
import type { HttpServerError } from 'effect/http';
import type { RpcSerialization } from 'effect/rpc';
import { checkProtocolVersion, PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';

/** The route handler `effect/rpc` builds for an rpc endpoint. */
export type RpcHttpEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Scope.Scope | HttpServerRequest.HttpServerRequest
>;

export interface Limits {
  readonly maxBodySize?: number | undefined;
  readonly maxBatchSize?: number | undefined;
}

/** Throws on a limit that is set but not a positive integer (a configuration mistake). */
export const assertLimits = (owner: string, limits: Limits): void => {
  for (const name of ['maxBodySize', 'maxBatchSize'] as const) {
    const value = limits[name];
    if (value !== undefined && !(Number.isSafeInteger(value) && value > 0)) {
      throw new Error(`${owner}: ${name} must be a positive integer, got ${value}`);
    }
  }
};

const refuse = (
  status: number,
  body: { readonly _tag: string; readonly message: string } & Record<string, unknown>,
  headers?: Record<string, string>,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(body, headers === undefined ? { status } : { status, headers });

const bodyTooLarge = (maxBodySize: number) =>
  refuse(413, {
    _tag: 'PayloadTooLarge',
    message: `The request body exceeds the server's limit of ${maxBodySize} bytes (maxBodySize)`,
  });

const batchTooLarge = (calls: number, maxBatchSize: number) =>
  refuse(413, {
    _tag: 'BatchTooLarge',
    message:
      `The request carries ${calls} calls; the server accepts at most ${maxBatchSize} per ` +
      'request (maxBatchSize). Lower httpBatchLink maxItems to match.',
  });

const receivedVersion = (
  request: HttpServerRequest.HttpServerRequest,
  readQuery: boolean,
): string | undefined => {
  const header = request.headers[PROTOCOL_VERSION_HEADER];
  if (header !== undefined || !readQuery) return header;
  try {
    return (
      new URL(request.url, 'http://localhost').searchParams.get(PROTOCOL_VERSION_HEADER) ??
      undefined
    );
  } catch {
    return undefined;
  }
};

/** The `400` answer to a client that speaks another protocol version, or `undefined`. */
const versionRefusal = (
  request: HttpServerRequest.HttpServerRequest,
  readQuery: boolean,
): HttpServerResponse.HttpServerResponse | undefined => {
  const mismatch = checkProtocolVersion(receivedVersion(request, readQuery));
  if (mismatch === undefined) return undefined;
  return refuse(
    400,
    {
      _tag: 'ProtocolVersionMismatch',
      message: mismatch.message,
      clientVersion: mismatch.clientVersion,
      serverVersion: mismatch.serverVersion,
    },
    { [PROTOCOL_VERSION_HEADER]: String(PROTOCOL_VERSION) },
  );
};

const isBodyTooLarge = (error: HttpServerError.HttpServerError): boolean =>
  error.reason._tag === 'RequestParseError' && error.reason.reason === 'BodyTooLarge';

const countCalls = (
  serialization: RpcSerialization.RpcSerialization['Service'],
  body: string | Uint8Array,
): number | undefined => {
  let decoded: ReadonlyArray<unknown>;
  try {
    decoded = serialization.makeUnsafe().decode(body);
  } catch {
    // Malformed: `effect/rpc` answers it with a defect, as without a limit.
    return undefined;
  }
  let calls = 0;
  for (const message of decoded) {
    if (typeof message === 'object' && message !== null && '_tag' in message) {
      if (message._tag === 'Request') calls++;
    }
  }
  return calls;
};

/** Guards the POST route of the HTTP protocol. */
export const guardHttp = (
  httpEffect: RpcHttpEffect,
  serialization: RpcSerialization.RpcSerialization['Service'],
  { maxBodySize, maxBatchSize }: Limits,
): RpcHttpEffect =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
    const refused = versionRefusal(request, false);
    if (refused !== undefined) return Effect.succeed(refused);
    if (maxBodySize === undefined && maxBatchSize === undefined) return httpEffect;
    if (maxBodySize !== undefined) {
      const length = request.headers['content-length'];
      if (length !== undefined && /^\d+$/.test(length) && Number(length) > maxBodySize) {
        return Effect.succeed(bodyTooLarge(maxBodySize));
      }
    }
    // Read the body once, under the limit: the request caches it, so `effect/rpc` reuses it.
    // Without `content-length` (chunked), reading stops as soon as the limit is passed.
    const isBinary = !serialization.contentType.includes('json');
    const read: Effect.Effect<string | Uint8Array, HttpServerError.HttpServerError> = isBinary
      ? Effect.map(request.arrayBuffer, (buffer) => new Uint8Array(buffer))
      : request.text;
    return read.pipe(
      maxBodySize === undefined
        ? (effect) => effect
        : Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(maxBodySize)),
      Effect.matchEffect({
        onFailure: (error) =>
          maxBodySize !== undefined && isBodyTooLarge(error)
            ? Effect.succeed(bodyTooLarge(maxBodySize))
            : // Any other read failure is `effect/rpc`'s to answer, as without a limit.
              httpEffect,
        onSuccess: (body) => {
          if (maxBatchSize === undefined) return httpEffect;
          const calls = countCalls(serialization, body);
          return calls !== undefined && calls > maxBatchSize
            ? Effect.succeed(batchTooLarge(calls, maxBatchSize))
            : httpEffect;
        },
      }),
    );
  });

/**
 * Guards the GET (upgrade) route of the WebSocket protocol. Browsers cannot set headers on a
 * WebSocket, so the version is also read from the query parameter of the same name.
 */
export const guardWebsocket = (httpEffect: RpcHttpEffect): RpcHttpEffect =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
    const refused = versionRefusal(request, true);
    return refused === undefined ? httpEffect : Effect.succeed(refused);
  });
