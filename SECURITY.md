# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues.

Use GitHub's private vulnerability reporting for this repository (the **Security** tab, then **Report a vulnerability**), or email rajesh@drajeshkumar.com with:

- a description of the problem and its impact
- steps to reproduce it
- the Bridgecheck version you used

You can expect a first reply within 7 days.

## Scope

Bridgecheck only reads tool definitions (`initialize` and `tools/list`) and never calls a tool. Reports are most useful if they concern:

- a way a malicious MCP server or spec could make Bridgecheck run code or read files it should not
- credentials passed with `--header` being leaked in output or logs
- a check that misses a real safety problem it claims to cover

## Supported versions

Only the latest release receives fixes.
