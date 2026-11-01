# Changelog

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
