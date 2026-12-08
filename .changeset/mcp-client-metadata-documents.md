---
"@fragno-dev/mcp-fragment": patch
---

feat: identify the app to MCP authorization servers by a Client ID Metadata Document, complete each
pending consent with its own client, and bind a configured client secret to its issuer. Breaking:
`oauthClientMetadataUrl` is now required; return null from it when you serve no document, and serve
`mcpOAuthClientMetadataDocument` at the URL it returns otherwise.
