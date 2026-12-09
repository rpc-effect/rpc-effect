import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import { AliasNestedRouter } from './aliases.js';
import Str from './defaultSchema.js';
import * as S from './schemas.js';

export const AliasRouter = Router.make({
  first: Procedure.input({ name: Str, tag: S.tag }).query(() => Effect.succeed('first')),
  nested: AliasNestedRouter,
});
