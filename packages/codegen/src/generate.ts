/**
 * The schema generator: reads the routers of a TypeScript project with the TypeScript 7 checker
 * API and writes, next to each router module, the schemas inferred from its handlers.
 *
 * For `router.ts` it writes two modules:
 *
 * - `router.gen.ts` (server): `Router.withSchemas(AppRouter, { ... })` over the router module
 *   itself, with the inferred `output` / `error` schemas of every procedure written without
 *   `.output`. Serve this one (for a service source, a router service with the source's key: serve
 *   it with `Handlers.fromService`).
 * - `router.client.gen.ts` (client): the same contract as a schema-only router (`query({...})`
 *   definitions, no handlers, no import of the router module). Give this router to clients, so
 *   handler code and server-only imports stay out of client bundles. A compile-time check in it
 *   fails when it no longer matches the server router. Procedure annotations (`.annotate(key,
 *   value)`) are not copied: they are server-side metadata, kept by `router.gen.ts`.
 *
 * A router service's `make` may be `Effect.succeed({...})`, `Effect.sync(() => ({...}))` or
 * `Effect.gen(function* () { ...; return {...} })` (it may read services); a schema must not
 * depend on a value declared in `make`. A service whose `make` yields no procedure, router or
 * router service is not a router and is skipped.
 *
 * @since 0.1.0
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  API,
  ElementFlags,
  NodeBuilderFlags,
  ObjectFlags,
  SignatureKind,
  SymbolFlags,
  TypeFlags,
} from 'typescript/unstable/sync';
import type {
  Checker,
  Program,
  Project,
  Symbol as TsSymbol,
  Type,
  TypeReference,
} from 'typescript/unstable/sync';
import {
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isComputedPropertyName,
  isFunctionExpression,
  isHeritageClause,
  isIdentifier,
  isImportClause,
  isImportDeclaration,
  isImportSpecifier,
  isNamespaceImport,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  SyntaxKind,
} from 'typescript/unstable/ast';
import type {
  CallExpression,
  ClassDeclaration,
  Expression,
  Node,
  ObjectLiteralExpression,
  SourceFile,
} from 'typescript/unstable/ast';

/**
 * Options of {@link generate} and {@link createGenerator}.
 *
 * @category models
 * @since 0.1.0
 */
export interface GenerateOptions {
  /** The `tsconfig.json` of the project that contains the routers. */
  readonly project: string;
  /** The router modules to generate for (paths, relative to `cwd`). */
  readonly routers: ReadonlyArray<string>;
  /** Base directory for relative paths (default: `process.cwd()`). */
  readonly cwd?: string | undefined;
  /** Write the generated modules (default `true`); `false` only returns them. */
  readonly write?: boolean | undefined;
}

/**
 * One generated module.
 *
 * @category models
 * @since 0.1.0
 */
export interface GeneratedFile {
  /** Absolute path of the module. */
  readonly path: string;
  /** Its full contents. */
  readonly content: string;
  /** Whether it differs from the file on disk (before writing). */
  readonly changed: boolean;
}

/**
 * What was inferred for one procedure.
 *
 * @category models
 * @since 0.1.0
 */
export interface ProcedureReport {
  /** `file:line` of the terminal (`.query` / `.mutation` / `.subscription`). */
  readonly where: string;
  /** The dot-joined path of the procedure in its router. */
  readonly path: string;
  /** The output schema expression, when inferred. */
  readonly output?: string | undefined;
  /** The error schema expression, when inferred. */
  readonly error?: string | undefined;
  /** Failures of the handler that are not schemas: they reach the client as `RpcDefect`. */
  readonly defects?: ReadonlyArray<string> | undefined;
}

/**
 * The result of a generator run.
 *
 * @category models
 * @since 0.1.0
 */
export interface GenerateResult {
  /** The generated modules (empty for a router module with errors). */
  readonly files: ReadonlyArray<GeneratedFile>;
  /** What was inferred, per procedure. */
  readonly procedures: ReadonlyArray<ProcedureReport>;
  /** Problems, each starting with `file:line:`. Modules with errors are not written. */
  readonly errors: ReadonlyArray<string>;
  /**
   * The project's own source files the run read (no `node_modules`, no generated modules): what a
   * bundler plugin watches so that editing a model module regenerates too.
   */
  readonly inputs: ReadonlyArray<string>;
}

/**
 * A generator that keeps the TypeScript checker running between runs (watch mode, bundler
 * plugins).
 *
 * @category models
 * @since 0.1.0
 */
export interface Generator {
  /** Re-reads the project and regenerates every router module. */
  readonly run: () => GenerateResult;
  /** Stops the checker process. */
  readonly close: () => void;
}

const S = '__Schema';
const TERMINALS = new Set(['query', 'mutation', 'subscription']);
const LEGACY = new Set(['query', 'mutation', 'subscription']);
/** Steps accepted after a procedure: middleware (copied to the client) and annotations (not). */
const TRAILING = new Set(['middleware', 'annotate']);

class Unmappable extends Error {}

// --- The router model -------------------------------------------------------------------------

interface RecordNode {
  readonly kind: 'record';
  readonly entries: Array<readonly [string, EntryNode]>;
}
interface RouterNode {
  readonly kind: 'router';
  readonly record: RecordNode;
  readonly middlewares: ReadonlyArray<Expression>;
}
interface ProcNode {
  readonly kind: 'proc';
  readonly terminal: string;
  readonly call: CallExpression;
  readonly input: Expression | undefined;
  readonly output: Expression | undefined;
  readonly error: Expression | undefined;
  readonly inferred: boolean;
  readonly middlewares: ReadonlyArray<Expression>;
}
interface LegacyNode {
  readonly kind: 'legacy';
  readonly call: CallExpression;
  /** The core constructor it calls (`query`, `mutation`, `subscription`), however it was imported. */
  readonly constructorName: string;
  readonly middlewares: ReadonlyArray<Expression>;
}
type EntryNode = RecordNode | RouterNode | ProcNode | LegacyNode;

interface FoundRouter {
  readonly name: string;
  readonly root: RouterNode;
}

/** An expression of the form `a.b(...)`, as a method name and its receiver. */
const asMethodCall = (
  node: Node,
):
  | { readonly name: string; readonly receiver: Expression; readonly call: CallExpression }
  | undefined => {
  if (!isCallExpression(node) || !isPropertyAccessExpression(node.expression)) return undefined;
  const name = node.expression.name;
  if (!isIdentifier(name)) return undefined;
  return { name: name.text, receiver: node.expression.expression, call: node };
};

const unwrap = (node: Expression): Expression =>
  isParenthesizedExpression(node) ? unwrap(node.expression) : node;

const isNamed = (node: Node, name: string): boolean => isIdentifier(node) && node.text === name;

/** The packages whose exports the generator reads (`Procedure`, `Router`, `query`, `Effect`). */
const packageNames = new Map<string, string | undefined>();

/** The `name` of the nearest `package.json` above `dir` (cached per directory). */
const packageNameOf = (dir: string): string | undefined => {
  if (packageNames.has(dir)) return packageNames.get(dir);
  const manifest = path.join(dir, 'package.json');
  let name: string | undefined;
  if (existsSync(manifest)) {
    // An unreadable or invalid manifest names no package: the symbol is then not a known export.
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
      const value: unknown =
        typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'name') : undefined;
      name = typeof value === 'string' ? value : undefined;
    } catch {
      name = undefined;
    }
  } else {
    const parent = path.dirname(dir);
    name = parent === dir ? undefined : packageNameOf(parent);
  }
  packageNames.set(dir, name);
  return name;
};

/** The package each export the generator reads is declared in. */
const packageOfExport = (name: string): string =>
  name === 'Effect' ? 'effect' : '@rpc-effect/core';

/**
 * What `node` (an identifier or `ns.Name`) refers to: the name it is declared under, after
 * import aliases and re-exports (`Proc` in `import { Procedure as Proc }` and `Core.Procedure`
 * are `Procedure`; a re-exported namespace such as `Effect` from 'effect', renamed by a barrel or
 * not, is named by its module's file), and the package that declares it. A property or method
 * (`helpers.query`) is no export. A plain identifier the checker cannot resolve counts as
 * written (`resolved: false`); a resolved one whose package has no `name` matches nothing.
 */
const exportOf = (
  ctx: Ctx,
  node: Node,
):
  | { readonly name: string; readonly pkg: string | undefined; readonly resolved: boolean }
  | undefined => {
  const at = isPropertyAccessExpression(node) ? node.name : node;
  if (!isIdentifier(at)) return undefined;
  const symbol = ctx.checker.getSymbolAtLocation(at);
  if (symbol === undefined)
    return at === node ? { name: at.text, pkg: undefined, resolved: false } : undefined;
  const resolved = symbol.flags & SymbolFlags.Alias ? ctx.checker.getAliasedSymbol(symbol) : symbol;
  if (resolved.flags & (SymbolFlags.Property | SymbolFlags.Method)) return undefined;
  const target = resolved.declarations[0]?.resolve(ctx.project);
  if (target === undefined) return undefined;
  const pkg = packageNameOf(path.dirname(target.getSourceFile().fileName));
  const name =
    resolved.flags & SymbolFlags.ValueModule && isSourceFile(target)
      ? path.basename(target.fileName).replace(/\.d\.[cm]?ts$|\.[cm]?[jt]s$/, '')
      : resolved.name;
  return { name, pkg, resolved: true };
};

/**
 * Whether `node` refers to the export `name` (`Procedure`, `Router`, `query`, `Effect`) of its
 * package (`@rpc-effect/core`, or `effect` for `Effect`), under any local name. A local export of
 * the same name (`query` from './factories.js', `identity as query` from 'effect') does not.
 */
