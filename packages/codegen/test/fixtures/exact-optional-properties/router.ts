import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { Profile, Tree, TreeOrUndefined } from './models.js';

const tree: Tree = { child: {} };
const treeOrUndefined: TreeOrUndefined = { child: undefined };
const profile: Profile = { nick: 'ada', bio: undefined, deletedAt: null, archivedAt: undefined };

export const AppRouter = Router.make({
  tree: Procedure.query(() => Effect.succeed(tree)),
  treeOrUndefined: Procedure.query(() => Effect.succeed(treeOrUndefined)),
  profile: Procedure.query(() => Effect.succeed(profile)),
});
