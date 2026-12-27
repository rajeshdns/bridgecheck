# Contributing to Bridgecheck

Thanks for helping make API-to-MCP bridges safer to use.

## Reporting a problem

Open an issue with:

- the bridge or gateway you tested, and its version
- the OpenAPI spec, or the smallest part of it that shows the problem
- the Bridgecheck command you ran and its output (`--format json` is most useful)
- what you expected instead

False positives are bugs too. If Bridgecheck flags something that is correct, please report it.

Never include real credentials, tokens or private API specs in an issue. Trim or anonymise them first.

## Working on the code

Requires Node.js 22.18 or later.

```bash
npm install          # dev tools only: TypeScript and Node type definitions
npm test             # unit tests
npm run typecheck    # type check
npm run demo         # runs against the bundled drifted Petstore bridge (exits 1 by design)
```

Bridgecheck has no runtime dependencies. Please keep it that way unless a change clearly needs one.

## Pull requests

- Keep each pull request to one change, with a test that fails without it.
- Keep checks vendor-neutral. Vendor-specific behaviour belongs in fixtures, not in the checks.
- Add a line to the "Unreleased" section of CHANGELOG.md.
