export interface Tree {
  readonly child?: Tree;
}

export interface TreeOrUndefined {
  readonly child?: TreeOrUndefined | undefined;
}

export interface Profile {
  readonly nick?: string;
  readonly bio?: string | undefined;
  readonly deletedAt?: Date | null;
  readonly archivedAt?: Date | null | undefined;
  readonly reserved?: undefined;
}
