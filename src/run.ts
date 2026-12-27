// Programmatic entry point: spec + MCP connection in, findings out.

import { checkFidelity } from "./checks/fidelity.ts";
import { checkSpecValidity } from "./checks/spec-validity.ts";
import { checkUsability } from "./checks/usability.ts";
import { checkWriteSafety } from "./checks/write-safety.ts";
import { matchTools } from "./match.ts";
import { connectHttp, connectStdio, listTools } from "./mcp-client.ts";
import type { RunResult } from "./report.ts";
import { extractOperations, loadSpec } from "./spec.ts";

export interface RunOptions {
  spec: string;
  stdio?: string;
  url?: string;
  headers?: Record<string, string>;
}

export async function run(opts: RunOptions): Promise<RunResult> {
  if (!opts.stdio === !opts.url) throw new Error("Pass exactly one of --stdio <command> or --url <endpoint>.");
  const doc = await loadSpec(opts.spec);
  const specFindings = checkSpecValidity(doc);
  const operations = extractOperations(doc);
  const conn = opts.stdio ? connectStdio(opts.stdio) : connectHttp(opts.url!, opts.headers);
  try {
    const { server, tools } = await listTools(conn);
    const { matches, findings: matchFindings } = matchTools(operations, tools);
    const findings = [...specFindings, ...matchFindings];
    for (const m of matches) findings.push(...checkFidelity(m), ...checkWriteSafety(m));
    findings.push(...checkUsability(tools));
    return { server, operations: operations.length, tools: tools.length, matched: matches.length, findings };
  } finally {
    await conn.close();
  }
}
