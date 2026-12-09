import { Handlers } from '@rpc-effect/server';
import { contract } from './contract.js';
import { findPost } from './db.server.js';

export const HandlersLive = Handlers.make(contract, { byId: ({ id }) => findPost(id) });