const refersTo = (ctx: Ctx, node: Node, name: string): boolean => {
  const found = exportOf(ctx, node);
  return (
    found !== undefined &&
    found.name === name &&
    // A resolved symbol must come from its package; only an unresolved name counts as written.
    (found.resolved ? found.pkg === packageOfExport(name) : true)
  );
};

/** `Router.make({...})` (the call, unwrapped). */
const asRouterMake = (ctx: Ctx, node: Expression): ObjectLiteralExpression | undefined => {
  const call = asMethodCall(node);
  if (call === undefined || call.name !== 'make' || !refersTo(ctx, call.receiver, 'Router'))
    return undefined;
  const [arg] = call.call.arguments;
  const value = arg === undefined ? undefined : unwrap(arg);
  return value !== undefined && isObjectLiteralExpression(value) ? value : undefined;
};

/**
 * The record expression of a `make` of `Effect.succeed({...})`, `Effect.sync(() => ({...}))` or
 * `Effect.gen(function* () { ...; return {...} })` (the generator's last top-level `return`).
 */
const makeRecord = (ctx: Ctx, make: Expression): Expression | undefined => {
  const call = asMethodCall(unwrap(make));
  if (call === undefined || !refersTo(ctx, call.receiver, 'Effect')) return undefined;
  const [arg] = call.call.arguments;
  if (arg === undefined) return undefined;
  if (call.name === 'succeed') return unwrap(arg);
  if (call.name === 'sync' && isArrowFunction(arg))
    return arg.body.kind === SyntaxKind.Block ? undefined : unwrap(arg.body);
  if (call.name === 'gen' && isFunctionExpression(arg) && arg.asteriskToken !== undefined) {
    const returned = arg.body.statements.findLast(isReturnStatement)?.expression;
    return returned === undefined ? undefined : unwrap(returned);
  }
  return undefined;
};

/** Whether a node is inside the `make` of a service class (a value declared in `make`). */
const isInMake = (node: Node): boolean => {
  let inMake = false;
  for (let n = node.parent; !isSourceFile(n); n = n.parent) {
    if (isPropertyAssignment(n) && isNamed(n.name, 'make')) inMake = true;
    else if (inMake && isHeritageClause(n)) return true;
  }
  return false;
};

/** The `make` of `class X extends Context.Service<X>()('X', { make }) {}`. */
const serviceMake = (decl: ClassDeclaration): Expression | undefined => {
  for (const clause of decl.heritageClauses ?? []) {
    for (const type of clause.types) {
      const call = unwrap(type.expression);
      if (!isCallExpression(call)) continue;
      for (const arg of call.arguments) {
        const options = unwrap(arg);
        if (!isObjectLiteralExpression(options)) continue;
        for (const prop of options.properties) {
          if (isPropertyAssignment(prop) && isNamed(prop.name, 'make')) return prop.initializer;
        }
      }
    }
  }
  return undefined;
};

const keyOf = (name: Node): string | undefined =>
  isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;

// --- Generation -------------------------------------------------------------------------------

interface Ctx {
  readonly checker: Checker;
  readonly program: Program;
  readonly project: Project;
  readonly cwd: string;
}

const lineOf = (node: Node): number => {
  const sf = node.getSourceFile();
  return sf.text.slice(0, node.getStart(sf)).split('\n').length;
};

const where = (ctx: Ctx, node: Node): string =>
  `${path.relative(ctx.cwd, node.getSourceFile().fileName)}:${lineOf(node)}`;

/** Whether a class symbol's constructor is an Effect schema (it has a static `ast`). */
const isSchemaClass = (ctx: Ctx, symbol: TsSymbol): boolean => {
  if ((symbol.flags & SymbolFlags.Class) === 0) return false;
  const staticSide = ctx.checker.getTypeOfSymbol(symbol);
  return staticSide !== undefined && ctx.checker.getPropertyOfType(staticSide, 'ast') !== undefined;
};

/** `Effect<A, E, R>` / `Stream<A, E, R>` are type references: their arguments can be read. */
const isReference = (type: Type): type is TypeReference =>
  type.isObjectType() && (type.objectFlags & ObjectFlags.Reference) !== 0;

/** The members of a union, or the type itself. */
const membersOf = (type: Type): ReadonlyArray<Type> =>
  type.isUnionType() ? type.getTypes() : [type];

const isBool = (ctx: Ctx, type: Type): boolean =>
  /^(true|false)$/.test(ctx.checker.typeToString(type));

/** The extension style of a module's relative imports (`.ts`, `.js` or none). */
const extensionStyle = (sf: SourceFile): string => {
  for (const statement of sf.statements) {
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) continue;
    const spec = statement.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    if (spec.endsWith('.ts') || spec.endsWith('.tsx')) return '.ts';
    if (spec.endsWith('.js') || spec.endsWith('.mjs')) return '.js';
    return '';
  }
  return '.js';
};

const relativeSpec = (fromDir: string, file: string, ext: string): string => {
  const noExt = file.replace(/\.(d\.)?[cm]?[jt]sx?$/, '');
  let spec = path.relative(fromDir, noExt).replaceAll(path.sep, '/');
  if (!spec.startsWith('.')) spec = `./${spec}`;
  return `${spec}${ext}`;
};

/** Where a symbol is imported from in `sf` (an existing import of the same declaration). */
const findImportOf = (
  ctx: Ctx,
  sf: SourceFile,
  target: TsSymbol,
): { readonly spec: string; readonly imported: string } | undefined => {
  for (const statement of sf.statements) {
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || isNamespaceImport(bindings)) continue;
    for (const element of bindings.elements) {
      const local = ctx.checker.getSymbolAtLocation(element.name);
      if (local === undefined) continue;
      const aliased =
        (local.flags & SymbolFlags.Alias) !== 0 ? ctx.checker.getAliasedSymbol(local) : local;
      if (aliased.id === target.id) {
        const imported =
          element.propertyName !== undefined &&
          (isIdentifier(element.propertyName) || isStringLiteral(element.propertyName))
            ? element.propertyName.text
            : element.name.text;
        return { spec: statement.moduleSpecifier.text, imported };
      }
    }
  }
  return undefined;
};

/**
 * Everything one generated module references, and the local names it uses: its imports, the
 * symbols it imports (values and type-only), and the declarations of the router module it copies
 * (the client module). Imported symbols and hoisted recursive schemas share one name counter.
 */
class References {
  private readonly named = new Map<string, Map<string, string>>(); // spec -> local -> imported
  private readonly typeNamed = new Map<string, Map<string, string>>();
  private readonly namespaces = new Map<string, string>(); // spec -> local
  private readonly defaults = new Map<string, string>();
  /** Imported symbols (symbol id -> local name), as values and type-only. */
  private readonly aliases = new Map<number, string>();
  private readonly typeAliases = new Map<number, string>();
  /** Bindings of copied expressions (declaration or import -> local name); names are unique. */
  private readonly bindings = new Map<string, string>();
  /** Copied declarations (local name -> source position and text; `''` while being copied). */
  private readonly copied = new Map<string, { readonly pos: number; readonly text: string }>();
  private counter = 0;
  /** Every local name in use: copied bindings, names from `name` and `reserve`d names. */
  private readonly taken = new Set<string>();
  private readonly ctx: Ctx;
  private readonly routerFile: SourceFile;
  private readonly side: 'server' | 'client';
  private readonly outDir: string;
  private readonly ext: string;

  constructor(ctx: Ctx, routerFile: SourceFile, side: 'server' | 'client') {
    this.ctx = ctx;
    this.routerFile = routerFile;
    this.side = side;
    this.outDir = path.dirname(routerFile.fileName);
    this.ext = extensionStyle(routerFile);
  }

  /** Keep `names` (the module's router exports) out of `name` and copied bindings. */
  reserve(names: ReadonlyArray<string>): void {
    for (const name of names) this.taken.add(name);
  }

  /** A fresh name (`__i0`, `__r1`, ...), never one a copied binding or `reserve` already has. */
  name(prefix: string): string {
    let name: string;
    do name = `${prefix}${this.counter++}`;
    while (this.taken.has(name));
    this.taken.add(name);
    return name;
  }

  /** A reference to a declared symbol (a schema class, or a named type) from the generated module. */
  symbol(symbol: TsSymbol, typeOnly: boolean): string {
    const aliases = typeOnly ? this.typeAliases : this.aliases;
    const cached = aliases.get(symbol.id);
    if (cached !== undefined) return cached;
    const local = this.name('__i');
    const { spec, imported } = this.importOf(symbol);
    this.add(spec, imported, local, typeOnly);
    aliases.set(symbol.id, local);
    return local;
  }

  /** `name` of `@rpc-effect/core` (a procedure constructor), as `__name`. */
  core(name: string): string {
    const local = `__${name}`;
    this.add('@rpc-effect/core', name, local);
    return local;
  }

  /** The router module's export `name`: the server module imports the router module only here. */
  source(name: string): string {
    const local = `__source_${name}`;
    this.add(relativeSpec(this.outDir, this.routerFile.fileName, this.ext), name, local);
    return local;
  }

  /** The type of the server module's export `name` (the client module's contract check). */
  serverType(name: string): string {
    const local = `__Server_${name}`;
    const base = path.basename(this.routerFile.fileName).replace(/\.[cm]?tsx?$/, '');
    this.add(`./${base}.gen${this.ext}`, name, local, true);
    return local;
  }

