import { Procedure, Router } from '@rpc-effect/core';
import { Effect, Schema } from 'effect';
import { ImportedRouter } from './other.js';

const id = Schema.Finite;

export const AppRouter = Router.make({
  get: Procedure.input({ id }).query(({ id: value }) => Effect.succeed(value)),
  imported: ImportedRouter,
});
