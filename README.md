# Bridgecheck

**Is your API still your API after it becomes MCP tools?**

Every API platform can now expose existing APIs to AI agents as MCP tools: MuleSoft, Kong, Azure API
Management, and dozens of open-source OpenAPI-to-MCP converters. Bridgecheck is a vendor-neutral
tester for those bridges. Point it at the OpenAPI spec and the MCP server the bridge produced, and it
tells you what the bridge changed, what it broke, and which safety signals it dropped.

```
$ bridgecheck --spec petstore.json --stdio "node drifted-server.ts"

Bridgecheck: drifted-petstore-bridge 0.0.1
6 API operations, 6 tools, 5 matched

petstore_createPet
  ERROR [fidelity] name: Required by the API but optional in the tool; the agent may omit it and the call will fail.
  WARN  [fidelity] ownerEmail: Tool exposes a field the API does not define; it may be ignored, rejected or misused.

petstore_deletePet
  ERROR [write-safety] DELETE is marked destructiveHint: false; clients may run it without approval.

petstore_listPets
  ERROR [fidelity] limit: Type changed: API expects integer, tool declares string.
  WARN  [fidelity] status: Tool cannot express valid API values: "sold".
  INFO  [write-safety] GET is not marked readOnlyHint: true; clients cannot safely auto-approve this read.

petstore_updatePet
  ERROR [write-safety] PUT changes data but the tool is marked readOnlyHint: true; clients may run it without approval.

petstore_adminReset
  WARN  [coverage] Tool has no matching operation in the API spec. Check what it calls and who approved it.

(operation placeOrder)
  INFO  [coverage] POST /store/order is not exposed as a tool (fine if intentional).

4 errors, 3 warnings, 2 info
```

## Quick start

Requires Node.js 22.18 or later. No dependencies to install.

```bash
git clone https://github.com/rajeshdns/bridgecheck.git && cd bridgecheck
npm run demo        # runs against the bundled drifted Petstore bridge
npm test
```

Check your own bridge:

```bash
# A local MCP server started over stdio
node src/cli.ts --spec openapi.json --stdio "npx some-openapi-mcp-bridge --spec openapi.json"

# A remote MCP endpoint (gateway, cloud bridge) over Streamable HTTP
node src/cli.ts --spec openapi.json --url https://gateway.example.com/mcp \
  --header "Authorization: Bearer $TOKEN"
```

YAML specs work too once the optional `yaml` package is installed (`npm install yaml`).

## What it checks (v0.1)

| Check | Finds |
| --- | --- |
| **spec** | Problems in the spec itself that would make a good bridge look broken: missing `responses`, undefined path parameters, duplicate operationIds, Swagger 2.0 |
| **coverage** | Operations the bridge did not expose; tools with no operation behind them |
| **fidelity** | Type changes, lost or added required fields, enum values added or dropped, missing or invented fields, dropped constraints. Works whether the bridge flattens the request body or nests it under `body` |
| **write-safety** | Writes labelled read-only, DELETEs labelled non-destructive or unlabelled, reads that clients cannot auto-approve |

Tools are matched to operations by `operationId` (allowing a server prefix such as `petstore_`) or by
method and path.

**Severities:** `error` means agent calls will fail or a write can bypass human approval. `warning`
means a real gap worth fixing. `info` is advisory.

## CI

```yaml
- name: Check MCP bridge fidelity
  run: node bridgecheck/src/cli.ts --spec openapi.json --stdio "node dist/mcp-server.js" --fail-on error
```

Exit codes: `0` nothing at or above `--fail-on`, `1` findings, `2` could not run. Use
`--format json` for machine-readable output.

## Roadmap

- **v0.2** Governance parity: probe whether auth scopes, rate limits and data rules survive the bridge.
  Agent usability: score tool names and descriptions for how well an LLM can choose them.
  SARIF output for the GitHub Security tab.
- **v0.3** AsyncAPI support for event-driven bridges. Evidence export for EU AI Act Articles 12, 14
  and 15 (record-keeping, human oversight, robustness).
- **Benchmark** A public, reproducible comparison of how faithfully popular bridges translate the
  same APIs.

## Design notes

- **Zero runtime dependencies.** Runs on Node's built-in TypeScript support and ships a minimal MCP
  client (initialize + `tools/list`, stdio and Streamable HTTP). It only reads tool definitions and
  never calls a tool, so it is safe to point at production endpoints.
- **Vendor-neutral.** No bridge or gateway gets special treatment; vendor-specific behaviour belongs
  in fixtures and benchmark results, not in the checks.

## Contributing and security

Bug reports, false positives and new bridge fixtures are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
To report a security problem privately, see [SECURITY.md](SECURITY.md).

## Authorship

Designed and maintained by Rajesh Kumar. Developed with AI assistance (Claude); every change is
reviewed, tested and owned by the maintainer.

## Licence

Apache-2.0.
