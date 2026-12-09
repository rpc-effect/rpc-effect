// A schema-only router: what a browser imports. Its handlers live in server.ts.
import { Schema } from 'effect';
import { query, Router } from '@rpc-effect/core';
import { Post, PostNotFound } from './models.js';

export const contract = Router.make({
  byId: query({ payload: { id: Schema.Finite }, success: Post, error: PostNotFound }),
});
