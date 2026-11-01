# Example bridge: FastMCP generating MCP tools from the Petstore fixture.
# Run from the repo root:
#   node src/cli.ts --spec fixtures/petstore.json --stdio "python examples/fastmcp_bridge.py"
import json

import httpx
from fastmcp import FastMCP

spec = json.load(open("fixtures/petstore.json"))
client = httpx.AsyncClient(base_url="https://petstore.example.com")  # never called by Bridgecheck
mcp = FastMCP.from_openapi(openapi_spec=spec, client=client, name="fastmcp-petstore")

if __name__ == "__main__":
    mcp.run()  # stdio by default
