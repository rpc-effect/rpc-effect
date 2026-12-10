/**
 * The options of the codegen bundler plugins, in a module of their own: the declarations of an
 * entry that imports only this module do not load unplugin's, which import every bundler's types.
 *
 * @since 0.1.0
 */

/**
 * Options of the codegen bundler plugins (every `@rpc-effect/codegen/<bundler>` entry and the
 * `/loader`).
 *
 * @category models
 * @since 0.1.0
 */
export interface CodegenPluginOptions {
  /** The router modules to generate for (relative to `root`). */
  readonly routers: ReadonlyArray<string>;
  /** The `tsconfig.json` of the routers (default: `tsconfig.json`, relative to `root`). */
  readonly project?: string | undefined;
  /**
   * Base directory for `routers` and `project` (default: the bundler's root: Vite `root`, esbuild
   * `absWorkingDir`, webpack / Rspack `context`; else `process.cwd()`).
   */
  readonly root?: string | undefined;
}
