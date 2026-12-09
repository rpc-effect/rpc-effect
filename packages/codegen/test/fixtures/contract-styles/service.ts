// A router service with explicit schemas: the class carries its handlers.
import { Context, Effect, Schema } from 'effect';
import { Procedure } from '@rpc-effect/core';
import { findPost } from './db.server.js';
import { Post, PostNotFound } from './models.js';

export class ServiceRouter extends Context.Service<ServiceRouter>()('ServiceRouter', {
  make: Effect.succeed({
    byId: Procedure.input({ id: Schema.Finite })
      .output(Post)
      .error(PostNotFound)
      .query(({ id }) => findPost(id)),
  }),
}) {}
