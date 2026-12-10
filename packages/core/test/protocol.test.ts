import { Cause } from 'effect';
import { HttpClientError, HttpClientRequest, HttpClientResponse } from 'effect/http';
import { RpcClientError } from 'effect/rpc';
import { describe, expect, it } from 'vite-plus/test';
import {
  causeToClientError,
  checkProtocolVersion,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
  ProtocolVersionMismatch,
  RpcTransportError,
} from '../src/index.js';

/** The `RpcClientError` effect/rpc's HTTP protocol fails with on a non-2xx response. */
const statusError = (status: number, headers: Record<string, string> = {}) => {
  const request = HttpClientRequest.post('http://localhost/rpc');
  const response = HttpClientResponse.fromWeb(request, new Response(null, { status, headers }));
  return new RpcClientError.RpcClientError({
    reason: HttpClientError.HttpClientErrorSchema.fromHttpClientError(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.StatusCodeError({ request, response }),
      }),
    ),
  });
};

describe('checkProtocolVersion', () => {
  it('accepts a missing or empty version and the current version', () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(PROTOCOL_VERSION_HEADER).toBe('x-rpc-effect-protocol');
    expect(checkProtocolVersion(undefined)).toBeUndefined();
    expect(checkProtocolVersion(null)).toBeUndefined();
    expect(checkProtocolVersion('')).toBeUndefined();
    expect(checkProtocolVersion(String(PROTOCOL_VERSION))).toBeUndefined();
    expect(checkProtocolVersion(PROTOCOL_VERSION)).toBeUndefined();
  });

  it('refuses another version with a message naming both versions', () => {
    const mismatch = checkProtocolVersion('2');
    expect(mismatch).toBeInstanceOf(ProtocolVersionMismatch);
    expect(mismatch).toMatchObject({ clientVersion: '2', serverVersion: '1' });
    expect(mismatch?.message).toContain('the client speaks version 2');
    expect(mismatch?.message).toContain('the server speaks version 1');
  });
});

describe('causeToClientError on refused requests', () => {
  it('reads the HTTP status of a status error', () => {
    const error = causeToClientError(Cause.fail(statusError(503)));
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ status: 503 });
    expect(error).not.toHaveProperty('reason');
  });

  it('recognises 413 as PayloadTooLarge', () => {
    expect(causeToClientError(Cause.fail(statusError(413)))).toMatchObject({
      status: 413,
      reason: 'PayloadTooLarge',
    });
  });

  it('recognises 400 with the protocol header as ProtocolVersionMismatch', () => {
    expect(
      causeToClientError(Cause.fail(statusError(400, { [PROTOCOL_VERSION_HEADER]: '1' }))),
    ).toMatchObject({ status: 400, reason: 'ProtocolVersionMismatch' });
    expect(causeToClientError(Cause.fail(statusError(400)))).not.toHaveProperty('reason');
  });

  it('recognises a protocol defect caused by ProtocolVersionMismatch', () => {
    const mismatch = new ProtocolVersionMismatch({ clientVersion: '1', serverVersion: '2' });
    const error = causeToClientError(
      Cause.fail(
        new RpcClientError.RpcClientError({
          reason: new RpcClientError.RpcClientDefect({
            message: mismatch.message,
            cause: mismatch,
          }),
        }),
      ),
    );
    expect(error).toMatchObject({ reason: 'ProtocolVersionMismatch' });
    expect(error).not.toHaveProperty('status');
  });

  it('leaves other transport errors without status or reason', () => {
    const error = causeToClientError(
      Cause.fail(
        new RpcClientError.RpcClientError({
          reason: new RpcClientError.RpcClientDefect({ message: 'socket closed', cause: 'x' }),
        }),
      ),
    );
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).not.toHaveProperty('status');
    expect(error).not.toHaveProperty('reason');
  });
});
