#!/usr/bin/env node
// Bridgecheck CLI.

import { parseArgs } from "node:util";
import { exitCode, formatJson, formatText } from "./report.ts";
import { run } from "./run.ts";
import type { Severity } from "./types.ts";

const HELP = `bridgecheck: check that an API-to-MCP bridge is faithful to the API it wraps

Usage:
  bridgecheck --spec <openapi.json|yaml> --stdio "<server command>"
  bridgecheck --spec <openapi.json|yaml> --url <https://host/mcp> [--header "Authorization: Bearer ..."]

Options:
  --spec <file>       OpenAPI 3.x document the bridge was generated from
  --stdio <command>   Start the MCP server locally and talk to it over stdio
  --url <url>         Connect to a remote MCP server over Streamable HTTP
  --header <h>        Extra HTTP header for --url (repeatable), e.g. "Authorization: Bearer x"
  --format <f>        text (default) or json
  --fail-on <level>   error (default), warning, info or never
  --no-color          Plain text output
  -h, --help          Show this help

Exit codes: 0 no findings at or above --fail-on, 1 findings found, 2 could not run.`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      spec: { type: "string" },
      stdio: { type: "string" },
      url: { type: "string" },
      header: { type: "string", multiple: true },
      format: { type: "string", default: "text" },
      "fail-on": { type: "string", default: "error" },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help || !values.spec) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  const failOn = values["fail-on"] as Severity | "never";
  if (!["error", "warning", "info", "never"].includes(failOn)) throw new Error(`Unknown --fail-on value: ${failOn}`);

  const headers = Object.fromEntries(
    (values.header ?? []).map((h) => {
      const i = h.indexOf(":");
      if (i < 1) throw new Error(`Bad --header "${h}"; expected "Name: value".`);
      return [h.slice(0, i).trim(), h.slice(i + 1).trim()];
    }),
  );

  const result = await run({ spec: values.spec, stdio: values.stdio, url: values.url, headers });
  const color = !values["no-color"] && process.stdout.isTTY === true && !process.env.NO_COLOR;
  console.log(values.format === "json" ? formatJson(result) : formatText(result, color));
  return exitCode(result.findings, failOn);
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`bridgecheck: ${err instanceof Error ? err.message : err}`);
    process.exit(2);
  },
);
