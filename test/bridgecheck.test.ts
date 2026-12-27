import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkFidelity } from "../src/checks/fidelity.ts";
import { checkWriteSafety } from "../src/checks/write-safety.ts";
import { checkSpecValidity } from "../src/checks/spec-validity.ts";
import { checkUsability } from "../src/checks/usability.ts";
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
    "info|usability|petstore_createPet|",
    "info|usability|petstore_deletePet|",
    "info|usability|petstore_getPetById|",
    "info|usability|petstore_listPets|",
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
                description: "Fetch one pet by its numeric id, including its status and tags.",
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

// Regression tests for false positives found running FastMCP 4.1.4 against Swagger Petstore v3.

const userSchema = {
  type: "object",
  properties: { username: { type: "string" }, email: { type: "string" } },
};

test("petstore v3: a path parameter renamed to avoid a body-field clash is info, not an error", () => {
  const op = {
    id: "updateUser",
    method: "PUT",
    path: "/user/{username}",
    params: [{ name: "username", in: "path" as const, required: true, schema: { type: "string" } }],
    body: userSchema,
    bodyMediaType: "application/json",
    bodyRequired: false,
  };
  const tool = {
    name: "updateUser",
    inputSchema: {
      type: "object",
      required: ["username__path"],
      properties: { username__path: { type: "string" }, username: { type: "string" }, email: { type: "string" } },
    },
  };
  const f = checkFidelity({ operation: op, tool });
  assert.deepEqual(f.map((x) => `${x.severity}|${x.path}`), ["info|username__path"]);
});

test("petstore v3: an array request body nested under 'body' is compared, not flagged", () => {
  const op = {
    id: "createUsersWithListInput",
    method: "POST",
    path: "/user/createWithList",
    params: [],
    body: { type: "array", items: userSchema },
    bodyMediaType: "application/json",
    bodyRequired: false,
  };
  const good = { name: op.id, inputSchema: { type: "object", properties: { body: { type: "array", items: userSchema } } } };
  assert.deepEqual(checkFidelity({ operation: op, tool: good }), []);

  const bad = { name: op.id, inputSchema: { type: "object", properties: { body: { type: "array", items: { type: "string" } } } } };
  assert.deepEqual(checkFidelity({ operation: op, tool: bad }).map((x) => `${x.severity}|${x.path}`), ["error|body[]"]);
});

test("petstore v3: a binary upload body is read from the spec and accepted as a string 'body'", async () => {
  const doc = {
    openapi: "3.0.3",
    info: { title: "t", version: "1" },
    paths: {
      "/pet/{petId}/uploadImage": {
        post: {
          operationId: "uploadFile",
          parameters: [{ name: "petId", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: { content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
          responses: { "200": { description: "ok" } },
        },
      },
    },
  };
  const [op] = extractOperations(doc);
  assert.equal(op.bodyMediaType, "application/octet-stream");
  const tool = {
    name: "uploadFile",
    inputSchema: { type: "object", required: ["petId"], properties: { petId: { type: "integer" }, body: { type: "string" } } },
  };
  assert.deepEqual(checkFidelity({ operation: op, tool }), []);

  const missing = { name: "uploadFile", inputSchema: { type: "object", required: ["petId"], properties: { petId: { type: "integer" } } } };
  assert.match(checkFidelity({ operation: op, tool: missing })[0].message, /binary request body/);
});

test("allOf request bodies are merged before comparison", async () => {
  const doc = {
    openapi: "3.0.3",
    info: { title: "t", version: "1" },
    paths: {
      "/things": {
        post: {
          operationId: "createThing",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  allOf: [
                    { type: "object", required: ["id"], properties: { id: { type: "integer" } } },
                    { type: "object", properties: { label: { type: "string" } } },
                  ],
                },
              },
            },
          },
          responses: { "201": { description: "ok" } },
        },
      },
    },
  };
  const [op] = extractOperations(doc);
  const tool = {
    name: "createThing",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "integer" }, label: { type: "string" } } },
  };
  assert.deepEqual(checkFidelity({ operation: op, tool }), []);
});

// ---------- usability ----------

const obj = (properties: Record<string, any>, required: string[] = []): any => ({ type: "object", properties, required });
const usability = (tools: object[]) => checkUsability(tools as never).map((f) => `${f.severity}|${f.tool}|${f.path ?? ""}`);

test("usability: a well-described tool produces no findings", () => {
  const tool = {
    name: "find_overdue_invoices",
    description: "Count and summarise a customer's unpaid invoices past their due date. Read-only.",
    inputSchema: obj({
      customer_id: { type: "string", description: "10-digit ERP customer number; call find_customer first" },
      since: { type: "string", format: "date" },
      status: { type: "string", enum: ["overdue", "disputed"] },
    }),
  };
  assert.deepEqual(usability([tool]), []);
});

test("usability: a missing description is a warning", () => {
  assert.deepEqual(usability([{ name: "getOrder", inputSchema: obj({}) }]), ["warning|getOrder|"]);
});

test("usability: a description that only repeats the name is info", () => {
  const f = checkUsability([{ name: "petstore_getPetById", description: "Get pet by ID", inputSchema: obj({}) }]);
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, "info");
  assert.match(f[0].message, /only repeats the tool name/);
});

test("usability: a description that points to documentation is a warning", () => {
  const tool = { name: "searchCustomers", description: "Search customers. See integration guide section 4.2.", inputSchema: obj({}) };
  assert.deepEqual(usability([tool]), ["warning|searchCustomers|"]);
});

test("usability: tools sharing one description are both flagged", () => {
  const a = { name: "createOrder", description: "Order operation", inputSchema: obj({}) };
  const b = { name: "cancelOrder", description: "Order operation", inputSchema: obj({}) };
  assert.deepEqual(usability([a, b]).sort(), ["warning|cancelOrder|", "warning|createOrder|"]);
});

test("usability: petstore v3 username__path next to body.username is a warning", () => {
  const tool = {
    name: "updateUser",
    description: "Replace a user's profile, looked up by their current username.",
    inputSchema: obj(
      { username__path: { type: "string" }, body: obj({ username: { type: "string" }, email: { type: "string" } }) },
      ["username__path"],
    ),
  };
  assert.deepEqual(usability([tool]), ["warning|updateUser|username__path"]);
});

test("usability: a renamed parameter with no twin is not flagged", () => {
  const tool = { name: "getUser", description: "Fetch one user's public profile.", inputSchema: obj({ username__path: { type: "string" } }) };
  assert.deepEqual(usability([tool]), []);
});

test("usability: a bare 'id' is flagged until it is described", () => {
  const vague = { name: "getCustomer", description: "Fetch one customer record from the CRM.", inputSchema: obj({ id: { type: "string" } }) };
  assert.deepEqual(usability([vague]), ["info|getCustomer|id"]);
  const clear = { ...vague, inputSchema: obj({ id: { type: "string", description: "CRM account number, e.g. ACC-104233" } }) };
  assert.deepEqual(usability([clear]), []);
});

test("usability: a date-like string with no format is info", () => {
  const tool = {
    name: "listPayments",
    description: "List payments received in a period, newest first.",
    inputSchema: obj({ fromDate: { type: "string" }, until: { type: "string", format: "date-time" }, limit: { type: "integer" } }),
  };
  assert.deepEqual(usability([tool]), ["info|listPayments|fromDate"]);
});
