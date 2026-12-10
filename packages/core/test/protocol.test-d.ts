import { describe, expectTypeOf, it } from 'vite-plus/test';
import { checkProtocolVersion, PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from '../src/index.js';
import type {
  ClientError,
  ProtocolVersionMismatch,
  RpcDefect,
  RpcInterrupted,
  RpcTransportError,
  RpcTransportErrorReason,
} from '../src/index.js';
import type { PostNotFound } from './fixtures.js';

describe('protocol version', () => {
  it('exports literal constants', () => {
    expectTypeOf(PROTOCOL_VERSION).toEqualTypeOf<1>();
    expectTypeOf(PROTOCOL_VERSION_HEADER).toEqualTypeOf<'x-rpc-effect-protocol'>();
  });

  it('checkProtocolVersion returns a mismatch or undefined', () => {
    expectTypeOf(checkProtocolVersion('2')).toEqualTypeOf<ProtocolVersionMismatch | undefined>();
    expectTypeOf<
      ProtocolVersionMismatch['_tag']
    >().toEqualTypeOf<'@rpc-effect/ProtocolVersionMismatch'>();
  });
});

describe('RpcTransportError refusal details', () => {
  it('carries an optional status and a discriminable reason', () => {
    expectTypeOf<RpcTransportError['status']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<RpcTransportError['reason']>().toEqualTypeOf<
      RpcTransportErrorReason | undefined
    >();
    expectTypeOf<RpcTransportErrorReason>().toEqualTypeOf<
      'ProtocolVersionMismatch' | 'PayloadTooLarge'
    >();
  });

  it('keeps refusals inside the existing ClientError union', () => {
    expectTypeOf<ClientError<PostNotFound>>().toEqualTypeOf<
      PostNotFound | RpcDefect | RpcTransportError | RpcInterrupted
    >();
    const error = null! as ClientError<PostNotFound>;
    if (
      error._tag === '@rpc-effect/RpcTransportError' &&
      error.reason === 'ProtocolVersionMismatch'
    ) {
      expectTypeOf(error).toEqualTypeOf<RpcTransportError>();
    }
  });
});
