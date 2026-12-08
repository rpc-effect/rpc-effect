export type Tree = ReadonlyArray<Tree>;
export type MutableTree = Array<MutableTree>;
export type NestA = ReadonlyArray<NestB>;
export type NestB = ReadonlyArray<NestA>;
export type TupleTree = readonly [string, ReadonlyArray<TupleTree>];
export type MapTree = ReadonlyMap<string, MapTree>;
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };
