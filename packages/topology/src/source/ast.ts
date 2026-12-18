/**
 * oxc's ESTree-compatible AST, read structurally: the analysis looks at a few properties of many
 * node types, and the parser's own types would make every read a cast.
 */
export type AstNode = {
  type: string;
  start: number;
  end: number;
  [property: string]: unknown;
};

export function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string" &&
    typeof (value as { start?: unknown }).start === "number"
  );
}

export function child(node: AstNode, property: string): AstNode | null {
  const value = node[property];
  return isNode(value) ? value : null;
}

export function children(node: AstNode, property: string): AstNode[] {
  const value = node[property];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

export function stringProperty(node: AstNode, property: string): string | null {
  const value = node[property];
  return typeof value === "string" ? value : null;
}

/** Visits every node below `node`, depth first. Returning `false` skips a node's children. */
export function walk(node: AstNode, visit: (node: AstNode) => boolean | void): void {
  if (visit(node) === false) {
    return;
  }
  for (const key in node) {
    if (key === "parent") {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          walk(item, visit);
        }
      }
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

export const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

export function isFunction(node: AstNode): boolean {
  return FUNCTION_TYPES.has(node.type);
}

/** The name of a non-computed key: an identifier, a private name (`#name`), or a literal. */
export function keyName(node: AstNode, computed: boolean): string | null {
  if (!computed && node.type === "Identifier") {
    return stringProperty(node, "name");
  }
  if (node.type === "PrivateIdentifier") {
    return `#${stringProperty(node, "name") ?? ""}`;
  }
  if (node.type === "Literal") {
    const value = node["value"];
    return typeof value === "string" || typeof value === "number" ? String(value) : null;
  }
  return null;
}

/** `a.b.c` for identifiers and qualified type names. */
export function dottedName(node: AstNode): string | null {
  if (node.type === "Identifier") {
    return stringProperty(node, "name");
  }
  if (node.type === "TSQualifiedName") {
    const left = child(node, "left");
    const right = child(node, "right");
    const leftName = left ? dottedName(left) : null;
    const rightName = right ? dottedName(right) : null;
    return leftName && rightName ? `${leftName}.${rightName}` : null;
  }
  return null;
}

const TRANSPARENT_EXPRESSIONS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "ChainExpression",
  "AwaitExpression",
]);

/** The expression under parentheses, type assertions, optional chains, and awaits. */
export function unwrapExpression(node: AstNode): AstNode {
  let current = node;
  while (TRANSPARENT_EXPRESSIONS.has(current.type)) {
    const inner = child(current, "expression") ?? child(current, "argument");
    if (!inner) {
      return current;
    }
    current = inner;
  }
  return current;
}

/** The last identifier of a receiver like `runtime.automationFragment`, as a naming hint. */
export function trailingName(node: AstNode): string | null {
  const unwrapped = unwrapExpression(node);
  if (unwrapped.type === "Identifier") {
    return stringProperty(unwrapped, "name");
  }
  if (unwrapped.type === "MemberExpression") {
    const property = child(unwrapped, "property");
    return property ? keyName(property, unwrapped["computed"] === true) : null;
  }
  if (unwrapped.type === "CallExpression") {
    const callee = child(unwrapped, "callee");
    return callee ? trailingName(callee) : null;
  }
  return null;
}