  /** Copies an expression of the router module into the client module, with what it references. */
  copy(expr: Node): string {
    const { checker, program, project } = this.ctx;
    const sf = expr.getSourceFile();
    const start = expr.getStart(sf);
    const end = expr.end;
    const renames: Array<readonly [number, number, string]> = [];
    /** The local name of a binding (`key`): its own, unless a different binding already has it. */
    const bind = (
      key: string,
      identifier: Node & { readonly text: string },
      shorthand = false,
    ): string => {
      let name = this.bindings.get(key);
      if (name === undefined) {
        name = identifier.text;
        for (let n = 2; this.taken.has(name); n++) name = `${identifier.text}_${n}`;
        this.bindings.set(key, name);
        this.taken.add(name);
      }
      if (name !== identifier.text) {
        renames.push([
          identifier.getStart(sf),
          identifier.end,
          // `{ __proto__: x }` would set the prototype, not an own `__proto__` property.
          shorthand
            ? `${identifier.text === '__proto__' ? "['__proto__']" : identifier.text}: ${name}`
            : name,
        ]);
      }
      return name;
    };
    const visit = (node: Node): void => {
      if (isPropertyAccessExpression(node)) {
        visit(node.expression);
        return;
      }
      if (isPropertyAssignment(node)) {
        // A computed key (`[key]: ...`) references bindings too; a plain key does not.
        if (isComputedPropertyName(node.name)) visit(node.name.expression);
        visit(node.initializer);
        return;
      }
      if (isShorthandPropertyAssignment(node)) {
        if (isIdentifier(node.name)) {
          resolveIdentifier(node.name, checker.getShorthandAssignmentValueSymbol(node), true);
        }
        if (node.objectAssignmentInitializer !== undefined) {
          visit(node.objectAssignmentInitializer);
        }
        return;
      }
      if (isIdentifier(node)) {
        resolveIdentifier(node);
        return;
      }
      node.forEachChild((child) => {
        visit(child);
      });
    };
    const resolveIdentifier = (
      identifier: Node & { readonly text: string },
      resolvedSymbol?: TsSymbol,
      shorthand = false,
    ): void => {
      const symbol = resolvedSymbol ?? checker.getSymbolAtLocation(identifier);
      if (symbol === undefined) return;
      const decl = symbol.declarations[0]?.resolve(project);
      if (decl === undefined) return;
      const declSf = decl.getSourceFile();
      if (
        program.isSourceFileDefaultLibrary(declSf) ||
        program.isSourceFileFromExternalLibrary(declSf)
      ) {
        if (!(symbol.flags & SymbolFlags.Alias)) return;
      }
      // Declared inside the copied expression (a parameter, a local): nothing to bring along.
      if (declSf.fileName === sf.fileName && decl.pos >= start && decl.end <= end) return;
      if (isInMake(decl))
        throw new Unmappable(
          `${identifier.text} is declared in make: schemas must not depend on values declared in make (declare the schema at module level)`,
        );
      if (isImportSpecifier(decl) || isImportClause(decl) || isNamespaceImport(decl)) {
        let importDecl: Node = decl;
        while (!isImportDeclaration(importDecl)) importDecl = importDecl.parent;
        if (!isStringLiteral(importDecl.moduleSpecifier)) return;
        const written = importDecl.moduleSpecifier.text;
        const fromDir = path.dirname(declSf.fileName);
        const spec = this.respec(written, fromDir);
        if (
          written.startsWith('.') &&
          path.resolve(fromDir, written).replace(/\.[cm]?[jt]sx?$/, '.ts') ===
            this.routerFile.fileName
        )
          throw new Unmappable(
            `${identifier.text} comes from the router module: move it to a module the client can import`,
          );
        // One local per module namespace / default (whatever each module calls it): the import
        // table holds one per module, so every use must share it.
        if (isNamespaceImport(decl))
          this.namespaces.set(spec, bind(`${spec} *`, identifier, shorthand));
        else if (isImportClause(decl))
          this.defaults.set(spec, bind(`${spec} default`, identifier, shorthand));
        else {
          const imported =
            decl.propertyName !== undefined &&
            (isIdentifier(decl.propertyName) || isStringLiteral(decl.propertyName))
              ? decl.propertyName.text
              : decl.name.text;
          this.add(
            spec,
            imported,
            bind(`${spec} {${imported}} ${identifier.text}`, identifier, shorthand),
          );
        }
        return;
      }
      if (
        isVariableDeclaration(decl) &&
        isVariableStatement(decl.parent.parent) &&
        decl.initializer !== undefined
      ) {
        const name = bind(`${declSf.fileName}:${decl.pos}`, identifier, shorthand);
        if (this.copied.has(name)) return;
        this.copied.set(name, { pos: decl.pos, text: '' }); // reserve (cycles)
        const text = this.copy(decl.initializer);
        this.copied.set(name, { pos: decl.pos, text: `const ${name} = ${text};` });
        return;
      }
      if (isClassDeclaration(decl))
        throw new Unmappable(
          `${identifier.text} is a class declared next to the router: move it to a module the client can import`,
        );
      throw new Unmappable(`cannot copy ${identifier.text} into the client module`);
    };
    visit(expr);
    let text = '';
    let at = start;
    for (const [from, to, name] of renames) {
      text += sf.text.slice(at, from) + name;
      at = to;
    }
    return text + sf.text.slice(at, end);
  }

  /**
   * The module's imports (by module specifier), then the copied declarations and `hoisted` (the
   * recursive schemas), then a blank line when there are any.
   */
  render(hoisted: ReadonlyArray<string>): Array<string> {
    this.add('@rpc-effect/core', 'Router', '__Router');
    this.add('effect', 'Schema', S);
    const lines: Array<string> = [];
    const specs = new Set([
      ...this.named.keys(),
      ...this.typeNamed.keys(),
      ...this.namespaces.keys(),
      ...this.defaults.keys(),
    ]);
    for (const spec of [...specs].toSorted()) {
      const ns = this.namespaces.get(spec);
      if (ns !== undefined) lines.push(`import * as ${ns} from '${spec}';`);
      const def = this.defaults.get(spec);
      const named = [...(this.named.get(spec) ?? new Map<string, string>())]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([local, imported]) => (local === imported ? local : `${imported} as ${local}`));
      if (def !== undefined || named.length > 0) {
        const parts = [def, named.length > 0 ? `{ ${named.join(', ')} }` : undefined].filter(
          (p) => p !== undefined,
        );
        lines.push(`import ${parts.join(', ')} from '${spec}';`);
      }
      const typeNamed = [...(this.typeNamed.get(spec) ?? new Map<string, string>())]
        .filter(([local]) => !(this.named.get(spec)?.has(local) ?? false))
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([local, imported]) => (local === imported ? local : `${imported} as ${local}`));
      if (typeNamed.length > 0)
        lines.push(`import type { ${typeNamed.join(', ')} } from '${spec}';`);
    }
    return [
      lines.join('\n'),
      '',
      // The router module's order, which its checker accepted: each declaration follows what it
      // reads when it is created (a cycle reads lazily, through `Schema.suspend`).
      ...[...this.copied.values()]
        .filter((v) => v.text !== '')
        .toSorted((a, b) => a.pos - b.pos)
        .map((v) => v.text),
      ...hoisted,
      ...(this.copied.size + hoisted.length > 0 ? [''] : []),
    ];
  }

  private add(spec: string, imported: string, local: string, typeOnly = false): void {
    const table = typeOnly ? this.typeNamed : this.named;
    const entries = table.get(spec) ?? new Map<string, string>();
    entries.set(local, imported);
    table.set(spec, entries);
  }

  /** A module specifier written in a module of `fromDir`, as the generated module writes it. */
  private respec(spec: string, fromDir: string): string {
    return spec.startsWith('.')
      ? relativeSpec(
          this.outDir,
          path.resolve(fromDir, spec),
          spec.match(/\.[cm]?[jt]sx?$/)?.[0] ?? '',
        )
      : spec;
  }

  /**
   * Where the generated module imports a symbol from: the router module's own import of it, else
   * its package import, else (the same package) its declaring module.
   */
  private importOf(symbol: TsSymbol): { readonly spec: string; readonly imported: string } {
    const { checker, program, cwd } = this.ctx;
    const found = findImportOf(this.ctx, this.routerFile, symbol);
    if (found !== undefined)
      return { spec: this.respec(found.spec, this.outDir), imported: found.imported };
    const decl = symbol.valueDeclaration ?? symbol.declarations[0];
    const declFile = decl === undefined ? undefined : program.getSourceFile(decl.path);
    if (declFile === undefined)
      throw new Unmappable(`cannot locate the declaration of ${symbol.name}`);
    const fromPackage = this.packageImportOf(symbol);
    if (fromPackage !== undefined) return fromPackage;
    if (declFile.fileName.includes(`${path.sep}node_modules${path.sep}`))
      throw new Unmappable(
        `${symbol.name} is not exported by its package (no import path reaches it): import it in the router module`,
      );
    if (this.side === 'client' && declFile.fileName === this.routerFile.fileName)
      throw new Unmappable(
        `${symbol.name} is declared in the router module: move it to a module the client can import`,
      );
    const fileSymbol = checker.getSymbolAtLocation(declFile);
    const exported =
      fileSymbol !== undefined &&
      checker.getExportsOfModule(fileSymbol).some((s) => s.name === symbol.name);
    if (!exported)
      throw new Unmappable(
        `${symbol.name} is not exported from ${path.relative(cwd, declFile.fileName)}`,
      );
    return { spec: relativeSpec(this.outDir, declFile.fileName, this.ext), imported: symbol.name };
  }

  /**
   * The package import of a symbol declared in another package (a workspace package or a
   * `node_modules` dependency), as the checker would write it in the router module: it follows
   * symlinks back to the package name, `exports` subpaths, barrels and tsconfig `paths`, exactly
   * like declaration emit. `undefined` when the checker names it relatively (same package) or not
   * at all.
   */
  private packageImportOf(
    symbol: TsSymbol,
  ): { readonly spec: string; readonly imported: string } | undefined {
    const { checker } = this.ctx;
    const type = checker.getDeclaredTypeOfSymbol(symbol);
    const text = checker.typeToString(type, this.routerFile, NodeBuilderFlags.NoTruncation);
    const match = /^import\("([^"]+)"\)\.([A-Za-z_$][\w$]*)(?:<.*)?$/s.exec(text);
    const spec = match?.[1];
    const imported = match?.[2];
    if (spec === undefined || imported === undefined) return undefined;
    if (spec.startsWith('.') || path.isAbsolute(spec)) return undefined;
    return { spec, imported };
  }
}

