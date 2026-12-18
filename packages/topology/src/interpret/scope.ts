import type { AstNode } from "../source/ast.ts";
import type { Resolution, SourceFile } from "../source/project.ts";
import type { Value } from "./values.ts";

export type Binding =
  | { kind: "value"; value: Value }
  | { kind: "lazy"; compute: () => Value }
  | { kind: "computing" };

export type TypeBinding =
  | { kind: "declaration"; node: AstNode; scope: Scope }
  | { kind: "import"; resolution: Resolution; name: string };

export type ExportEntry =
  | { kind: "local"; name: string }
  | { kind: "import"; resolution: Resolution; name: string };

export type ModuleRecord = {
  path: string;
  file: SourceFile;
  scope: Scope;
  exports: Map<string, ExportEntry>;
  starExports: Resolution[];
  /** Specifiers this module imports values from, statically or dynamically. */
  dependencies: string[];
  topLevelStatements: AstNode[];
  evaluated: boolean;
};

/**
 * A lexical scope. Annotations are facts recognizers attach to the code evaluated inside, such as
 * which Fragment a service belongs to; closures carry them along with their scope.
 */
export class Scope {
  readonly parent: Scope | null;
  readonly values = new Map<string, Binding>();
  readonly types = new Map<string, TypeBinding>();
  readonly annotations: ReadonlyMap<string, Value>;
  #module: ModuleRecord | null;

  constructor(
    parent: Scope | null,
    module: ModuleRecord | null,
    annotations: ReadonlyMap<string, Value>,
  ) {
    this.parent = parent;
    this.#module = module;
    this.annotations = annotations;
  }

  get module(): ModuleRecord {
    const module = this.#module ?? this.parent?.module;
    if (!module) {
      throw new Error("A scope belongs to a module.");
    }
    return module;
  }

  /** Module scopes are created before their record, which refers back to them. */
  attach(module: ModuleRecord): void {
    this.#module = module;
  }

  child(annotations: ReadonlyMap<string, Value> = emptyAnnotations): Scope {
    return new Scope(this, null, annotations);
  }

  declare(name: string, value: Value): void {
    this.values.set(name, { kind: "value", value });
  }

  annotation(key: string): Value | null {
    return this.annotations.get(key) ?? this.parent?.annotation(key) ?? null;
  }
}

export const emptyAnnotations: ReadonlyMap<string, Value> = new Map();
