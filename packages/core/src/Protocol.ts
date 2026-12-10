/**
 * The rpc-effect wire protocol version: the number client and server compare to refuse a pairing
 * whose wire formats differ.
 *
 * `@rpc-effect/client`'s HTTP links send {@link PROTOCOL_VERSION} in the
 * {@link PROTOCOL_VERSION_HEADER} header (`wsLink` as a query parameter of the same name),
 * `@rpc-effect/electron` in its connect message. `@rpc-effect/server` and the Electron main
 * process check it with {@link checkProtocolVersion}: a missing version is accepted, a different
 * one is refused, and the client reports the refusal as an `RpcTransportError` whose `reason` is
 * `"ProtocolVersionMismatch"`.
 *
 * @since 0.2.0
 */
import { Schema } from 'effect';

/**
 * The version of the rpc-effect wire protocol this build speaks.
 *
 * **When to use**
 *
 * Use when writing a custom transport or a non-rpc-effect caller that should state which wire
 * format it speaks: send it in the {@link PROTOCOL_VERSION_HEADER} header.
 *
 * **Details**
 *
 * - Policy: the wire format changes only in a major release of the rpc-effect packages, and only
 *   then does this number change. Client and server must share a major version.
 * - Servers accept requests that carry no version (curl, third-party callers, older clients) and
 *   refuse requests that carry a different one.
 *
 * **Example** (Calling the endpoint by hand)
 *
 * ```ts
 * import { PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
 *
 * const headers = {
 *   'content-type': 'application/ndjson',
 *   [PROTOCOL_VERSION_HEADER]: String(PROTOCOL_VERSION),
 * };
 * ```
 *
 * @see {@link PROTOCOL_VERSION_HEADER}
 * @see {@link checkProtocolVersion}
 * @category constants
 * @since 0.2.0
 */
export const PROTOCOL_VERSION = 1 as const;

/**
 * Name of the HTTP header (and of the WebSocket query parameter) that carries
 * {@link PROTOCOL_VERSION}: `"x-rpc-effect-protocol"`.
 *
 * **When to use**
 *
 * Use to allow the header in a CORS configuration, or to send it from a custom caller.
 *
 * **Details**
 *
 * - `httpLink` and `httpBatchLink` send it with every request; `wsLink` appends it to the
 *   WebSocket url as a query parameter (browsers cannot set headers on a WebSocket).
 * - The server answers a refused version with `400`, a JSON body naming both versions, and this
 *   header set to the server's version.
 *
 * **Gotchas**
 *
 * - Cross-origin apps: the header makes the browser's CORS preflight list it in
 *   `Access-Control-Request-Headers`; add it to `Access-Control-Allow-Headers`. Also list it in
 *   `Access-Control-Expose-Headers`: the client reads it from a `400` to set
 *   `reason: "ProtocolVersionMismatch"`, and browsers hide unexposed response headers.
 *
 * **Example** (Allowing the header in CORS)
 *
 * ```ts
 * import { PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
 *
 * const allowHeaders = ['content-type', 'authorization', PROTOCOL_VERSION_HEADER].join(', ');
 * const exposeHeaders = PROTOCOL_VERSION_HEADER;
 * ```
 *
 * @see {@link PROTOCOL_VERSION}
 * @category constants
 * @since 0.2.0
 */
export const PROTOCOL_VERSION_HEADER = 'x-rpc-effect-protocol' as const;

/**
 * A client and a server that speak different versions of the rpc-effect wire protocol.
 *
 * **When to use**
 *
 * Use when writing a transport: return it from {@link checkProtocolVersion} on the server side,
 * or put it as the `cause` of the `RpcClientDefect` a client protocol fails with, so the client
 * reports an `RpcTransportError` with `reason: "ProtocolVersionMismatch"`. App code matches on
 * that `reason` instead.
 *
 * **Details**
 *
 * - `clientVersion` and `serverVersion` are the versions as sent (strings).
 * - `message` names both versions and the fix (same major version on both sides).
 *
 * **Example** (Describing a refused pairing)
 *
 * ```ts
 * import { ProtocolVersionMismatch } from '@rpc-effect/core';
 *
 * const mismatch = new ProtocolVersionMismatch({ clientVersion: '2', serverVersion: '1' });
 * console.log(mismatch.message);
 * ```
 *
 * @see {@link checkProtocolVersion}
 * @category errors
 * @since 0.2.0
 */
export class ProtocolVersionMismatch extends Schema.TaggedError<ProtocolVersionMismatch>()(
  '@rpc-effect/ProtocolVersionMismatch',
  {
    clientVersion: Schema.String,
    serverVersion: Schema.String,
  },
) {
  override get message(): string {
    return (
      `rpc-effect protocol version mismatch: the client speaks version ${this.clientVersion}, ` +
      `the server speaks version ${this.serverVersion}. ` +
      'Use the same major version of the rpc-effect packages on the client and the server.'
    );
  }
}

/**
 * Checks the protocol version a client sent against {@link PROTOCOL_VERSION}.
 *
 * **When to use**
 *
 * Use in a custom server transport to apply the same rule as `@rpc-effect/server`.
 *
 * **Details**
 *
 * - Returns `undefined` when the version is accepted: missing (`undefined`, `null`, `""`) or
 *   equal to {@link PROTOCOL_VERSION}.
 * - Returns a {@link ProtocolVersionMismatch} otherwise (`serverVersion` is this build's).
 *
 * **Example** (Refusing a request)
 *
 * ```ts
 * import { checkProtocolVersion, PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
 *
 * const refuse = (request: Request): Response | undefined => {
 *   const mismatch = checkProtocolVersion(request.headers.get(PROTOCOL_VERSION_HEADER));
 *   return mismatch === undefined
 *     ? undefined
 *     : Response.json({ _tag: mismatch._tag, message: mismatch.message }, { status: 400 });
 * };
 * ```
 *
 * @see {@link ProtocolVersionMismatch}
 * @category utils
 * @since 0.2.0
 */
export const checkProtocolVersion = (
  received: string | number | null | undefined,
): ProtocolVersionMismatch | undefined => {
  if (received === undefined || received === null) return undefined;
  const version = String(received).trim();
  if (version === '' || version === String(PROTOCOL_VERSION)) return undefined;
  return new ProtocolVersionMismatch({
    clientVersion: version,
    serverVersion: String(PROTOCOL_VERSION),
  });
};
