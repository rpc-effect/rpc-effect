import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import { __proto__ } from './protoSchemas.js';

export const ProtoImportedRouter = Router.make({
  imported: Procedure.input({ __proto__ }).query(() => Effect.succeed('imported')),
});
