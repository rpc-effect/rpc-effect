import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type {
  JsonValue,
  LabeledTree,
  MapTree,
  MutableTree,
  MutableTupleTree,
  NestA,
  Tree,
  TupleTree,
} from './models.js';

// Declared in the router module: the recursive annotation must expand it, not import it.
export type Label = 'a' | 'b';
// A generic union alias, also router-local: its instantiation is expanded as well.
export type Maybe<T> = T | null;

const tree: Tree = [[], [[]]];
const mutableTree: MutableTree = [[]];
const indirect: NestA = [[[]]];
const tupleTree: TupleTree = ['root', [['leaf', []]]];
const mapTree: MapTree = new Map([['child', new Map()]]);
const mutableTupleTree: MutableTupleTree = ['root', [['leaf', []]]];
const labeled: LabeledTree<Label> = { label: 'a', children: [{ label: 'b', children: [] }] };
const maybeLabeled: LabeledTree<Maybe<string>> = {
  label: null,
  children: [{ label: 'x', children: [] }],
};
const json: JsonValue = { label: 'root', items: [1, true, null, ['nested']] };

export const AppRouter = Router.make({
  tree: Procedure.query(() => Effect.succeed(tree)),
  mutableTree: Procedure.query(() => Effect.succeed(mutableTree)),
  indirect: Procedure.query(() => Effect.succeed(indirect)),
  tupleTree: Procedure.query(() => Effect.succeed(tupleTree)),
  mapTree: Procedure.query(() => Effect.succeed(mapTree)),
  mutableTupleTree: Procedure.query(() => Effect.succeed(mutableTupleTree)),
  labeled: Procedure.query(() => Effect.succeed(labeled)),
  maybeLabeled: Procedure.query(() => Effect.succeed(maybeLabeled)),
  json: Procedure.query(() => Effect.succeed(json)),
});