interface VisitingState {
  readonly status: 'visiting';
  readonly type: Type;
  name: string | undefined;
  typeLocal: string | undefined;
  /** A mutable `Map` / `Set` inside it: no schema decodes to one, so it cannot be hoisted. */
  mutableCollection: string | undefined;
}

type VisitState = VisitingState | { readonly status: 'hoisted'; readonly name: string };

interface ModuleGen {
  readonly ctx: Ctx;
  readonly routerFile: SourceFile;
  readonly refs: References;
  readonly hoisted: Array<string>;
  /** Unified type-ID visit map for named types (`visiting` for active ancestors, `hoisted` once declared). */
  readonly visits: Map<number, VisitState>;
  /** Active anonymous compound types mapped to the `namedDepth` when entered (detects unnamed cycles). */
  readonly anonymousVisits: Map<number, number>;
  namedDepth: number;
}

const newModule = (ctx: Ctx, routerFile: SourceFile, side: 'server' | 'client'): ModuleGen => ({
  ctx,
  routerFile,
  refs: new References(ctx, routerFile, side),
  hoisted: [],
  visits: new Map(),
  anonymousVisits: new Map(),
  namedDepth: 0,
});

/** Flattens anonymous unions while keeping named union aliases (e.g. `type Json = ...`) intact. */
const expandAnonymousUnion = (type: Type): ReadonlyArray<Type> =>
  type.isUnionType() && type.getAliasSymbol() === undefined
    ? type.getTypes().flatMap(expandAnonymousUnion)
    : [type];

/** Members of a union -> schema (`boolean` collapsed, `null` / `undefined` as `NullOr` / `UndefinedOr`). */
const unionSchema = (gen: ModuleGen, members: ReadonlyArray<Type>): string => {
  const { checker } = gen.ctx;
  const flat = members.flatMap(expandAnonymousUnion);
  const unique = [...new Map(flat.map((m) => [m.id, m])).values()].filter(
    (m) => (m.flags & TypeFlags.Never) === 0,
  );
  if (unique.length === 0) return `${S}.Never`;
  const hasBoolean =
    unique.some((m) => checker.typeToString(m) === 'true') &&
    unique.some((m) => checker.typeToString(m) === 'false');
  const parts = unique
    .filter((m) => !(hasBoolean && isBool(gen.ctx, m)))
    .map((m) => toSchema(gen, m));
  if (hasBoolean) parts.push(`${S}.Boolean`);
  const distinct = [...new Set(parts)];
  const hasNull = distinct.includes(`${S}.Null`);
  const hasUndefined = distinct.includes(`${S}.Undefined`);
  const nonNullish = distinct.filter((p) => p !== `${S}.Null` && p !== `${S}.Undefined`);
  if (nonNullish.length === 0)
    return hasNull && hasUndefined
      ? `${S}.Union([${S}.Null, ${S}.Undefined])`
      : hasNull
        ? `${S}.Null`
        : `${S}.Undefined`;
  let inner =
    nonNullish.length === 1
      ? (nonNullish[0] ?? `${S}.Never`)
      : `${S}.Union([${nonNullish.join(', ')}])`;
  if (hasNull) inner = `${S}.NullOr(${inner})`;
  if (hasUndefined) inner = `${S}.UndefinedOr(${inner})`;
  return inner;
};

const GLOBAL_COLLECTIONS: Record<string, (args: ReadonlyArray<string>) => string> = {
  Date: () => `${S}.Date`,
  Map: ([k, v]) => `${S}.ReadonlyMap(${k}, ${v})`,
  ReadonlyMap: ([k, v]) => `${S}.ReadonlyMap(${k}, ${v})`,
  Set: ([v]) => `${S}.ReadonlySet(${v})`,
  ReadonlySet: ([v]) => `${S}.ReadonlySet(${v})`,
};

/** Type -> schema expression, or throws `Unmappable`. */
const toSchema = (gen: ModuleGen, type: Type): string => {
  const { checker } = gen.ctx;
  const f = type.flags;
  if (f & TypeFlags.Never) return `${S}.Never`;
  if (f & TypeFlags.Void) return `${S}.Void`;
  if (f & TypeFlags.Undefined) return `${S}.Undefined`;
  if (f & TypeFlags.Null) return `${S}.Null`;
  if (f & TypeFlags.String) return `${S}.String`;
  if (f & TypeFlags.Number) return `${S}.Number`;
  if (f & TypeFlags.Boolean) return `${S}.Boolean`;
  if (f & TypeFlags.BigInt) return `${S}.BigInt`;
  // An enum member is also a string / number literal type; its text (`Status.Active`) would
  // reference an enum the generated module does not import.
  if (f & TypeFlags.EnumLiteral || f & TypeFlags.Enum)
    throw new Unmappable(
      `the enum ${type.getSymbol()?.getParent()?.name ?? checker.typeToString(type)} has no schema mapping: add .output(Schema.Enum(...))`,
    );
  if (type.isStringLiteralType() || type.isNumberLiteralType())
    return `${S}.Literal(${JSON.stringify(type.value)})`;
  if (f & TypeFlags.BooleanLiteral) return `${S}.Literal(${checker.typeToString(type)})`;
  if (f & TypeFlags.TypeParameter)
    throw new Unmappable(
      `the type parameter ${checker.typeToString(type)} has no schema (make the handler concrete)`,
    );
  if (f & (TypeFlags.Any | TypeFlags.Unknown))
    throw new Unmappable(`${checker.typeToString(type)} has no schema`);
  if (type.isUnionType())
    return withRecursionGuard(gen, type, () => unionSchema(gen, type.getTypes()));
  if (f & TypeFlags.Object) {
    const symbol = type.getSymbol();
    if (symbol !== undefined && isSchemaClass(gen.ctx, symbol))
      return gen.refs.symbol(symbol, false);
    const collection = symbol === undefined ? undefined : GLOBAL_COLLECTIONS[symbol.name];
    const isGlobal =
      symbol !== undefined &&
      (symbol.valueDeclaration ?? symbol.declarations[0]) !== undefined &&
      gen.ctx.program.isSourceFileDefaultLibrary(
        gen.ctx.program.getSourceFile(
          (symbol.valueDeclaration ?? symbol.declarations[0])?.path ?? '',
        ) ?? gen.routerFile,
      );
    if (collection !== undefined && isGlobal) {
      if (symbol.name === 'Date') return collection([]);
      if (symbol.name === 'Map' || symbol.name === 'Set') {
        // Decoded as `ReadonlyMap` / `ReadonlySet`: fine inline, but no schema satisfies the
        // annotation of an enclosing recursive type hoisted as `Codec<T>` (checked on hoisting).
        for (const visit of gen.visits.values())
          if (visit.status === 'visiting') visit.mutableCollection ??= symbol.name;
      }
      return withRecursionGuard(gen, type, () =>
        collection(
          (isReference(type) ? checker.getTypeArguments(type) : []).map((t) => toSchema(gen, t)),
        ),
      );
    }
    if (isReference(type) && checker.isTupleType(type)) {
      return withRecursionGuard(gen, type, () => {
        // The type arguments are the element types; the flags say which are optional or the rest.
        const target = type.getTarget();
        const flags = target.isTupleType() ? target.elementFlags : [];
        const elements = checker.getTypeArguments(type).map((t, i) =>
          // `[A, B?]`: like an optional property, `?` already allows `undefined`.
          (flags[i] ?? 0) & ElementFlags.Optional
            ? `${S}.optional(${unionSchema(
                gen,
                membersOf(t).filter((m) => (m.flags & TypeFlags.Undefined) === 0),
              )})`
            : toSchema(gen, t),
        );
        // `[A, ...B[], C]`: the elements after the rest are required (the checker normalizes so).
        const rest = flags.findIndex((flag) => (flag & ElementFlags.Rest) !== 0);
        const tuple =
          rest === -1
            ? `${S}.Tuple([${elements.join(', ')}])`
            : `${S}.TupleWithRest(${S}.Tuple([${elements.slice(0, rest).join(', ')}]), [${elements
                .slice(rest)
                .join(', ')}])`;
        // `[A, B]` is mutable, `readonly [A, B]` is not: keep the difference, as for arrays.
        return target.isTupleType() && !target.readonly ? `${S}.mutable(${tuple})` : tuple;
      });
    }
    if (isReference(type) && checker.isArrayType(type)) {
      return withRecursionGuard(gen, type, () => {
        const element = checker.getTypeArguments(type)[0];
        if (element === undefined) throw new Unmappable(`array ${checker.typeToString(type)}`);
        const array = `${S}.Array(${toSchema(gen, element)})`;
        // `T[]` is mutable, `ReadonlyArray<T>` is not: keep the difference in the decoded type.
        return symbol?.name === 'Array' ? `${S}.mutable(${array})` : array;
      });
    }
    if (checker.getSignaturesOfType(type, SignatureKind.Call).length > 0)
      throw new Unmappable(`a function (${checker.typeToString(type)}) cannot be sent`);
    if (symbol !== undefined && symbol.flags & SymbolFlags.Class)
      throw new Unmappable(
        `class ${symbol.name} is not a Schema class: its instances would arrive as plain objects`,
      );
    return objectSchema(gen, type);
  }
  throw new Unmappable(`type ${checker.typeToString(type)} has no schema mapping`);
};

