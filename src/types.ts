// Shared types for Bridgecheck.

export type Severity = "error" | "warning" | "info";

export type CheckId = "spec" | "coverage" | "fidelity" | "write-safety" | "usability";

export interface Finding {
  check: CheckId;
  severity: Severity;
  /** MCP tool name, when the finding concerns a tool. */
  tool?: string;
  /** OpenAPI operation id, when the finding concerns an operation. */
  operation?: string;
  /** JSON path inside the tool input schema, e.g. "body.status". */
  path?: string;
  message: string;
}

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  format?: string;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  description?: string;
  [key: string]: unknown;
};

export interface Param {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required: boolean;
  schema: JsonSchema;
}

export interface Operation {
  id: string;
  method: string;
  path: string;
  summary?: string;
  params: Param[];
  body?: JsonSchema;
  /** Media type the body was read from, e.g. "application/json" or "application/octet-stream". */
  bodyMediaType?: string;
  bodyRequired: boolean;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema: JsonSchema;
  annotations?: ToolAnnotations;
}

export interface Match {
  operation: Operation;
  tool: McpTool;
}
