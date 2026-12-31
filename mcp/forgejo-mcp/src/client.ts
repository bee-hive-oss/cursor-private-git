export type ForgejoClientConfig = {
  baseUrl: string;
  token: string;
  accessClientId?: string;
  accessClientSecret?: string;
  fetchImpl?: typeof fetch;
};

export class ForgejoApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: string
  ) {
    super(message);
    this.name = "ForgejoApiError";
  }
}

export class ForgejoClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly accessClientId?: string;
  private readonly accessClientSecret?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: ForgejoClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.token = config.token;
    this.accessClientId = config.accessClientId;
    this.accessClientSecret = config.accessClientSecret;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async send(
    method: string,
    path: string,
    accept: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>
  ): Promise<Response> {
    const url = new URL(`${this.baseUrl}/api/v1${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
      }
    }

    const headers: Record<string, string> = {
      Accept: accept,
      Authorization: `token ${this.token}`,
    };
    if (this.accessClientId && this.accessClientSecret) {
      headers["CF-Access-Client-Id"] = this.accessClientId;
      headers["CF-Access-Client-Secret"] = this.accessClientSecret;
    }

    let payload: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    const init: RequestInit = {
      method,
      headers,
      body: payload,
      // Following a 301 or 302 would turn POST into GET and look like success.
      redirect: "manual",
      // MCP clients give up after 60 seconds, without a reason.
      signal: AbortSignal.timeout(50_000),
    };
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), init);
      // Forgejo sends reads of a renamed repository to its new name. Follow that once, inside the same API only.
      const moved = res.status >= 300 && res.status < 400 && res.headers.get("location");
      const api = new URL(`${this.baseUrl}/api/v1/`).href;
      if (method === "GET" && moved && new URL(moved, url).href.startsWith(api)) {
        res = await this.fetchImpl(new URL(moved, url).href, init);
      }
    } catch (err) {
      // fetch only says "fetch failed" and keeps the reason in cause.
      const reason = ((err as Error).cause ?? err) as NodeJS.ErrnoException;
      throw new Error(
        `Forgejo API ${method} ${path} got no answer: ${reason.message || reason.code}`
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const target = new URL(res.headers.get("location") ?? "", url);
      throw new ForgejoApiError(
        `Forgejo API ${method} ${path} was redirected to ${target.origin}${target.pathname}, nothing was done. Check FORGEJO_URL, the Cloudflare Access policy and the repository name`,
        res.status,
        await res.text()
      );
    }
    if (!res.ok) {
      throw new ForgejoApiError(
        `Forgejo API ${method} ${path} failed`,
        res.status,
        await res.text()
      );
    }
    return res;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>
  ): Promise<T> {
    const res = await this.send(method, path, "application/json", body, query);
    const text = await res.text();
    if (text === "") return undefined as T;
    return JSON.parse(text) as T;
  }

  get<T>(path: string, query?: Record<string, string | number | undefined>) {
    return this.request<T>("GET", path, undefined, query);
  }

  post<T>(path: string, body?: unknown) {
    return this.request<T>("POST", path, body);
  }

  patch<T>(path: string, body?: unknown) {
    return this.request<T>("PATCH", path, body);
  }

  put<T>(path: string, body?: unknown) {
    return this.request<T>("PUT", path, body);
  }

  delete<T>(path: string) {
    return this.request<T>("DELETE", path);
  }

  repoPath(owner: string, repo: string, sub: string) {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${sub}`;
  }

  async getText(
    path: string,
    accept = "text/plain",
    query?: Record<string, string | number | undefined>
  ): Promise<string> {
    return (await this.send("GET", path, accept, undefined, query)).text();
  }

  /** @internal tests */
  getBaseUrl(): string {
    return this.baseUrl;
  }
}