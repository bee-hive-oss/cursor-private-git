#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ForgejoClient } from "./client.js";
import { loadConfigFromEnv } from "./config.js";
import { registerToolHandlers } from "./tools.js";
// MCP clients drop the connection at a message of more than 10 MB, and then every tool is gone.
const MAX_ANSWER = 10_000_000;
async function main() {
    const cfg = loadConfigFromEnv();
    const client = new ForgejoClient(cfg);
    const handlers = registerToolHandlers(client);
    const server = new McpServer({
        name: "forgejo-mcp",
        version: "0.1.0",
    });
    for (const [name, tool] of Object.entries(handlers)) {
        server.registerTool(name, {
            description: `Forgejo: ${name.replace(/^forgejo_/, "").replace(/_/g, " ")}`,
            // Refuse unknown fields. Otherwise labels sent to create_issue vanish and the call looks fine.
            inputSchema: tool.schema.strict(),
        }, async (args) => {
            const parsed = tool.schema.parse(args);
            const result = await tool.run(parsed);
            const text = JSON.stringify(result, null, 2) ??
                "Forgejo answered with nothing. Check whether the change was made.";
            // The message holds the text as JSON once more.
            const size = Buffer.byteLength(JSON.stringify(text));
            if (size > MAX_ANSWER) {
                throw new Error(`The answer is too large for one MCP message (${Math.round(size / 1e6)} MB). Use git to read it.`);
            }
            return {
                content: [
                    {
                        type: "text",
                        text,
                    },
                ],
            };
        });
    }
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});
