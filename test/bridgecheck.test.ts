import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkFidelity } from "../src/checks/fidelity.ts";
import { checkWriteSafety } from "../src/checks/write-safety.ts";
import { checkSpecValidity } from "../src/checks/spec-validity.ts";
import { exitCode, formatText } from "../src/report.ts";
import { run } from "../src/run.ts";
import { extractOperations, loadSpec } from "../src/spec.ts";
import type { Finding } from "../src/types.ts";

const SPEC = "fixtures/petstore.json";
const key = (f: Finding) => `${f.severity}|${f.check}|${f.tool ?? f.operation}|${f.path ?? ""}`;

test("finds every drift planted in the demo bridge, and nothing else", async () => {
  const r = await run({ spec: SPEC, stdio: "node fixtures/drifted-server.ts" });
  assert.equal(r.operations, 6);
  assert.equal(r.tools, 6);
  assert.equal(r.matched, 5);
  assert.deepEqual(r.findings.map(key).sort(), [
    "error|fidelity|petstore_createPet|name",
    "error|fidelity|petstore_listPets|limit",
    "error|write-safety|petstore_deletePet|",
    "error|write-safety|petstore_updatePet|",
    "info|coverage|placeOrder|",
    "info|write-safety|petstore_listPets|",
    "warning|coverage|petstore_adminReset|",
    "warning|fidelity|petstore_createPet|ownerEmail",
    "warning|fidelity|petstore_listPets|status",
  ]);
  assert.equal(exitCode(r.findings, "error"), 1);
  assert.equal(exitCode(r.findings, "never"), 0);
});

test("a faithful tool produces no findings", async () => {
  const op = extractOperations(await loadSpec(SPEC)).find((o) => o.id === "getPetById")!;
  const tool = {
    name: "getPetById",
    inputSchema: { type: "object", properties: { petId: { type: "integer" } }, required: ["petId"] },
    annotations: { readOnlyHint: true },
  };
  assert.deepEqual([...checkFidelity({ operation: op, tool }), ...checkWriteSafety({ operation: op, tool })], []);
});

test("nested body: enum widened beyond the API is an error", async () => {
  const op = extractOperations(await loadSpec(SPEC)).find((o) => o.id === "updatePet")!;
  const tool = {
    name: "updatePet",
    inputSchema: {
      type: "object",
      required: ["petId", "body"],
      properties: {
        petId: { type: "integer" },
        body: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string", maxLength: 64 },
            tag: { type: "string" },
            status: { type: "string", enum: ["available", "pending", "sold", "deleted"] },
          },
        },
      },
    },
  };
  const f = checkFidelity({ operation: op, tool });
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, "error");
  assert.equal(f[0].path, "body.status");
});

test("works over Streamable HTTP with a session id and an event-stream response", async () => {
  let sessionSeen = false;
  const server = createServer(async (req, res) => {
    if (req.method === "DELETE") return res.writeHead(200).end();
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const msg = JSON.parse(raw);
    if (msg.method !== "initialize" && req.headers["mcp-session-id"] === "s-1") sessionSeen = true;
    if (msg.id === undefined) return res.writeHead(202).end();
    const result =
      msg.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "http-bridge" } }
        : {
            tools: [
              {
                name: "getPetById",
                inputSchema: { type: "object", properties: { petId: { type: "integer" } }, required: ["petId"] },
                annotations: { readOnlyHint: true },
              },
            ],
          };
    res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "s-1" });
    res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const r = await run({ spec: SPEC, url: `http://127.0.0.1:${port}/mcp` });
    assert.equal(r.server?.name, "http-bridge");
    assert.equal(r.matched, 1);
    assert.ok(sessionSeen, "client should send the session id back");
    assert.ok(r.findings.every((f) => f.check === "coverage"), "only unexposed operations should be reported");
  } finally {
    server.close();
  }
});

test("spec validity: the Petstore fixture is clean", async () => {
  assert.deepEqual(checkSpecValidity(await loadSpec(SPEC)), []);
});

test("spec validity: flags missing responses, undefined path params and duplicate ids", () => {
  const doc = {
    openapi: "3.0.3",
    info: { title: "Broken", version: "1" },
    paths: {
      "/orders/{orderId}": {
        get: { operationId: "getOrder" },
        delete: { operationId: "getOrder", responses: { "204": { description: "gone" } } },
      },
      "/health": { get: { responses: { "200": { description: "ok" } } } },
    },
  };
  const f = checkSpecValidity(doc).map((x) => `${x.severity}|${x.operation ?? ""}|${x.path ?? ""}`).sort();
  assert.deepEqual(f, [
    "error|getOrder|",
    "info||",
    "warning|getOrder|",
    "warning|getOrder|orderId",
    "warning|getOrder|orderId",
  ]);
});

test("spec validity: Swagger 2.0 is rejected with a clear message", () => {
  const f = checkSpecValidity({ swagger: "2.0", paths: {} });
  assert.equal(f.length, 1);
  assert.match(f[0].message, /Swagger 2\.0 is not supported/);
});

test("summary line uses singular and plural correctly", () => {
  const one = (severity: Finding["severity"]): Finding => ({ check: "coverage", severity, message: "x" });
  const text = formatText(
    { operations: 1, tools: 1, matched: 1, findings: [one("error"), one("warning"), one("warning"), one("info")] },
    false,
  );
  assert.match(text, /1 error, 2 warnings, 1 info$/);
});