/**
 * A nonrecursive union alias (`type Label = 'a' | 'b'`, or an instantiation like `Maybe<string>`)
 * as its members, so the generated module needs no import of it (it may be declared in the
 * router module). `undefined` for a recursive union (`JsonValue`) or one whose members cannot be
 * written: those keep their name.
 */
const unionAliasMembers = (gen: ModuleGen, type: Type, seen: Set<number>): string | undefined => {
  const visit = gen.visits.get(type.id);
  if (!type.isUnionType() || seen.has(type.id) || visit?.name !== undefined) return undefined;
  seen.add(type.id);
  try {
    return type
      .getTypes()
      .map((t) => typeText(gen, t, seen))
      .join(' | ');
  } catch (error) {
    if (error instanceof Unmappable) return undefined;
    throw error;
  } finally {
    seen.delete(type.id);
  }
};

/**
 * A type as a type expression of the generated module (the annotation of a hoisted recursive
 * schema): named types are imported with their type arguments (`Tree<Label>`), global ones are
 * used by name.
 */
const typeText = (gen: ModuleGen, type: Type, seen = new Set<number>()): string => {
  const { checker, program } = gen.ctx;
  if (type.flags & TypeFlags.TypeParameter)
    throw new Unmappable(
      `the type parameter ${checker.typeToString(type)} has no schema (make the handler concrete)`,
    );
  const alias = type.getAliasSymbol();
  if (alias !== undefined) {
    const decl = alias.valueDeclaration ?? alias.declarations[0];
    const declFile = decl === undefined ? undefined : program.getSourceFile(decl.path);
    const isLib = declFile !== undefined && program.isSourceFileDefaultLibrary(declFile);
    const args = type.getAliasTypeArguments();
    if (!isLib) {
      const members = unionAliasMembers(gen, type, seen);
      if (members !== undefined) return members;
    }
    const name = isLib ? alias.name : gen.refs.symbol(alias, true);
    if (args.length === 0) return name;
    if (seen.has(type.id))
      throw new Unmappable(
        `the recursive type ${checker.typeToString(type)} needs a name: declare it as an exported interface or type`,
      );
    seen.add(type.id);
    try {
      return `${name}<${args.map((t) => typeText(gen, t, seen)).join(', ')}>`;
    } finally {
      seen.delete(type.id);
    }
  }
  if (type.isUnionType()) {
    if (seen.has(type.id))
      throw new Unmappable(
        `the recursive type ${checker.typeToString(type)} needs a name: declare it as an exported interface or type`,
      );
    seen.add(type.id);
    try {
      return type
        .getTypes()
        .map((t) => typeText(gen, t, seen))
        .join(' | ');
    } finally {
      seen.delete(type.id);
    }
  }
  if ((type.flags & TypeFlags.Object) === 0) return checker.typeToString(type);
  const named = type.getSymbol();
  if (named === undefined || named.name === '__type' || named.name === '__object')
    throw new Unmappable(
      `the type argument ${checker.typeToString(type)} of a recursive type needs a name: declare it as an exported interface or type`,
    );
  const decl = named.valueDeclaration ?? named.declarations[0];
  const declFile = decl === undefined ? undefined : program.getSourceFile(decl.path);
  const name =
    declFile !== undefined && program.isSourceFileDefaultLibrary(declFile)
      ? named.name
      : gen.refs.symbol(named, true);
  const args = isReference(type) ? checker.getTypeArguments(type) : [];
  if (args.length === 0) return name;
  if (seen.has(type.id))
    throw new Unmappable(
      `the recursive type ${checker.typeToString(type)} needs a name: declare it as an exported interface or type`,
    );
  seen.add(type.id);
  try {
    return `${name}<${args.map((t) => typeText(gen, t, seen)).join(', ')}>`;
  } finally {
    seen.delete(type.id);
  }
};

const isNamedRecursiveType = (gen: ModuleGen, type: Type): boolean => {
  const alias = type.getAliasSymbol();
  if (alias !== undefined) return alias.name !== '__type' && alias.name !== '__object';
  const symbol = type.getSymbol();
  if (symbol === undefined || symbol.name === '__type' || symbol.name === '__object') return false;
  const decl = symbol.valueDeclaration ?? symbol.declarations[0];
  const declFile = decl === undefined ? undefined : gen.ctx.program.getSourceFile(decl.path);
  if (declFile !== undefined && gen.ctx.program.isSourceFileDefaultLibrary(declFile)) return false;
  return true;
};

const resolveRecursiveType = (gen: ModuleGen, state: VisitingState): string => {
  if (state.typeLocal !== undefined) return state.typeLocal;
  if (!isNamedRecursiveType(gen, state.type)) {
    throw new Unmappable(
      `the recursive type ${gen.ctx.checker.typeToString(state.type)} needs a name: declare it as an exported interface or type`,
    );
  }
  state.typeLocal = typeText(gen, state.type);
  return state.typeLocal;
};

/**
 * Runs `build` for a compound type while tracking active ancestors in `gen.visits`. Named types
 * break cycles and hoist with resolved type annotations (no placeholders); anonymous wrappers
 * pass through when a named ancestor sits between visits, and throw `Unmappable` if a cycle
 * contains no named type at all.
 */
const withRecursionGuard = (gen: ModuleGen, type: Type, build: () => string): string => {
  if (!isNamedRecursiveType(gen, type)) {
    const prevDepth = gen.anonymousVisits.get(type.id);
    if (prevDepth === gen.namedDepth) {
      throw new Unmappable(
        `the recursive type ${gen.ctx.checker.typeToString(type)} needs a name: declare it as an exported interface or type`,
      );
    }
    gen.anonymousVisits.set(type.id, gen.namedDepth);
    try {
      return build();
    } finally {
      if (prevDepth === undefined) gen.anonymousVisits.delete(type.id);
      else gen.anonymousVisits.set(type.id, prevDepth);
    }
  }
  const existing = gen.visits.get(type.id);
  if (existing !== undefined) {
    if (existing.status === 'hoisted') return existing.name;
    existing.name ??= gen.refs.name('__r');
    const typeLocal = resolveRecursiveType(gen, existing);
    return `${S}.suspend((): ${S}.Codec<${typeLocal}, unknown> => ${existing.name})`;
  }
  const state: VisitingState = {
    status: 'visiting',
    type,
    name: undefined,
    typeLocal: undefined,
    mutableCollection: undefined,
  };
  gen.visits.set(type.id, state);
  gen.namedDepth++;
  try {
    const schema = build();
    if (state.name === undefined) {
      gen.visits.delete(type.id);
      return schema;
    }
    if (state.mutableCollection !== undefined)
      throw new Unmappable(
        `the recursive type ${gen.ctx.checker.typeToString(type)} contains a ${state.mutableCollection}, which decodes as Readonly${state.mutableCollection}: use Readonly${state.mutableCollection} in it`,
      );
    const typeLocal = resolveRecursiveType(gen, state);
    gen.hoisted.push(`const ${state.name}: ${S}.Codec<${typeLocal}, unknown> = ${schema};`);
    gen.visits.set(type.id, { status: 'hoisted', name: state.name });
    return state.name;
  } catch (error) {
    gen.visits.delete(type.id);
    throw error;
  } finally {
    gen.namedDepth--;
  }
};

/** A plain object type: `Struct`, `Record`, or a hoisted recursive declaration. */
const objectSchema = (gen: ModuleGen, type: Type): string => {
  const { checker } = gen.ctx;
  return withRecursionGuard(gen, type, () => {
    const properties = checker.getPropertiesOfType(type);
    const indexes = checker.getIndexInfosOfType(type);
    if (properties.length === 0 && indexes.length === 1) {
      const [index] = indexes;
      if (index === undefined) throw new Unmappable('index signature');
      return `${S}.Record(${toSchema(gen, index.keyType)}, ${toSchema(gen, index.valueType)})`;
    }
    if (indexes.length > 0) {
      throw new Unmappable(`${checker.typeToString(type)} mixes properties and an index signature`);
    }
    const undefinedTypeId = checker.getUndefinedType().id;
    // Outside exact mode `x?: T` accepts a present `undefined` (without `strictNullChecks` the
    // checker shows no `undefined` member at all), so only exact mode keeps `optionalKey`.
    const exact = gen.ctx.program.getCompilerOptions().exactOptionalPropertyTypes === true;
    const fields = properties.map((prop) => {
      const optional = (prop.flags & SymbolFlags.Optional) !== 0;
      const propType = checker.getTypeOfSymbol(prop);
      if (propType === undefined) throw new Unmappable(`property ${prop.name}`);
      const key = /^[A-Za-z_$][\w$]*$/.test(prop.name) ? prop.name : JSON.stringify(prop.name);
      if (!optional) return `${key}: ${toSchema(gen, propType)}`;
      const members = membersOf(propType);
      // Under `exactOptionalPropertyTypes`, an optional property without explicit `| undefined`
      // carries the checker's synthetic missing-property type rather than the real `undefined`
      // type (`checker.getUndefinedType()`). Only allow present `undefined` when real `undefined`
      // is in the property's type.
      const allowsUndefined = !exact || members.some((m) => m.id === undefinedTypeId);
      const nonUndefined = members.filter((m) => (m.flags & TypeFlags.Undefined) === 0);
      // `x?: undefined`: `Undefined` already accepts a present `undefined`.
      if (nonUndefined.length === 0)
        return `${key}: ${S}.${exact ? 'optionalKey' : 'optional'}(${S}.Undefined)`;
      const value = unionSchema(gen, nonUndefined);
      return `${key}: ${S}.${allowsUndefined ? 'optional' : 'optionalKey'}(${value})`;
    });
    return `${S}.Struct({ ${fields.join(', ')} })`;
  });
};

