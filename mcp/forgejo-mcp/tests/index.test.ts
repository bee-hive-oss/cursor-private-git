import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it } from "vitest";

it("refuses arguments a tool does not know, before it calls Forgejo", async () => {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      // Nothing listens on port 1, so a call that gets through fails with another message.
      env: { FORGEJO_URL: "http://127.0.0.1:1", FORGEJO_TOKEN: "t" },
    })
  );
  try {
    const answer = await client.callTool({
      name: "forgejo_create_issue",
      arguments: { owner: "o", repo: "r", title: "x", labels: ["bug"] },
    });
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toContain("'labels'");
  } finally {
    await client.close();
  }
});
