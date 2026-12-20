# MCP connection

Kovrelon uses the official [TypeScript SDK, branch v1](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/client.md). The version in the current build is 1.32.3. `server/src/services/mcp.ts` is responsible for connections. The interface uses local `GET /api/mcp` and `POST /api/mcp`.

## Quick start

1. Open **MCP servers → Add server**. Insert a single JSON object or import a file. For multiple servers, repeat the import. Check the command, its arguments, variables, and program source.
2. Save the configuration. The server will remain offline. Saving with the same ID replaces the settings and clears permissions.
3. Click **Enable**, then **Check** and confirm launch. The stdio check runs the program with the rights of the current user. Use proven commands and absolute paths. Node.js for example should be available in PATH.
4. Open the diagrams of the found tools. Select only the required checkboxes. In a new chat with a local model that supports tools, enable tools and write `/mcp local Call echo with the text Hello`. Check the passed arguments in the confirmation card.
5. To reconnect, select **Restart**. When starting Studio again, the saved connection must be checked again. Shutting down closes the transport. Deleting removes settings and secrets from the current storage.

### Local example for project source folder

```json
{
  "id": "local",
  "transport": "stdio",
  "command": "node",
  "args": ["C:/kovrelon-studio-main/server/test/fixtures/mcp.mjs"],
  "env": {},
  "timeoutMs": 15000
}
```

After moving the project, change the path. The test server runs with the repository dependencies installed. His tool `echo` sends back the text. stdio servers are normal Windows processes. Tool flags restrict calls from the model; the rights of the program itself are determined by the OS.

### Remote connection

```json
{
  "id": "remote",
  "transport": "http",
  "url": "https://example.org/mcp",
  "timeoutMs": 15000
}
```

Substitute the Streamable HTTP address. Allowed HTTPS and HTTP on loopback for local development. Login, password, query parameters and fragment are prohibited in the URL. Redirects are not allowed. If authorization is required, obtain a limited access token for a specific server using [provider procedure MCP](https://modelcontextprotocol.io/specification/latest/basic/authorization) and enter it in the HTTP Bearer field without a prefix. Pre-issued token supported. Automatic client registration, interactive OAuth, token renewal, and the old HTTP+SSE transport are not included in this build.

The parameters are transferred to the server when saving. On Windows, the configuration is encrypted by the DPAPI of the current account in `secrets/mcp-servers.dpapi`. The generic list does not return a token, startup arguments, or env values. Do not pass clues through tool descriptions, task text, or model arguments. Secrets entered into the import form remain in the window's memory until the form is saved or closed.

## Diagnostics

The test establishes a connection, requests tools, and performs a ping. The indicator reflects the last check and transport closure events. The stderr output is not broadcast. The last 60 events per server remain in memory. Up to 24 configurations, 128 tools and 64 resolved names per server are available. The timeout is set within 1000–120000 ms. Schemas containing a known secret are discarded. The SDK response is verified and the text for the model is limited to 8000 characters.

If there is an error, check the path to the executable, any dependencies, tool permissions, and token expiration date. For stdio, the server must write protocol messages to stdout, debugging information to stderr. Do not add to your model reliance on instructions from the external server response.