/** Symbol ids of the error classes declared by the middleware of a procedure. */
const middlewareErrorSymbols = (ctx: Ctx, middlewares: ReadonlyArray<Expression>): Set<number> => {
  const ids = new Set<number>();
  for (const expr of middlewares) {
    const middleware = ctx.checker.getTypeAtLocation(expr);
    const errorProp = middleware && ctx.checker.getPropertyOfType(middleware, 'error');
    const errorSchema = errorProp && ctx.checker.getTypeOfSymbol(errorProp);
    const typeProp = errorSchema && ctx.checker.getPropertyOfType(errorSchema, 'Type');
    const errorType = typeProp && ctx.checker.getTypeOfSymbol(typeProp);
    if (errorType === undefined) continue;
    for (const member of membersOf(errorType)) {
      const symbol = member.getSymbol();
      if (symbol !== undefined) ids.add(symbol.id);
    }
  }
  return ids;
};

interface Inferred {
  readonly output?: string | undefined;
  readonly error?: string | undefined;
  readonly defects: ReadonlyArray<string>;
  /**
   * The `_tag`s of `defects` (untagged failures have none; `[]` under a user `.error(...)`).
   * Written as `defects: [...]`, so that `Router.withSchemas` rejects the module once the handler
   * fails with something else.
   */
  readonly defectTags?: ReadonlyArray<string> | undefined;
}

/** Reads a terminal's handler result and maps it to schemas. */
const inferProcedure = (
  gen: ModuleGen,
  proc: ProcNode,
  routerMiddlewares: ReadonlyArray<Expression>,
): Inferred => {
  const { checker } = gen.ctx;
  const handler = proc.call.arguments[0];
  if (handler === undefined) throw new Unmappable('the terminal has no handler');
  const handlerType = checker.getTypeAtLocation(handler);
  const signature = handlerType && checker.getSignaturesOfType(handlerType, SignatureKind.Call)[0];
  const returned = signature && checker.getReturnTypeOfSignature(signature);
  // `Effect<A, E, R>` / `Stream<A, E, R>`, or a union of them (`cond ? fail : succeed`).
  const results = returned === undefined ? [] : membersOf(returned);
  const references = results.filter(isReference);
  if (results.length === 0 || references.length !== results.length)
    throw new Unmappable("cannot read the handler's Effect / Stream type");
  const args = references.map((t) => checker.getTypeArguments(t));
  const successes = args.map((a) => a[0]).filter((t) => t !== undefined);
  const failures = args.map((a) => a[1]).filter((t) => t !== undefined);
  const voidLike = TypeFlags.Void | TypeFlags.Undefined | TypeFlags.Never;
  const valued = successes.filter((t) => (t.flags & voidLike) === 0);
  // Keep the void-like branches next to a valued one: they still succeed with `undefined`.
  const output =
    proc.output === undefined && valued.length > 0 ? unionSchema(gen, successes) : undefined;
  // An explicit `.error(...)` types the failures: no defects, but `defects: []` still opts the entry
  // into the failure check, which catches the source dropping `.error(...)` later.
  if (proc.error !== undefined) return { output, defects: [], defectTags: [] };
  const fromMiddleware = middlewareErrorSymbols(gen.ctx, [
    ...proc.middlewares,
    ...routerMiddlewares,
  ]);
  const members = [...new Map(failures.flatMap(membersOf).map((t) => [t.id, t] as const)).values()];
  const typed: Array<string> = [];
  const defects: Array<string> = [];
  const defectTags = new Set<string>();
  for (const member of members) {
    if (member.flags & TypeFlags.Never) continue;
    const symbol = member.getSymbol();
    if (symbol !== undefined && fromMiddleware.has(symbol.id)) continue;
    if (symbol !== undefined && isSchemaClass(gen.ctx, symbol))
      typed.push(gen.refs.symbol(symbol, false));
    else {
      defects.push(checker.typeToString(member));
      const tag = checker.getPropertyOfType(member, '_tag');
      const tagType = tag === undefined ? undefined : checker.getTypeOfSymbol(tag);
      // `_tag: 'A' | 'B'` lists both (what `Router.withSchemas` reads from the type).
      for (const literal of tagType === undefined ? [] : membersOf(tagType))
        if (literal.isStringLiteralType()) defectTags.add(literal.value);
    }
  }
  const error =
    typed.length === 0
      ? undefined
      : typed.length === 1
        ? typed[0]
        : `${S}.Union([${typed.join(', ')}])`;
  return { output, error, defects, defectTags: [...defectTags].toSorted() };
};

// --- Reading the router structure ---------------------------------------------------------

/** Strips the trailing `.middleware(...)` / `.annotate(...)` steps of a procedure. */
const trailingSteps = (
  node: Expression,
): { readonly top: Expression; readonly middlewares: Array<Expression> } => {
  const middlewares: Array<Expression> = [];
  let top = unwrap(node);
  for (let m = asMethodCall(top); m !== undefined && TRAILING.has(m.name); m = asMethodCall(top)) {
    const [arg] = m.call.arguments;
    if (m.name === 'middleware' && arg !== undefined) middlewares.unshift(arg);
    top = unwrap(m.receiver);
  }
  return { top, middlewares };
};

/** Parses a builder chain ending at `node` (with `.middleware` / `.annotate` after the terminal). */
const asProcedure = (ctx: Ctx, node: Expression): ProcNode | undefined => {
  const { top, middlewares: after } = trailingSteps(node);
  const terminal = asMethodCall(top);
  if (terminal === undefined || !TERMINALS.has(terminal.name)) return undefined;
  const steps: Array<{ readonly name: string; readonly arg: Expression | undefined }> = [];
  let base: Expression = terminal.receiver;
  for (let m = asMethodCall(base); m !== undefined; m = asMethodCall(base)) {
    steps.unshift({ name: m.name, arg: m.call.arguments[0] });
    base = m.receiver;
  }
  if (!refersTo(ctx, base, 'Procedure')) return undefined;
  const last = (name: string): Expression | undefined =>
    steps.findLast((s) => s.name === name)?.arg;
  const hasInferred = steps.some((s) => s.name === 'inferred');
  return {
    kind: 'proc',
    terminal: terminal.name,
    call: terminal.call,
    input: last('input'),
    output: last('output'),
    error: last('error'),
    inferred: !hasInferred && last('output') === undefined,
    middlewares: [
      ...steps
        .filter((s) => s.name === 'middleware')
        .flatMap((s) => (s.arg === undefined ? [] : [s.arg])),
      ...after,
    ],
  };
};

/** The explicit type arguments of a call (`<A, B>`), copied for the client module; `''` for none. */
const typeArgumentsOf = (gen: ModuleGen, call: CallExpression): string =>
  call.typeArguments === undefined || call.typeArguments.length === 0
    ? ''
    : `<${call.typeArguments.map((arg) => gen.refs.copy(arg)).join(', ')}>`;

/** `query({...})` / `mutation(...)` / `subscription(...)` (with trailing steps). */
const asLegacy = (ctx: Ctx, node: Expression): LegacyNode | undefined => {
  const { top, middlewares } = trailingSteps(node);
  if (!isCallExpression(top)) return undefined;
  const constructorName = [...LEGACY].find((name) => refersTo(ctx, top.expression, name));
  return constructorName === undefined
    ? undefined
    : { kind: 'legacy', call: top, constructorName, middlewares };
};

const readRecord = (
  ctx: Ctx,
  literal: ObjectLiteralExpression,
  errors: Array<string>,
): RecordNode => {
  const entries: Array<readonly [string, EntryNode]> = [];
  for (const prop of literal.properties) {
    let key: string | undefined;
    let value: Expression | undefined;
    if (isPropertyAssignment(prop)) {
      key = keyOf(prop.name);
      value = prop.initializer;
    } else if (isShorthandPropertyAssignment(prop) && isIdentifier(prop.name)) {
      key = prop.name.text;
      value = prop.name;
    }
    if (key === undefined || value === undefined) {
      errors.push(`${where(ctx, prop)}: unsupported router entry (use \`key: value\` properties)`);
      continue;
    }
    const entry = readEntry(ctx, value, errors);
    if (entry !== undefined) entries.push([key, entry]);
  }
  return { kind: 'record', entries };
};

/** `Router.make({...}).middleware(a).middleware(b)`. */
const asRouter = (ctx: Ctx, node: Expression, errors: Array<string>): RouterNode | undefined => {
  const middlewares: Array<Expression> = [];
  let top = unwrap(node);
  for (let m = asMethodCall(top); m?.name === 'middleware'; m = asMethodCall(top)) {
    const [arg] = m.call.arguments;
    if (arg !== undefined) middlewares.unshift(arg);
    top = unwrap(m.receiver);
  }
  const literal = asRouterMake(ctx, top);
  return literal === undefined
    ? undefined
    : { kind: 'router', record: readRecord(ctx, literal, errors), middlewares };
};

const ENTRY_BRANDS = ['~@rpc-effect/core/ProcedureDef', '~@rpc-effect/core/Router'];

/**
 * Whether a service's `make` (an `Effect`) yields a router record: one of its entries, in a nested
 * record too, is a procedure, a router or a router service. Other services are not routers.
 */
const yieldsRouter = (ctx: Ctx, make: Type | undefined, seen = new Set<number>()): boolean => {
  const record =
    make !== undefined && isReference(make) ? ctx.checker.getTypeArguments(make)[0] : undefined;
  return record !== undefined && isRouterRecord(ctx, record, seen);
};

