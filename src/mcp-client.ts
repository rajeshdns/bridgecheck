// A minimal, dependency-free MCP client: just enough to initialize and list tools.
// Supports the stdio transport and the Streamable HTTP transport.

import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import type { McpTool } from "./types.ts";

const PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "bridgecheck", version: "0.1.2" };

interface RpcResponse {
  jsonrpc: "2.0";
  id?: number;
  result?: any;
  error?: { code: number; message: string };
}

export interface McpConnection {
  request(method: string, params?: unknown): Promise<any>;
  notify(method: string, params?: unknown): Promise<void>;
  close(): Promise<void>;
}

/** Spawn a server process and talk newline-delimited JSON-RPC over its stdin/stdout. */
export function connectStdio(command: string, timeoutMs = 15000): McpConnection {
  const child: ChildProcess = spawn(command, { shell: true, stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  let exited = false;

  child.on("exit", (code) => {
    exited = true;
    for (const p of pending.values()) p.reject(new Error(`MCP server exited (code ${code})`));
    pending.clear();
  });
  child.on("error", (err) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  });

  createInterface({ input: child.stdout! }).on("line", (line) => {
    if (!line.trim()) return;
    let msg: RpcResponse;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // Ignore non-JSON output (some servers log to stdout).
    }
    if (typeof msg.id !== "number") return;
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(`${msg.error.message} (code ${msg.error.code})`));
    else p.resolve(msg.result);
  });

  const write = (payload: object) => child.stdin!.write(JSON.stringify(payload) + "\n");

  return {
    request(method, params) {
      if (exited) return Promise.reject(new Error("MCP server is not running"));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for "${method}"`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        write({ jsonrpc: "2.0", id, method, params });
      });
    },
    async notify(method, params) {
      write({ jsonrpc: "2.0", method, params });
    },
    async close() {
      if (exited) return;
      child.stdin!.end();
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => (child.kill(), resolve()), 2000);
        child.once("exit", () => (clearTimeout(t), resolve()));
      });
    },
  };
}

/** Parse a Streamable HTTP response, which may be JSON or a server-sent event stream. */
async function readRpcResponse(res: Response, id: number): Promise<RpcResponse> {
  const type = res.headers.get("content-type") ?? "";
  const text = await res.text();
  if (type.includes("text/event-stream")) {
    for (const block of text.split(/\n\n/)) {
      const data = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("\n");
      if (!data) continue;
      const msg = JSON.parse(data);
      if (msg.id === id) return msg;
    }
    throw new Error("No matching response in event stream");
  }
  return JSON.parse(text);
}

/** Talk to a remote MCP server over Streamable HTTP. */
export function connectHttp(url: string, headers: Record<string, string> = {}): McpConnection {
  let sessionId: string | undefined;
  let nextId = 1;
  const send = async (payload: object) => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...headers,
      },
      body: JSON.stringify(payload),
    });
    sessionId = res.headers.get("mcp-session-id") ?? sessionId;
    return res;
  };
  return {
    async request(method, params) {
      const id = nextId++;
      const res = await send({ jsonrpc: "2.0", id, method, params });
      if (!res.ok) throw new Error(`HTTP ${res.status} from MCP server for "${method}"`);
      const msg = await readRpcResponse(res, id);
      if (msg.error) throw new Error(`${msg.error.message} (code ${msg.error.code})`);
      return msg.result;
    },
    async notify(method, params) {
      await send({ jsonrpc: "2.0", method, params });
    },
    async close() {
      if (sessionId) {
        await fetch(url, { method: "DELETE", headers: { "mcp-session-id": sessionId, ...headers } }).catch(
          () => undefined,
        );
      }
    },
  };
}

/** Run the MCP handshake and return every tool the server advertises (following pagination). */
export async function listTools(conn: McpConnection): Promise<{ server: any; tools: McpTool[] }> {
  const init = await conn.request("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: CLIENT_INFO,
  });
  await conn.notify("notifications/initialized");
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  do {
    const page = await conn.request("tools/list", cursor ? { cursor } : {});
    tools.push(...(page.tools ?? []));
    cursor = page.nextCursor;
  } while (cursor);
  return { server: init.serverInfo, tools };
}
