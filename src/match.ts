// Pair each API operation with the MCP tool a bridge generated for it.

import type { Finding, Match, McpTool, Operation } from "./types.ts";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Bridges name tools differently: "getPetById", "get_pet_by_id", "petstore_getPetById",
 * "GET_pets_by_petId". A tool matches an operation when its normalized name equals, or ends
 * with, the normalized operationId (allowing a server prefix) or the method+path fallback id.
 */
export function matchTools(
  operations: Operation[],
  tools: McpTool[],
): { matches: Match[]; findings: Finding[] } {
  const matches: Match[] = [];
  const findings: Finding[] = [];
  const used = new Set<string>();

  for (const op of operations) {
    const keys = [norm(op.id), norm(`${op.method}${op.path.replace(/\{([^}]+)\}/g, "by$1")}`)];
    const candidates = tools.filter((t) => {
      if (used.has(t.name)) return false;
      const name = norm(t.name);
      return keys.some((k) => name === k || name.endsWith(k));
    });
    // Prefer an exact match over a prefixed one.
    const tool = candidates.find((t) => keys.includes(norm(t.name))) ?? candidates[0];
    if (tool) {
      used.add(tool.name);
      matches.push({ operation: op, tool });
    } else {
      findings.push({
        check: "coverage",
        severity: "info",
        operation: op.id,
        message: `${op.method} ${op.path} is not exposed as a tool (fine if intentional).`,
      });
    }
  }

  for (const t of tools) {
    if (used.has(t.name)) continue;
    findings.push({
      check: "coverage",
      severity: "warning",
      tool: t.name,
      message: "Tool has no matching operation in the API spec. Check what it calls and who approved it.",
    });
  }
  return { matches, findings };
}