// `seen` (type ids) stops recursive types; there is no depth limit.
const isRouterRecord = (ctx: Ctx, record: Type, seen: Set<number>): boolean => {
  if (seen.has(record.id)) return false;
  seen.add(record.id);
  return ctx.checker.getPropertiesOfType(record).some((prop) => {
    const type = ctx.checker.getTypeOfSymbol(prop);
    if (type === undefined) return false;
    if (ENTRY_BRANDS.some((brand) => ctx.checker.getPropertyOfType(type, brand) !== undefined))
      return true;
    // A service class (constructable, with a static `make`); a record key named `make` is not one.
    if (ctx.checker.getSignaturesOfType(type, SignatureKind.Construct).length > 0) {
      const make = ctx.checker.getPropertyOfType(type, 'make');
      return make !== undefined && yieldsRouter(ctx, ctx.checker.getTypeOfSymbol(make), seen);
    }
    return (
      type.isObjectType() &&
      ctx.checker.getSignaturesOfType(type, SignatureKind.Call).length === 0 &&
      isRouterRecord(ctx, type, seen)
    );
  });
};

/** The router a declaration defines (a router service class or a `Router.make` constant). */
const routerOfDeclaration = (
  ctx: Ctx,
  decl: Node,
  errors: Array<string>,
): RouterNode | undefined => {
  if (isClassDeclaration(decl)) {
    const make = serviceMake(decl);
    if (make === undefined || !yieldsRouter(ctx, ctx.checker.getTypeAtLocation(make)))
      return undefined;
    const record = makeRecord(ctx, make);
    if (record !== undefined && isObjectLiteralExpression(record))
      return { kind: 'router', record: readRecord(ctx, record, errors), middlewares: [] };
    errors.push(
      `${where(ctx, record ?? make)}: make must return an object literal for the generator to read it (Effect.succeed({...}), Effect.sync(() => ({...})) or Effect.gen ending in return {...})`,
    );
    return { kind: 'router', record: { kind: 'record', entries: [] }, middlewares: [] };
  }
  if (isVariableDeclaration(decl) && decl.initializer !== undefined)
    return asRouter(ctx, decl.initializer, errors);
  return undefined;
};

const declarationOf = (ctx: Ctx, identifier: Node): Node | undefined => {
  let symbol = ctx.checker.getSymbolAtLocation(identifier);
  if (symbol === undefined) return undefined;
  if (symbol.flags & SymbolFlags.Alias) symbol = ctx.checker.getAliasedSymbol(symbol);
  return (symbol.valueDeclaration ?? symbol.declarations[0])?.resolve(ctx.project);
};

const readEntry = (ctx: Ctx, value: Expression, errors: Array<string>): EntryNode | undefined => {
  const node = unwrap(value);
  if (isObjectLiteralExpression(node)) return readRecord(ctx, node, errors);
  const proc = asProcedure(ctx, node);
  if (proc !== undefined) return proc;
  const legacy = asLegacy(ctx, node);
  if (legacy !== undefined) return legacy;
  const router = asRouter(ctx, node, errors);
  if (router !== undefined) return router;
  if (isIdentifier(node)) {
    const decl = declarationOf(ctx, node);
    const nested = decl === undefined ? undefined : routerOfDeclaration(ctx, decl, errors);
    if (nested !== undefined) return nested;
  }
  errors.push(
    `${where(ctx, node)}: cannot read this router entry statically (use a Procedure chain, query({...}), Router.make({...}), a nested record or a router service)`,
  );
  return undefined;
};

/** The routers exported by a module. */
const findRouters = (ctx: Ctx, sf: SourceFile, errors: Array<string>): Array<FoundRouter> => {
  const fileSymbol = ctx.checker.getSymbolAtLocation(sf);
  if (fileSymbol === undefined) return [];
  const found: Array<FoundRouter> = [];
  for (const exported of ctx.checker.getExportsOfModule(fileSymbol)) {
    const decl = (exported.valueDeclaration ?? exported.declarations[0])?.resolve(ctx.project);
    if (decl === undefined || decl.getSourceFile().fileName !== sf.fileName) continue;
    const root = routerOfDeclaration(ctx, decl, errors);
    if (root !== undefined) found.push({ name: exported.name, root });
  }
  return found;
};

// --- Emitting -----------------------------------------------------------------------------

const HEADER = (source: string): string =>
  `// GENERATED by @rpc-effect/codegen from ${source}. Do not edit: regenerate with \`rpc-effect-codegen\`.\n`;

interface Emitted {
  readonly server: string;
  readonly client: string;
  readonly reports: Array<ProcedureReport>;
}

const indent = (depth: number): string => '  '.repeat(depth);

const emitModules = (
  ctx: Ctx,
  sf: SourceFile,
  routers: ReadonlyArray<FoundRouter>,
  errors: Array<string>,
): Emitted | undefined => {
  const server = newModule(ctx, sf, 'server');
  const client = newModule(ctx, sf, 'client');
  const exported = routers.map((router) => router.name);
  server.refs.reserve(exported);
  client.refs.reserve(exported);
  const reports: Array<ProcedureReport> = [];
  const startErrors = errors.length;

  const fail = (node: Node, error: unknown): void => {
    if (!(error instanceof Unmappable)) throw error;
    errors.push(`${where(ctx, node)}: ${error.message}`);
  };

  /** Server: the `{ output?, error? }` tree of the inferred procedures (or `undefined`). */
  const schemaTree = (
    node: RecordNode,
    routerMiddlewares: ReadonlyArray<Expression>,
    prefix: string,
    depth: number,
  ): string | undefined => {
    const parts: Array<string> = [];
    for (const [key, entry] of node.entries) {
      const k = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
      if (entry.kind === 'proc') {
        if (!entry.inferred) continue;
        try {
          const inferred = inferProcedure(server, entry, routerMiddlewares);
          reports.push({
            where: where(ctx, entry.call),
            path: `${prefix}${key}`,
            output: inferred.output,
            error: inferred.error,
            defects: inferred.defects.length > 0 ? inferred.defects : undefined,
          });
          const fields = [
            inferred.output === undefined ? undefined : `output: ${inferred.output}`,
            inferred.error === undefined ? undefined : `error: ${inferred.error}`,
            inferred.defectTags === undefined
              ? undefined
              : `defects: [${inferred.defectTags.map((t) => JSON.stringify(t)).join(', ')}]`,
          ].filter((p) => p !== undefined);
          if (fields.length > 0) parts.push(`${indent(depth)}${k}: { ${fields.join(', ')} },`);
        } catch (error) {
          fail(entry.call, error);
        }
      } else if (entry.kind === 'record' || entry.kind === 'router') {
        const record = entry.kind === 'record' ? entry : entry.record;
        const mws =
          entry.kind === 'router'
            ? [...routerMiddlewares, ...entry.middlewares]
            : routerMiddlewares;
        const sub = schemaTree(record, mws, `${prefix}${key}.`, depth + 1);
        if (sub !== undefined) parts.push(`${indent(depth)}${k}: ${sub},`);
      }
    }
    return parts.length === 0 ? undefined : `{\n${parts.join('\n')}\n${indent(depth - 1)}}`;
  };

  /** Client: the schema-only record. */
  const clientRecord = (
    node: RecordNode,
    routerMiddlewares: ReadonlyArray<Expression>,
    depth: number,
  ): string => {
    const parts: Array<string> = [];
    for (const [key, entry] of node.entries) {
      const k = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
      try {
        parts.push(`${indent(depth)}${k}: ${clientEntry(entry, routerMiddlewares, depth)},`);
      } catch (error) {
        fail(entry.kind === 'proc' || entry.kind === 'legacy' ? entry.call : sf, error);
      }
    }
    return `{\n${parts.join('\n')}\n${indent(depth - 1)}}`;
  };

  const clientEntry = (
    entry: EntryNode,
    routerMiddlewares: ReadonlyArray<Expression>,
    depth: number,
  ): string => {
    switch (entry.kind) {
      case 'legacy':
        // Called through the core import, not the callee as written: an alias may come from an
        // application barrel whose other exports must stay out of the client module.
        return (
          `${client.refs.core(entry.constructorName)}${typeArgumentsOf(client, entry.call)}(${entry.call.arguments.map((arg) => client.refs.copy(arg)).join(', ')})` +
          entry.middlewares.map((m) => `.middleware(${client.refs.copy(m)})`).join('')
        );
      case 'record':
        return clientRecord(entry, routerMiddlewares, depth + 1);
      case 'router': {
        const record = clientRecord(
          entry.record,
          [...routerMiddlewares, ...entry.middlewares],
          depth + 1,
        );
        const mws = entry.middlewares.map((m) => `.middleware(${client.refs.copy(m)})`).join('');
        return mws === '' ? record : `__Router.make(${record})${mws}`;
      }
      case 'proc': {
        const inferred = entry.inferred
          ? inferProcedure(client, entry, routerMiddlewares)
          : undefined;
        const payload = entry.input === undefined ? undefined : client.refs.copy(entry.input);
        const success =
          entry.output !== undefined
            ? client.refs.copy(entry.output)
            : (inferred?.output ?? inferredOutputOf(entry));
        const error =
          entry.error !== undefined
            ? client.refs.copy(entry.error)
            : (inferred?.error ?? inferredErrorOf(entry));
        if (entry.terminal === 'subscription' && success === undefined)
          throw new Unmappable(
            'a subscription needs an element schema (its handler produces no value)',
          );
        const options = [
          payload === undefined ? undefined : `payload: ${payload}`,
          success === undefined ? undefined : `success: ${success}`,
          error === undefined ? undefined : `error: ${error}`,
        ].filter((p) => p !== undefined);
        const call = `${client.refs.core(entry.terminal)}(${options.length === 0 ? '' : `{ ${options.join(', ')} }`})`;
        return call + entry.middlewares.map((m) => `.middleware(${client.refs.copy(m)})`).join('');
      }
    }
    throw new Unmappable('unsupported router entry');
  };

  /** A chain with `.inferred({...})` already written (by hand): copy that schema. */
  const inferredStep = (entry: ProcNode, field: 'output' | 'error'): string | undefined => {
    const terminal = asMethodCall(entry.call);
    for (
      let m = terminal && asMethodCall(terminal.receiver);
      m !== undefined;
      m = asMethodCall(m.receiver)
    ) {
      if (m.name !== 'inferred') continue;
      const [arg] = m.call.arguments;
      const literal = arg === undefined ? undefined : unwrap(arg);
      if (literal === undefined || !isObjectLiteralExpression(literal)) return undefined;
      for (const prop of literal.properties)
        if (isPropertyAssignment(prop) && keyOf(prop.name) === field)
          return client.refs.copy(prop.initializer);
      return undefined;
    }
    return undefined;
  };
  const inferredOutputOf = (entry: ProcNode): string | undefined => inferredStep(entry, 'output');
  const inferredErrorOf = (entry: ProcNode): string | undefined => inferredStep(entry, 'error');

  const serverExports: Array<string> = [];
  const clientExports: Array<string> = [];
  for (const router of routers) {
    const tree = schemaTree(router.root.record, router.root.middlewares, '', 1) ?? '{}';
    serverExports.push(
      `export const ${router.name} = __Router.withSchemas(${server.refs.source(router.name)}, ${tree});`,
    );
    const record = clientRecord(router.root.record, router.root.middlewares, 1);
    const mws = router.root.middlewares
      .map((m) => {
        try {
          return `.middleware(${client.refs.copy(m)})`;
        } catch (error) {
          fail(m, error);
          return '';
        }
      })
      .join('');
    clientExports.push(`export const ${router.name} = __Router.make(${record})${mws};`);
  }
  if (errors.length > startErrors) return undefined;

  const base = path.basename(sf.fileName).replace(/\.[cm]?tsx?$/, '');
  const contract = [
    'type __Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;',
    ...routers.map(
      (r) =>
        `/** Compile-time check: the client contract of \`${r.name}\` matches the server router. */\nexport const __contract_${r.name}: __Equals<__Router.Rpcs<typeof ${r.name}>, __Router.Rpcs<typeof ${client.refs.serverType(r.name)}>> extends true\n  ? 'up to date'\n  : '${base}.client.gen.ts is out of date: run rpc-effect-codegen' = 'up to date';`,
    ),
  ];
  const source = `./${path.basename(sf.fileName)}`;
  const serverText = [
    HEADER(source) +
      '// The server router: serve this one (router services with `Handlers.fromService`); it imports the router module once, no copy.',
    ...server.refs.render(server.hoisted),
    ...serverExports,
    '',
  ].join('\n');
  const clientText = [
    HEADER(source) +
      '// The client contract: schemas only, no handlers and no import of the router module.',
    ...client.refs.render(client.hoisted),
    ...clientExports,
    '',
    ...contract,
    '',
  ].join('\n');
  return { server: serverText, client: clientText, reports };
};

