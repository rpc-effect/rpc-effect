// Server-only: its marker string must never reach a client bundle.
import { Effect } from 'effect';
import { Post, PostNotFound } from './models.js';

export const findPost = (id: number): Effect.Effect<Post, PostNotFound> =>
  id === 1
    ? Effect.succeed(new Post({ id, title: 'SERVER_ONLY_MARKER' }))
    : Effect.fail(new PostNotFound({ id }));
