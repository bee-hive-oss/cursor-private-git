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
    await expect(client.get("/repos/o/r")).rejects.toThrow("(403): nope");
  });
});

describe("tool handlers", () => {
  it("forgejo_list_pull_review_comments includes the comments on code lines", async () => {
    const answers: Record<string, unknown> = {
      "/api/v1/repos/acme/app/pulls/1/reviews": [
        { id: 7, comments_count: 1 },
        { id: 8, comments_count: 0 },
      ],
      "/api/v1/repos/acme/app/pulls/1/reviews/7/comments": [{ path: "a.ts", body: "typo" }],
      "/api/v1/repos/acme/app/issues/1/comments": [],
    };
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: (async (url) => {
        const answer = answers[new URL(String(url)).pathname];
        return new Response(JSON.stringify(answer), { status: answer ? 200 : 404 });
      }) as typeof fetch,
    });
    const out = await registerToolHandlers(client).forgejo_list_pull_review_comments.run({
      owner: "acme",
      repo: "app",
      index: 1,
    });
    expect(out.lineComments).toEqual([{ path: "a.ts", body: "typo" }]);
  });

  it("forgejo_list_issues leaves pull requests out", async () => {
    const fetchImpl = vi.fn(async (_url: string) => new Response("[]", { status: 200 }));
    const client = new ForgejoClient({
      baseUrl: "https://git.example.com",
      token: "t",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await registerToolHandlers(client).forgejo_list_issues.run({ owner: "acme", repo: "app" });
    expect(new URL(fetchImpl.mock.calls[0][0]).searchParams.get("type")).toBe("issues");
  });

  it("forgejo_create_label takes colors with and without #", () => {
    const { schema } = registerToolHandlers({} as ForgejoClient).forgejo_create_label;
    const ok = (color: string) =>
      schema.safeParse({ owner: "acme", repo: "app", name: "bug", color }).success;
    expect(["ff0000", "#ff0000", "#fffff", "zzzzzz"].map(ok)).toEqual([true, true, false, false]);
  });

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