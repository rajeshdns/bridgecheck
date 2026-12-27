// Usability: can an AI agent tell what each tool is for and how to fill it in?
//
// For an agent, a tool's name, description and parameter schema are the documentation, read
// at runtime to choose a tool and build its arguments. Bridges copy whatever the API spec had,
// which was written for developers who also had a guide open. These checks look only at what
// the agent sees, so they run on every tool, matched to the spec or not.
//
// The rules are deliberately conservative heuristics: they flag text that gives an agent
// nothing to go on, not text that could merely be better.

import type { Finding, JsonSchema, McpTool } from "../types.ts";

const STOPWORDS = new Set(["a", "an", "the", "by", "of", "for", "to", "in", "on", "and", "or", "with", "all", "this", "that"]);
/** Parameter names that say nothing about which value is expected. */
const GENERIC_NAMES = new Set(["id", "key", "code", "ref", "type", "mode", "value", "data", "param", "input", "q"]);
const DATE_NAME = /(^|_)(date|time|since|until|from|to|start|end|timestamp)$|(Date|Time|At|Since|Until)$/;
const DOC_POINTER = /\b(see|refer to|described in|documented in)\b.*\b(guide|docs?|documentation|section|page|wiki|link)\b|\bsection\s+\d/i;
const CLASH_SUFFIX = /^(.+)__(path|query|header|cookie|body)$/;

/** Split "petstore_getPetById" or "get-pet-by-id" into lowercase words. */
function words(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOPWORDS.has(w));
}

/** "pets" and "pet" count as the same word. */
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

/** Top-level parameters plus, one level down, the fields of a nested "body" object. */
function params(schema: JsonSchema): { path: string; name: string; schema: JsonSchema }[] {
  const out: { path: string; name: string; schema: JsonSchema }[] = [];
  for (const [name, s] of Object.entries(schema.properties ?? {})) {
    out.push({ path: name, name, schema: s });
    if (name === "body" && s.properties) {
      for (const [inner, si] of Object.entries(s.properties)) out.push({ path: `body.${inner}`, name: inner, schema: si });
    }
  }
  return out;
}

const isString = (s: JsonSchema) => s.type === "string" || (Array.isArray(s.type) && s.type.includes("string"));
const explained = (s: JsonSchema) => Boolean(s.description?.trim() || s.enum || s.format || s.pattern || s.const !== undefined);

export function checkUsability(tools: McpTool[]): Finding[] {
  const findings: Finding[] = [];
  const emit = (tool: string, severity: Finding["severity"], message: string, path?: string) =>
    findings.push({ check: "usability", severity, tool, ...(path ? { path } : {}), message });

  // Descriptions shared by several tools leave the agent unable to choose between them.
  const byDescription = new Map<string, string[]>();
  for (const t of tools) {
    const d = t.description?.trim().toLowerCase();
    if (d) byDescription.set(d, [...(byDescription.get(d) ?? []), t.name]);
  }

  for (const tool of tools) {
    const description = tool.description?.trim() ?? "";

    if (!description) {
      emit(tool.name, "warning", "No description; the agent can only guess what this tool does from its name.");
    } else {
      const nameWords = new Set(words(tool.name).map(stem));
      const descWords = words(description).map(stem);
      if (descWords.length > 0 && descWords.every((w) => nameWords.has(w))) {
        emit(tool.name, "info", `Description "${description}" only repeats the tool name; say when to use it and what it returns.`);
      }
      if (DOC_POINTER.test(description)) {
        emit(tool.name, "warning", "Description points to documentation the agent cannot read; put the needed detail in the description.");
      }
      const twins = byDescription.get(description.toLowerCase()) ?? [];
      if (twins.length > 1) {
        const others = twins.filter((n) => n !== tool.name).join(", ");
        emit(tool.name, "warning", `Same description as ${others}; the agent cannot tell these tools apart.`);
      }
    }

    const ps = params(tool.inputSchema ?? {});
    const names = new Set(ps.map((p) => p.path));
    for (const p of ps) {
      const clash = CLASH_SUFFIX.exec(p.name);
      if (clash) {
        const twin = p.path.replace(/[^.]+$/, clash[1]);
        const bodyTwin = `body.${clash[1]}`;
        if (names.has(twin) || names.has(bodyTwin)) {
          emit(
            tool.name,
            "warning",
            `"${p.name}" and "${names.has(twin) ? twin : bodyTwin}" look almost the same and nothing says which is which; describe both.`,
            p.path,
          );
          continue;
        }
      }
      if (explained(p.schema)) continue;
      if (GENERIC_NAMES.has(p.name.toLowerCase())) {
        emit(tool.name, "info", `"${p.name}" has no description or format; the agent cannot tell which ${p.name} is expected.`, p.path);
      } else if (isString(p.schema) && DATE_NAME.test(p.name)) {
        emit(tool.name, "info", `"${p.name}" looks like a date or time but gives no format; state it (for example ISO 8601).`, p.path);
      }
    }
  }
  return findings;
}
