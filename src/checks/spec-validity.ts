// Spec validity: is the OpenAPI document itself sound enough to judge a bridge against?
//
// A broken spec makes a good bridge look broken (or makes strict bridges such as FastMCP
// refuse to start). These checks run on the raw document before anything is compared.

import type { Finding } from "../types.ts";

const METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "trace"];

export function checkSpecValidity(doc: Record<string, any>): Finding[] {
  const findings: Finding[] = [];
  const emit = (severity: Finding["severity"], message: string, operation?: string, path?: string) =>
    findings.push({ check: "spec", severity, operation, path, message });

  if (typeof doc.swagger === "string") {
    emit("error", `Swagger ${doc.swagger} is not supported; convert the spec to OpenAPI 3.x first.`);
    return findings;
  }
  if (typeof doc.openapi !== "string" || !doc.openapi.startsWith("3.")) {
    emit("error", `Missing or unsupported "openapi" version (found ${JSON.stringify(doc.openapi)}); expected 3.x.`);
  }
  if (!doc.info?.title || !doc.info?.version) {
    emit("warning", `"info.title" and "info.version" are required by OpenAPI.`);
  }
  if (!doc.paths || typeof doc.paths !== "object" || !Object.keys(doc.paths).length) {
    emit("error", "The spec defines no paths, so there is nothing to compare.");
    return findings;
  }

  const seenIds = new Map<string, string>();
  for (const [path, item] of Object.entries<any>(doc.paths)) {
    const templateParams = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    const shared: any[] = item.parameters ?? [];

    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const where = `${method.toUpperCase()} ${path}`;
      const id: string | undefined = op.operationId;

      if (!id) {
        emit("info", `${where} has no operationId; bridges will invent tool names, so matching is less reliable.`);
      } else if (seenIds.has(id)) {
        emit("error", `operationId "${id}" is used by both ${seenIds.get(id)} and ${where}; it must be unique.`, id);
      } else {
        seenIds.set(id, where);
      }

      if (!op.responses || !Object.keys(op.responses).length) {
        emit("warning", `${where} has no "responses"; OpenAPI requires them and strict bridges reject the spec.`, id);
      }

      const declared = new Set(
        [...shared, ...(op.parameters ?? [])].filter((p) => p?.in === "path").map((p) => p.name),
      );
      for (const name of templateParams) {
        if (!declared.has(name)) {
          emit("warning", `${where} uses {${name}} in the path but never defines it as a path parameter.`, id, name);
        }
      }
    }
  }
  return findings;
}