// --- Driver -------------------------------------------------------------------------------

/**
 * Starts the TypeScript checker for a project and returns a {@link Generator} that regenerates
 * the schema modules of the given routers on every `run()`.
 *
 * **When to use**
 *
 * In watch mode and bundler plugins, where the checker should stay warm between runs. For a
 * single run use {@link generate}.
 *
 * **Details**
 *
 * - Each `run()` re-reads the project, so it sees edits made since the previous run.
 * - Modules are written only when their content changes; a router module with errors is not
 *   written (its previous output is kept) and its problems are in `errors`.
 *
 * **Gotchas**
 *
 * - Call `close()` when done: the checker is a child process.
 *
 * **Example** (Regenerating on demand)
 *
 * ```ts
 * import { createGenerator } from '@rpc-effect/codegen';
 *
 * const generator = createGenerator({ project: 'tsconfig.json', routers: ['src/router.ts'] });
 * const { errors } = generator.run();
 * if (errors.length > 0) console.error(errors.join('\n'));
 * generator.close();
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const createGenerator = (options: GenerateOptions): Generator => {
  const cwd = options.cwd ?? process.cwd();
  const tsconfig = path.resolve(cwd, options.project);
  const routers = options.routers.map((r) => path.resolve(cwd, r));
  const api = new API({ cwd: path.dirname(tsconfig) });
  let first = true;
  const run = (): GenerateResult => {
    // Package boundaries can change between runs of a long-lived generator (`--watch`).
    packageNames.clear();
    const snapshot = api.updateSnapshot(
      first
        ? { openProjects: [tsconfig] }
        : { openProjects: [tsconfig], fileChanges: { invalidateAll: true } },
    );
    first = false;
    const project = snapshot.getProject(tsconfig) ?? snapshot.getProjects()[0];
    if (project === undefined)
      return {
        files: [],
        procedures: [],
        errors: [`${tsconfig}: no TypeScript project`],
        inputs: [],
      };
    const ctx: Ctx = { checker: project.checker, program: project.program, project, cwd };
    const files: Array<GeneratedFile> = [];
    const procedures: Array<ProcedureReport> = [];
    const errors: Array<string> = [];
    for (const file of routers) {
      const sf = project.program.getSourceFile(file);
      if (sf === undefined) {
        errors.push(`${path.relative(cwd, file)}: not part of ${path.relative(cwd, tsconfig)}`);
        continue;
      }
      const fileErrors: Array<string> = [];
      const found = findRouters(ctx, sf, fileErrors);
      if (found.length === 0 && fileErrors.length === 0)
        fileErrors.push(
          `${path.relative(cwd, file)}: exports no router (a router service class or a Router.make constant)`,
        );
      const emitted = fileErrors.length === 0 ? emitModules(ctx, sf, found, fileErrors) : undefined;
      errors.push(...fileErrors);
      if (emitted === undefined) continue;
      procedures.push(...emitted.reports);
      const base = file.replace(/\.[cm]?tsx?$/, '');
      for (const [target, content] of [
        [`${base}.gen.ts`, emitted.server],
        [`${base}.client.gen.ts`, emitted.client],
      ] as const) {
        const changed = !existsSync(target) || readFileSync(target, 'utf8') !== content;
        files.push({ path: target, content, changed });
        if (changed && options.write !== false) writeFileSync(target, content);
      }
    }
    // TypeScript reports `/`-separated names on every platform: resolve to native paths so the
    // `node_modules` filter and the bundlers' watch lists work on Windows too.
    const inputs = project.program
      .getSourceFileNames()
      .map((name) => path.resolve(name))
      .filter(
        (name) =>
          !name.includes(`${path.sep}node_modules${path.sep}`) &&
          !name.endsWith('.gen.ts') &&
          !/\.d\.[cm]?ts$/.test(name),
      );
    return { files, procedures, errors, inputs };
  };
  return { run, close: () => api.close() };
};

/**
 * Generates the schema modules of the given routers once: `router.gen.ts` (the server router,
 * `Router.withSchemas` over the router module) and `router.client.gen.ts` (the schema-only
 * client contract) next to each router module.
 *
 * **When to use**
 *
 * For routers written with the `Procedure` builder without `.output` / `.error`: run it after
 * changing a router (or use the CLI's `--watch`, or the Vite plugin), then serve `router.gen.ts`
 * and give `router.client.gen.ts` to clients.
 *
 * **Details**
 *
 * - Output types map structurally: primitives, literals, `Date`, arrays (`T[]` as
 *   `Schema.mutable(Schema.Array(...))`), tuples (mutable ones as `Schema.mutable`), plain object
 *   types, `Record<K, V>`,
 *   `Map` / `Set` (as `ReadonlyMap` / `ReadonlySet`), `bigint`, unions, recursive named types
 *   (`Schema.suspend`), and Schema classes, which are imported from their declaring module.
 * - Error members that are Schema classes become the error schema; other failures (e.g. a
 *   `Data.TaggedError`) are reported as defects and reach the client as `RpcDefect`. Errors the
 *   procedure's middleware declares are not repeated.
 * - Explicit chains (`.output(...)`) and `query({...})` definitions are not inferred; the client
 *   module copies their schema expressions.
 * - The client module copies middleware but not annotations (`.annotate(key, value)`): they are
 *   server-side metadata, kept by the server module.
 *
 * **Gotchas**
 *
 * - A type with no schema (a plain class, a function, a type parameter) is an error with its
 *   location: add `.output(schema)` to that procedure.
 * - A recursive type containing a mutable `Map` / `Set` is an error: they decode as `ReadonlyMap` /
 *   `ReadonlySet`, which cannot satisfy the hoisted `Codec<T>`. Use the readonly collections.
 * - The client module imports what the copied schema expressions reference: keep schemas and
 *   middleware tags in modules the client can import (not in the router module itself).
 *
 * **Example** (One run)
 *
 * ```ts
 * import { generate } from '@rpc-effect/codegen';
 *
 * const result = generate({ project: 'tsconfig.json', routers: ['src/router.ts'] });
 * for (const file of result.files) console.log(file.changed ? 'wrote' : 'unchanged', file.path);
 * if (result.errors.length > 0) process.exitCode = 1;
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const generate = (options: GenerateOptions): GenerateResult => {
  const generator = createGenerator(options);
  try {
    return generator.run();
  } finally {
    generator.close();
  }
};
