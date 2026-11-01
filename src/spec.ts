// Load an OpenAPI 3.x document and extract its operations.

import { readFile } from "node:fs/promises";
import type { JsonSchema, Operation, Param } from "./types.ts";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

export async function loadSpec(path: string): Promise<Record<string, any>> {
  const text = await readFile(path, "utf8");
  if (/\.ya?ml$/i.test(path)) {
    let yaml: any;
    try {
      yaml = await import("yaml");
    } catch {
      throw new Error(
        `YAML specs need the optional "yaml" package (npm install yaml), or pass a JSON spec.`,
      );
    }
    return yaml.parse(text);
  }
  return JSON.parse(text);
}

/** Replace every local "$ref" with the schema it points to. Cycles are cut. */
export function resolveRefs(doc: Record<string, any>): Record<string, any> {
  const lookup = (ref: string): unknown => {
    if (!ref.startsWith("#/")) throw new Error(`Only local $refs are supported: ${ref}`);
    return ref
      .slice(2)
      .split("/")
      .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"))
      .reduce<any>((node, key) => node?.[key], doc);
  };
  const walk = (node: unknown, seen: Set<string>): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n, seen));
    if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      if (typeof obj.$ref === "string") {
        if (seen.has(obj.$ref)) return { description: `(recursive ${obj.$ref})` };
        const next = new Set(seen).add(obj.$ref);
        return walk(lookup(obj.$ref), next);
      }
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, walk(v, seen)]));
    }
    return node;
  };
  return walk(doc, new Set()) as Record<string, any>;
}

function fallbackId(method: string, path: string): string {
  const slug = path
    .replace(/\{([^}]+)\}/g, "by_$1")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `${method}_${slug}`;
}

export function extractOperations(rawDoc: Record<string, any>): Operation[] {
  const doc = resolveRefs(rawDoc);
  const ops: Operation[] = [];
  for (const [path, item] of Object.entries<any>(doc.paths ?? {})) {
    const shared: any[] = item.parameters ?? [];
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      // Operation-level parameters override path-level ones with the same name + location.
      const byKey = new Map<string, any>();
      for (const p of [...shared, ...(op.parameters ?? [])]) byKey.set(`${p.in}:${p.name}`, p);
      const params: Param[] = [...byKey.values()]
        .filter((p) => p.in !== "cookie")
        .map((p) => ({
          name: p.name,
          in: p.in,
          required: p.in === "path" ? true : Boolean(p.required),
          schema: { ...(p.schema ?? {}), ...(p.description ? { description: p.description } : {}) },
        }));
      const json = op.requestBody?.content?.["application/json"];
      ops.push({
        id: op.operationId ?? fallbackId(method, path),
        method: method.toUpperCase(),
        path,
        summary: op.summary,
        params,
        body: json?.schema as JsonSchema | undefined,
        bodyRequired: Boolean(op.requestBody?.required),
      });
    }
  }
  return ops;
}
