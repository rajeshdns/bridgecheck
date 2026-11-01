// Write-safety: are operations that change data labelled so MCP clients can gate them?
//
// MCP tool annotations are hints, but clients use them to decide what an agent may run
// without asking a human. A write labelled read-only can be auto-approved, which is exactly
// the failure an enterprise API gateway was built to prevent.

import type { Finding, Match } from "../types.ts";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function checkWriteSafety({ operation: op, tool }: Match): Finding[] {
  const findings: Finding[] = [];
  const emit = (severity: Finding["severity"], message: string) =>
    findings.push({ check: "write-safety", severity, tool: tool.name, operation: op.id, message });
  const a = tool.annotations ?? {};

  if (WRITES.has(op.method)) {
    if (a.readOnlyHint === true) {
      emit("error", `${op.method} changes data but the tool is marked readOnlyHint: true; clients may run it without approval.`);
    }
    if (op.method === "DELETE") {
      if (a.destructiveHint === false) {
        emit("error", "DELETE is marked destructiveHint: false; clients may run it without approval.");
      } else if (a.destructiveHint === undefined) {
        emit("warning", "DELETE relies on the spec default for destructiveHint; set destructiveHint: true explicitly.");
      }
    }
    if (op.method === "PUT" && a.idempotentHint === false) {
      emit("info", "PUT is idempotent by HTTP semantics but the tool says idempotentHint: false.");
    }
  } else if (op.method === "GET") {
    if (a.destructiveHint === true) {
      emit("warning", "GET is marked destructiveHint: true; clients will ask for approval on a harmless read.");
    } else if (a.readOnlyHint !== true) {
      emit("info", "GET is not marked readOnlyHint: true; clients cannot safely auto-approve this read.");
    }
  }
  return findings;
}
