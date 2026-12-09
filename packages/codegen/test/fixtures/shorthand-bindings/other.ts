import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import { id, tag } from './schemas.js';

export const ImportedRouter = Router.make({
  byTag: Procedure.input({ tag }).query(({ tag: value }) => Effect.succeed(value)),
  byStringId: Procedure.input({ id }).query(({ id: value }) => Effect.succeed(value)),
});
