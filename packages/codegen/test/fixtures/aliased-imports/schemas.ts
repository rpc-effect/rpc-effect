import { Schema } from 'effect';

export class Missing extends Schema.TaggedError<Missing>()('Missing', { id: Schema.Finite }) {}
