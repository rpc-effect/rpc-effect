// An inferred router (no `.output` / `.error`): clients import router.client.gen.ts.
import { Schema } from 'effect';
import { Procedure, Router } from '@rpc-effect/core';
import { findPost } from './db.server.js';

export const InferredRouter = Router.make({
  byId: Procedure.input({ id: Schema.Finite }).query(({ id }) => findPost(id)),
});
