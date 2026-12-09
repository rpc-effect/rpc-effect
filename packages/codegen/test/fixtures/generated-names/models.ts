export interface Tree {
  readonly label: string;
  readonly children: ReadonlyArray<Tree>;
}
