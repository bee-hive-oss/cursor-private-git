export class ForgejoApiError extends Error {
    status;
    body;
    constructor(message, status, body) {
        super(message);
        this.status = status;
        this.body = body;
        this.name = "ForgejoApiError";
    }
}
export class ForgejoClient {
    baseUrl;
    token;
    accessClientId;
    accessClientSecret;
    fetchImpl;
    constructor(config) {
        this.baseUrl = config.baseUrl.replace(/\/$/, "");
        this.token = config.token;
        this.accessClientId = config.accessClientId;
        this.accessClientSecret = config.accessClientSecret;
        this.fetchImpl = config.fetchImpl ?? fetch;
    }
    async send(method, path, accept, body, query) {
        const url = new URL(`${this.baseUrl}/api/v1${path}`);
        if (query) {
            for (const [k, v] of Object.entries(query)) {
                if (v !== undefined && v !== "")
                    url.searchParams.set(k, String(v));
            }
        }
        const headers = {
            Accept: accept,
            Authorization: `token ${this.token}`,
        };
        if (this.accessClientId && this.accessClientSecret) {
            headers["CF-Access-Client-Id"] = this.accessClientId;
            headers["CF-Access-Client-Secret"] = this.accessClientSecret;
        }
        let payload;
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
            payload = JSON.stringify(body);
        }
        const init = {
            method,
            headers,
            body: payload,
            // Following a 301 or 302 would turn POST into GET and look like success.
            redirect: "manual",
            // MCP clients give up after 60 seconds, without a reason.
            signal: AbortSignal.timeout(50_000),
        };
        let res;
        try {
            res = await this.fetchImpl(url.toString(), init);
            // Forgejo sends reads of a renamed repository to its new name. Follow that once, inside the same API only.
            const moved = res.status >= 300 && res.status < 400 && res.headers.get("location");
            const api = new URL(`${this.baseUrl}/api/v1/`).href;
            if (method === "GET" && moved && new URL(moved, url).href.startsWith(api)) {
                res = await this.fetchImpl(new URL(moved, url).href, init);
            }
        }
        catch (err) {
            // fetch only says "fetch failed" and keeps the reason in cause.
            const reason = (err.cause ?? err);
            throw new Error(`Forgejo API ${method} ${path} got no answer: ${reason.message || reason.code}`);
        }
        if (res.status >= 300 && res.status < 400) {
            const target = new URL(res.headers.get("location") ?? "", url);
            throw new ForgejoApiError(`Forgejo API ${method} ${path} was redirected to ${target.origin}${target.pathname}, nothing was done. Check FORGEJO_URL, the Cloudflare Access policy and the repository name`, res.status, await res.text());
        }
        if (!res.ok) {
            throw new ForgejoApiError(`Forgejo API ${method} ${path} failed`, res.status, await res.text());
        }
        return res;
    }
    async request(method, path, body, query) {
        const res = await this.send(method, path, "application/json", body, query);
        const text = await res.text();
        if (text === "")
            return undefined;
        return JSON.parse(text);
    }
    get(path, query) {
        return this.request("GET", path, undefined, query);
    }
    post(path, body) {
        return this.request("POST", path, body);
    }
    patch(path, body) {
        return this.request("PATCH", path, body);
    }
    put(path, body) {
        return this.request("PUT", path, body);
    }
    delete(path) {
        return this.request("DELETE", path);
    }
    repoPath(owner, repo, sub) {
        return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${sub}`;
    }
    async getText(path, accept = "text/plain", query) {
        return (await this.send("GET", path, accept, undefined, query)).text();
    }
    /** @internal tests */
    getBaseUrl() {
        return this.baseUrl;
    }
}
