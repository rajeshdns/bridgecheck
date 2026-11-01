// Contract fidelity: does the tool's input schema still match the API operation it wraps?

import type { Finding, JsonSchema, Match } from "../types.ts";

/** Property names bridges commonly use to nest the request body. */
const BODY_KEYS = ["body", "requestBody", "request_body", "data", "payload"];
const CONSTRAINTS = ["format", "pattern", "minimum", "maximum", "minLength", "maxLength"] as const;

type Emit = (severity: Finding["severity"], path: string, message: string) => void;

const typesOf = (s: JsonSchema | undefined): string[] =>
  s?.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];

const list = (values: unknown[]) => values.map((v) => JSON.stringify(v)).join(", ");

/** Compare one API schema with the tool schema that is supposed to represent it. */
function compareSchema(api: JsonSchema, tool: JsonSchema, path: string, emit: Emit): void {
  const apiTypes = typesOf(api);
  const toolTypes = typesOf(tool);
  if (apiTypes.length && toolTypes.length && !apiTypes.some((t) => toolTypes.includes(t))) {
    if (apiTypes.includes("integer") && toolTypes.includes("number")) {
      emit("warning", path, "Tool accepts decimals; the API expects an integer.");
    } else {
      emit("error", path, `Type changed: API expects ${apiTypes.join("|")}, tool declares ${toolTypes.join("|")}.`);
      return; // Deeper comparison is meaningless once the type differs.
    }
  } else if (apiTypes.length && !toolTypes.length) {
    emit("info", path, `Tool schema has no type; the API expects ${apiTypes.join("|")}.`);
  }

  if (api.enum) {
    if (!tool.enum) {
      emit("warning", path, `Allowed values dropped; the agent may send values the API rejects (API allows ${list(api.enum)}).`);
    } else {
      const extra = tool.enum.filter((v) => !api.enum!.includes(v));
      const missing = api.enum.filter((v) => !tool.enum!.includes(v));
      if (extra.length) emit("error", path, `Tool allows values the API rejects: ${list(extra)}.`);
      if (missing.length) emit("warning", path, `Tool cannot express valid API values: ${list(missing)}.`);
    }
  }

  for (const key of CONSTRAINTS) {
    if (api[key] === undefined) continue;
    if (tool[key] === undefined) {
      emit("info", path, `Constraint "${key}" (${JSON.stringify(api[key])}) not carried into the tool schema.`);
    } else if (tool[key] !== api[key]) {
      emit("warning", path, `Constraint "${key}" differs: API ${JSON.stringify(api[key])}, tool ${JSON.stringify(tool[key])}.`);
    }
  }

  if (api.properties) compareObject(api, tool, path, emit);
  if (api.items) {
    if (tool.items) compareSchema(api.items, tool.items, `${path}[]`, emit);
    else emit("info", path, "Array item schema not carried into the tool schema.");
  }
}

/** Compare the properties and required lists of two object schemas. */
function compareObject(api: JsonSchema, tool: JsonSchema, path: string, emit: Emit, ignore: string[] = []): void {
  const apiProps = api.properties ?? {};
  const toolProps = tool.properties ?? {};
  const apiReq = new Set(api.required ?? []);
  const toolReq = new Set(tool.required ?? []);
  const at = (name: string) => (path ? `${path}.${name}` : name);

  for (const [name, schema] of Object.entries(apiProps)) {
    if (!(name in toolProps)) {
      if (apiReq.has(name)) emit("error", at(name), "Required field missing from the tool; every call will fail validation.");
      else emit("warning", at(name), "Optional field missing from the tool; the agent cannot use it.");
      continue;
    }
    if (apiReq.has(name) && !toolReq.has(name)) {
      emit("error", at(name), "Required by the API but optional in the tool; the agent may omit it and the call will fail.");
    } else if (!apiReq.has(name) && toolReq.has(name)) {
      emit("warning", at(name), "Optional in the API but required by the tool; the agent is forced to invent a value.");
    }
    compareSchema(schema, toolProps[name], at(name), emit);
  }
  for (const name of Object.keys(toolProps)) {
    if (!(name in apiProps) && !ignore.includes(name)) {
      emit("warning", at(name), "Tool exposes a field the API does not define; it may be ignored, rejected or misused.");
    }
  }
}

export function checkFidelity({ operation: op, tool }: Match): Finding[] {
  const findings: Finding[] = [];
  const emit: Emit = (severity, path, message) =>
    findings.push({ check: "fidelity", severity, tool: tool.name, operation: op.id, path, message });

  const input = tool.inputSchema ?? {};
  const toolProps = input.properties ?? {};

  // Rebuild the operation's parameters as one object schema, as a bridge would see them.
  const paramSchema: JsonSchema = {
    type: "object",
    properties: Object.fromEntries(op.params.map((p) => [p.name, p.schema])),
    required: op.params.filter((p) => p.required).map((p) => p.name),
  };

  if (!op.body) {
    compareObject(paramSchema, input, "", emit);
    return findings;
  }

  const bodyKey = BODY_KEYS.find((k) => toolProps[k] && (toolProps[k].properties || typesOf(toolProps[k]).includes("object")));
  if (bodyKey) {
    // Body nested under a single property, e.g. { petId, body: { name, status } }.
    compareObject(paramSchema, input, "", emit, [bodyKey]);
    const toolBody = toolProps[bodyKey];
    if (op.bodyRequired && !(input.required ?? []).includes(bodyKey)) {
      emit("warning", bodyKey, "The API requires a request body but the tool marks it optional.");
    }
    compareSchema(op.body, toolBody, bodyKey, emit);
  } else {
    // Body flattened into the top level alongside the parameters.
    const merged: JsonSchema = {
      type: "object",
      properties: { ...(op.body.properties ?? {}), ...paramSchema.properties },
      required: [...(op.bodyRequired ? (op.body.required ?? []) : []), ...(paramSchema.required ?? [])],
    };
    compareObject(merged, input, "", emit);
  }
  return findings;
}
