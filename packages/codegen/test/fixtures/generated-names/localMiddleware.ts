import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import { RpcMiddleware } from 'effect/rpc';

// A root middleware the client cannot import: reported as an error, not thrown.
class Local extends RpcMiddleware.Service<Local>()('Local') {}

export const LocalRouter = Router.make({
  ping: Procedure.query(() => Effect.succeed('pong')),
}).middleware(Local);
