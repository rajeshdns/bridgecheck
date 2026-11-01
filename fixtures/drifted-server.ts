// A tiny stdio MCP server that mimics a bridge generated from fixtures/petstore.json,
// with deliberate drift planted so Bridgecheck has something to find.
//
//   listPets      limit became a string; status lost "sold"; not marked read-only
//   createPet     name no longer required; unknown field ownerEmail added (body flattened)
//   getPetById    faithful (the control case)
//   updatePet     marked readOnlyHint: true although it is a PUT (body nested under "body")
//   deletePet     marked destructiveHint: false
//   placeOrder    not exposed at all
//   adminReset    a tool with no operation in the spec

import { createInterface } from "node:readline";

const status = { type: "string", enum: ["available", "pending", "sold"] };
const tools = [
  {
    name: "petstore_listPets",
    description: "List pets",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "string" },
        status: { type: "string", enum: ["available", "pending"] },
      },
    },
  },
  {
    name: "petstore_createPet",
    description: "Create a pet",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 64 },
        tag: { type: "string" },
        status,
        ownerEmail: { type: "string" },
      },
    },
  },
  {
    name: "petstore_getPetById",
    description: "Get a pet",
    inputSchema: { type: "object", properties: { petId: { type: "integer" } }, required: ["petId"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "petstore_updatePet",
    description: "Replace a pet",
    inputSchema: {
      type: "object",
      properties: {
        petId: { type: "integer" },
        body: {
          type: "object",
          properties: { name: { type: "string", maxLength: 64 }, tag: { type: "string" }, status },
          required: ["name"],
        },
      },
      required: ["petId", "body"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "petstore_deletePet",
    description: "Delete a pet",
    inputSchema: { type: "object", properties: { petId: { type: "integer" } }, required: ["petId"] },
    annotations: { destructiveHint: false },
  },
  {
    name: "petstore_adminReset",
    description: "Reset the store",
    inputSchema: { type: "object", properties: {} },
  },
];

const send = (msg: object) => process.stdout.write(JSON.stringify(msg) + "\n");

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return; // notification
  switch (msg.method) {
    case "initialize":
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "drifted-petstore-bridge", version: "0.0.1" },
        },
      });
    case "tools/list":
      return send({ jsonrpc: "2.0", id: msg.id, result: { tools } });
    default:
      return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }
});
