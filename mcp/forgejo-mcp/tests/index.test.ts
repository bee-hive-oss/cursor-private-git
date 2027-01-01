import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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

it("stays connected after an answer that is too large, and names an empty one", async () => {
  const forgejo = createServer((req, res) => {
    res.end(req.url?.endsWith("/1.diff") ? "+line\n".repeat(2_000_000) : "");
  });
  await new Promise<void>((resolve) => forgejo.listen(0, "127.0.0.1", resolve));
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      env: {
        FORGEJO_URL: `http://127.0.0.1:${(forgejo.address() as AddressInfo).port}`,
        FORGEJO_TOKEN: "t",
      },
    })
  );
  try {
    const where = { owner: "o", repo: "r", index: 1 };
    const diff = await client.callTool({ name: "forgejo_pull_request_diff", arguments: where });
    expect(diff.isError).toBe(true);
    expect(JSON.stringify(diff.content)).toContain("too large");
    const issue = await client.callTool({ name: "forgejo_get_issue", arguments: where });
    expect(JSON.stringify(issue.content)).toContain("answered with nothing");
  } finally {
    await client.close();
    forgejo.close();
  }
});
