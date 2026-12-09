import { Schema } from 'effect';

export class Post extends Schema.Class<Post>('Post')({ id: Schema.Finite, title: Schema.String }) {}
export class PostNotFound extends Schema.TaggedError<PostNotFound>()('PostNotFound', {
  id: Schema.Finite,
}) {}
