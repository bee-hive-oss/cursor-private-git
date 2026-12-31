import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { ForgejoClient, ForgejoApiError } from "../src/client.js";
import { registerToolHandlers } from "../src/tools.js";

function mockFetch(routes: Record<string, { status: number; body: string }>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const key = `${init?.method ?? "GET"} ${u.pathname}${u.search}`;
    const hit = Object.entries(routes).find(([k]) => key.startsWith(k.split(" ")[0]) && u.pathname.includes(k.split(" ")[1]?.replace(/\?.*$/, "") ?? ""));
    const route = routes[key] ?? hit?.[1];
    if (!route) {
      return new Response("not found", { status: 404 });
    }
    return new Response(route.body, {
      status: route.status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

describe("ForgejoClient", () => {
  it("sends auth and CF Access headers", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "pat-test",
      accessClientId: "cid",
      accessClientSecret: "csec",
      fetchImpl,
    });
    await client.get("/version");
    const [, init] = fetchImpl.mock.calls[0];
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("token pat-test");
    expect(headers["CF-Access-Client-Id"]).toBe("cid");
    expect(headers["CF-Access-Client-Secret"]).toBe("csec");
  });

  it("throws ForgejoApiError on failure", async () => {
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: async () => new Response("nope", { status: 403 }),
    });
    await expect(client.get("/repos/o/r")).rejects.toBeInstanceOf(ForgejoApiError);
  });
});

describe("wrong address or unreachable server", () => {
  it("reports a redirect instead of following it", async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      if (req.url?.startsWith("/new")) return res.end("[]");
      res.writeHead(301, { Location: `/new${req.url}?meta=x` }).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const tools = registerToolHandlers(
      new ForgejoClient({ baseUrl: `http://127.0.0.1:${port}`, token: "t" })
    );
    const repo = { owner: "acme", repo: "app" };
    await expect(tools.forgejo_create_issue.run({ ...repo, title: "Bug" })).rejects.toThrow(
      "/new/api/v1/repos/acme/app/issues, nothing was done"
    );
    await expect(tools.forgejo_pull_request_diff.run({ ...repo, index: 1 })).rejects.toThrow(
      "redirected"
    );
    expect(seen).toEqual([
      "POST /api/v1/repos/acme/app/issues",
      "GET /api/v1/repos/acme/app/pulls/1.diff",
    ]);
    server.close();
  });

  it("follows a renamed repository once, for reads on the same server only", async () => {
    let location = "/api/v1/repos/acme/new/issues/7";
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes("/new/")
        ? new Response('{"number":7}', { status: 200 })
        : new Response(null, { status: 301, headers: { Location: location } })
    );
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const old = "/repos/acme/old/issues/7";
    expect(await client.get(old)).toEqual({ number: 7 });
    await expect(client.patch(old, {})).rejects.toThrow("redirected");
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    for (location of [
      "http://git.example.com/api/v1/repos/acme/new/issues/7",
      "https://git.example.com:8443/api/v1/repos/acme/new/issues/7",
      "https://git.example.com.example.net/api/v1/repos/acme/new/issues/7",
      "/user/login?redirect_to=/new/",
    ]) {
      fetchImpl.mockClear();
      await expect(client.get(old)).rejects.toThrow("redirected");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }

    location = `/api/v1${old}`;
    fetchImpl.mockClear();
    await expect(client.get(old)).rejects.toThrow("redirected");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("says why the server gave no answer", async () => {
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: async () => {
        throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
      },
    });
    await expect(client.get("/version")).rejects.toThrow("got no answer: connect ECONNREFUSED");
  });
});

describe("tool handlers", () => {
  it("forgejo_list_pull_requests hits API path", async () => {
    const fetchImpl = mockFetch({
      "GET /api/v1/repos/acme/app/pulls": {
        status: 200,
        body: JSON.stringify([{ id: 1, title: "pr" }]),
      },
    });
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl,
    });
    const tools = registerToolHandlers(client);
    const out = await tools.forgejo_list_pull_requests.run({
      owner: "acme",
      repo: "app",
    });
    expect(out).toEqual([{ id: 1, title: "pr" }]);
  });

  it("forgejo_create_issue posts body", async () => {
    const fetchImpl = vi.fn(async (_url, init) => {
      expect(init?.method).toBe("POST");
      const body = JSON.parse(String(init?.body));
      expect(body.title).toBe("Bug");
      return new Response(JSON.stringify({ number: 3 }), { status: 201 });
    });
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: fetchImpl as typeof fetch,
    });
    const tools = registerToolHandlers(client);
    const out = await tools.forgejo_create_issue.run({
      owner: "acme",
      repo: "app",
      title: "Bug",
    });
    expect(out).toEqual({ number: 3 });
  });
});