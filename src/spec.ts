// Load an OpenAPI 3.x document and extract its operations.

import { readFile } from "node:fs/promises";
import type { JsonSchema, Operation, Param } from "./types.ts";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

export async function loadSpec(path: string): Promise<Record<string, any>> {
  const text = await readFile(path, "utf8");
  if (/\.ya?ml$/i.test(path)) {
    let yaml: any;
    try {
      // Optional dependency: a variable specifier keeps it out of type checking.
      const yamlModule = "yaml";
      yaml = await import(yamlModule);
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

/** Flatten "allOf" into one schema so checks can compare plain properties. */
export function mergeAllOf(schema: JsonSchema): JsonSchema {
  const parts = schema.allOf as JsonSchema[] | undefined;
  if (!Array.isArray(parts)) return schema;
  const { allOf: _ignored, ...rest } = schema;
  const merged: JsonSchema = { ...rest, properties: { ...(rest.properties ?? {}) }, required: [...(rest.required ?? [])] };
  for (const part of parts.map(mergeAllOf)) {
    merged.type ??= part.type;
    Object.assign(merged.properties!, part.properties ?? {});
    merged.required!.push(...(part.required ?? []).filter((r) => !merged.required!.includes(r)));
  }
  if (!merged.required!.length) delete merged.required;
  return merged;
}

const BINARY = /^(application\/octet-stream|application\/pdf|image\/|audio\/|video\/)/;
const FORM = /^(multipart\/form-data|application\/x-www-form-urlencoded)/;

/**
 * Choose the request body a bridge is most likely to expose: JSON first, then form data,
 * then binary uploads (represented as a binary string schema).
 */
function pickBody(content: Record<string, any> | undefined): { schema: JsonSchema; mediaType: string } | undefined {
  if (!content) return undefined;
  const types = Object.keys(content);
  const json = types.find((t) => t === "application/json" || /^application\/[\w.+-]*\+json/.test(t));
  const form = types.find((t) => FORM.test(t));
  const binary = types.find((t) => BINARY.test(t));
  const mediaType = json ?? form ?? binary ?? types[0];
  if (!mediaType) return undefined;
  if (mediaType === binary && !json && !form) {
    return { schema: { type: "string", format: "binary" }, mediaType };
  }
  const schema = content[mediaType]?.schema as JsonSchema | undefined;
  return schema ? { schema: mergeAllOf(schema), mediaType } : undefined;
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
      const body = pickBody(op.requestBody?.content);
      ops.push({
        id: op.operationId ?? fallbackId(method, path),
        method: method.toUpperCase(),
        path,
        summary: op.summary,
        params,
        body: body?.schema,
        bodyMediaType: body?.mediaType,
        bodyRequired: Boolean(op.requestBody?.required),
      });
    }
  }
  return ops;
}
