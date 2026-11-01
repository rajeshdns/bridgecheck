// Turn findings into a terminal report or JSON, and decide the exit code.

import type { Finding, Severity } from "./types.ts";

export interface RunResult {
  server?: { name?: string; version?: string };
  operations: number;
  tools: number;
  matched: number;
  findings: Finding[];
}

const RANK: Record<Severity, number> = { error: 3, warning: 2, info: 1 };
const LABEL: Record<Severity, string> = { error: "ERROR", warning: "WARN ", info: "INFO " };

export function counts(findings: Finding[]): Record<Severity, number> {
  return {
    error: findings.filter((f) => f.severity === "error").length,
    warning: findings.filter((f) => f.severity === "warning").length,
    info: findings.filter((f) => f.severity === "info").length,
  };
}

export function exitCode(findings: Finding[], failOn: Severity | "never"): number {
  if (failOn === "never") return 0;
  return findings.some((f) => RANK[f.severity] >= RANK[failOn]) ? 1 : 0;
}

export function formatText(r: RunResult, color: boolean): string {
  const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const sev = (s: Severity) => paint(s === "error" ? "31;1" : s === "warning" ? "33" : "36", LABEL[s]);
  const out: string[] = [];
  const name = r.server?.name ? `${r.server.name}${r.server.version ? ` ${r.server.version}` : ""}` : "MCP server";
  out.push(paint("1", `Bridgecheck: ${name}`));
  out.push(`${r.operations} API operations, ${r.tools} tools, ${r.matched} matched`, "");

  const groups = new Map<string, Finding[]>();
  for (const f of r.findings) {
    const key = f.check === "spec" ? "(spec)" : (f.tool ?? `(operation ${f.operation})`);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const worst = (fs: Finding[]) => Math.max(...fs.map((f) => RANK[f.severity]));
  for (const [key, fs] of [...groups].sort((a, b) => worst(b[1]) - worst(a[1]) || a[0].localeCompare(b[0]))) {
    out.push(paint("1", key));
    for (const f of fs.sort((a, b) => RANK[b.severity] - RANK[a.severity])) {
      const where = f.path ? paint("2", `${f.path}: `) : "";
      out.push(`  ${sev(f.severity)} ${paint("2", `[${f.check}]`)} ${where}${f.message}`);
    }
    out.push("");
  }
  const c = counts(r.findings);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  out.push(
    r.findings.length
      ? `${plural(c.error, "error")}, ${plural(c.warning, "warning")}, ${c.info} info`
      : "No findings. The bridge matches the spec.",
  );
  return out.join("\n");
}

export function formatJson(r: RunResult): string {
  return JSON.stringify({ ...r, summary: counts(r.findings) }, null, 2);
}
