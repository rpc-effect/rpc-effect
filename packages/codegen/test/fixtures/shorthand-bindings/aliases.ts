import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import value from './defaultSchema.js';
import * as schemas from './schemas.js';

// The same default / namespace import under other local names than in `aliasRouter.ts`.
export const AliasNestedRouter = Router.make({
  byDefault: Procedure.input({ value }).query(() => Effect.succeed('default')),
  byNamespace: Procedure.input({ schemas: schemas.tag }).query(() => Effect.succeed('namespace')),
});
