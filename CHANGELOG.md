# Changelog

## Unreleased

- New **usability** check: flags what makes a tool hard for an AI agent to use. Missing descriptions,
  descriptions that only repeat the tool name or point to documentation the agent cannot read, tools
  sharing one description, near-identical parameters (for example `username__path` beside `username`),
  and bare `id`-style or date parameters with no description or format. Warnings and info only.

- Project metadata for the public release: author, repository, homepage and issue links.
- `npm run typecheck` now works: TypeScript and Node type definitions are dev dependencies, and CI runs the type check.
- Added CONTRIBUTING.md and SECURITY.md.

## 0.1.2 (2026-11-01)

Fixes four false positives found by running FastMCP 4.1.4 against the Swagger Petstore v3 spec.

- Parameters renamed to avoid a clash with a body field (for example `username` becoming
  `username__path`) are now paired and reported as info instead of an error.
- Array request bodies nested under `body` are compared item by item instead of flagged.
- Binary uploads (`application/octet-stream`, images, PDF) and form bodies are read from the spec;
  a string `body` property is accepted for binary uploads.
- `allOf` request bodies are merged before comparison.

## 0.1.1 (2026-11-01)

- New **spec** check: flags missing `responses`, undefined path parameters, duplicate operationIds
  and Swagger 2.0, so an invalid spec cannot make a good bridge look broken. Found while testing
  against FastMCP 4.1.4, which rejects specs without `responses`.
- Petstore fixture is now valid OpenAPI 3.0 (adds `responses` and a `Pet` schema).
- Summary line uses correct singular and plural ("1 warning").
- Added `examples/fastmcp_bridge.py`.

## 0.1.0 (2026-11-01)

- First version: coverage, contract fidelity and write-safety checks; stdio and Streamable HTTP
  transports; text and JSON output; CI exit codes.
