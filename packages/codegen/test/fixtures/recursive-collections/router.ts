import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { JsonValue, MapTree, MutableTree, NestA, Tree, TupleTree } from './models.js';

const tree: Tree = [[], [[]]];
const mutableTree: MutableTree = [[]];
const indirect: NestA = [[[]]];
const tupleTree: TupleTree = ['root', [['leaf', []]]];
const mapTree: MapTree = new Map([['child', new Map()]]);
const json: JsonValue = { label: 'root', items: [1, true, null, ['nested']] };

export const AppRouter = Router.make({
  tree: Procedure.query(() => Effect.succeed(tree)),
  mutableTree: Procedure.query(() => Effect.succeed(mutableTree)),
  indirect: Procedure.query(() => Effect.succeed(indirect)),
  tupleTree: Procedure.query(() => Effect.succeed(tupleTree)),
  mapTree: Procedure.query(() => Effect.succeed(mapTree)),
  json: Procedure.query(() => Effect.succeed(json)),
});
