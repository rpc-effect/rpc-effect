// Procedure, Router, query and Effect imported under other local names, and through a namespace.
import { Procedure as Proc, Router as R, query as q } from '@rpc-effect/core';
import * as Core from '@rpc-effect/core';
import { Context, Effect as Fx, Schema } from 'effect';
import * as EffectNs from 'effect';
import { Eff } from './barrel.js';
import { Missing } from './schemas.js';

export const AppRouter = R.make({
  double: Proc.input({ n: Schema.Finite }).query(({ n }) => Fx.succeed(n * 2)),
  find: Core.Procedure.input({ id: Schema.Finite }).query(({ id }) =>
    id === 1 ? Fx.succeed({ id, name: 'one' }) : Fx.fail(new Missing({ id })),
  ),
  version: q({ success: Schema.String }),
  checked: Proc.input({ id: Schema.Finite })
    .error(Missing)
    .query(({ id }) => (id === 0 ? Fx.fail(new Missing({ id })) : Fx.succeed(id))),
  // explicit type arguments widen the success type; the client module keeps them
  widened: q<typeof Schema.String, Schema.Union<[typeof Schema.String, typeof Schema.Finite]>>({
    payload: Schema.String,
    success: Schema.Union([Schema.String, Schema.Finite]),
  }),
  nested: Core.Router.make({ ping: Proc.mutation(() => Fx.void) }),
});

export class AliasedService extends Context.Service<AliasedService>()('AliasedService', {
  make: Fx.succeed({ count: Proc.query(() => Fx.succeed(3)) }),
}) {}

// `effect` through a namespace import, and a failure whose `_tag` is a union of literals.
export class NamespaceService extends EffectNs.Context.Service<NamespaceService>()(
  'NamespaceService',
  {
    make: EffectNs.Effect.succeed({
      risky: Proc.query(
        () =>
          EffectNs.Effect.fail(
            Math.random() > 0.5 ? { _tag: 'Busy' as const } : { _tag: 'Down' as const },
          ) as EffectNs.Effect.Effect<never, { readonly _tag: 'Busy' | 'Down' }>,
      ),
    }),
  },
) {}

// `Effect` renamed by a barrel (`export { Effect as Eff } from 'effect'`).
export class BarrelService extends Context.Service<BarrelService>()('BarrelService', {
  make: Eff.succeed({ total: Proc.query(() => Eff.succeed(10)) }),
}) {}
