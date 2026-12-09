export interface A {
  readonly b: B | null;
}

export interface B {
  readonly a: A | null;
  readonly self: B | null;
}

export interface NodeA {
  readonly id: string;
  readonly next: NodeB | null;
}

export interface NodeB {
  readonly count: number;
  readonly next: NodeC | null;
}

export interface NodeC {
  readonly backToA: NodeA | null;
  readonly backToB: NodeB | null;
}
