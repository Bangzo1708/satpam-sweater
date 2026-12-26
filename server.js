// Satpam Sweater — a personal GitHub agent that lives on a Fly.io Sprite.
// Built during Fly.io Hack-mas 2026 (Dec 26, 2026 – Jan 1, 2027).
//
// It uses a Sprites connector (GitHub) through the Sprites gateway:
// the GitHub credential is stored by Fly.io in the organization and is
// NEVER present inside this Sprite. The agent only knows the gateway URL
// it discovers at runtime.
//
// No dependencies: Node.js standard library only.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = process.env.PORT || 8080;

// Sprites 2 gateway (inside the Sprite) and Sprites 1 gateway.
const GATEWAY_CANDIDATES = [
  process.env.SPRITES_GATEWAY_BASE, // explicit override, e.g. http://sprite.internal/v1/gateway
  "http://sprite.internal/v1/gateway",
  "https://api.sprites.dev/v1/gateway",
].filter(Boolean);

let cachedConnector = null; // { provider, gatewayBaseUrl, discoveredAt }
let lastDigest = null;

async function fetchJson(url, options = {}, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: ctrl.signal,
      headers: { accept: "application/json", ...(options.headers || {}) },
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

// Discover the GitHub connector this Sprite is allowed to use.
// Gateway list endpoint shape (per Fly.io docs): { connections: [...], restricted: [...] }
// Each connection carries provider + gateway_base_url. No Authorization header:
// the gateway identifies the calling Sprite itself.
async function discoverGithubConnector() {
  if (cachedConnector && Date.now() - cachedConnector.discoveredAt < 5 * 60 * 1000) {
    return cachedConnector;
  }
  const attempts = [];
  for (const base of GATEWAY_CANDIDATES) {
    try {
      const { status, body } = await fetchJson(`${base}/list`);
      attempts.push({ base, status });
      if (status !== 200 || !body) continue;
      const connections = body.connections || body.connected || [];
      const github = connections.find(
        (c) => (c.provider || c.name || "").toLowerCase().includes("github")
      );
      if (github && (github.gateway_base_url || github.gatewayBaseUrl)) {
        cachedConnector = {
          provider: github.provider || "github",
          gatewayBaseUrl: (github.gateway_base_url || github.gatewayBaseUrl).replace(/\/$/, ""),
          discoveredAt: Date.now(),
          attempts,
        };
        return cachedConnector;
      }
      // Connector exists but restricted / not set up: surface that honestly.
      const restricted = (body.restricted || []).find(
        (c) => (c.provider || c.name || "").toLowerCase().includes("github")
      );
      if (restricted) {
        return { error: "github_connector_restricted", detail: restricted, attempts };
      }
    } catch (err) {
      attempts.push({ base, error: String(err && err.message || err) });
    }
  }
  return { error: "github_connector_not_found", attempts };
}

async function githubGet(connector, apiPath) {
  const { status, body } = await fetchJson(`${connector.gatewayBaseUrl}${apiPath}`, {
    headers: { "x-github-api-version": "2022-11-28" },
  });
  if (status < 200 || status >= 300) {
    throw new Error(`GitHub via connector ${apiPath} -> HTTP ${status}: ${JSON.stringify(body).slice(0, 300)}`);
  }
  return body;
}

// The agent's job: a personal morning digest of your GitHub life —
// who you are, your freshest repos, open issues/PRs that need you,
// and notifications waiting. All through the connector, token-free.
async function buildDigest() {
  const connector = await discoverGithubConnector();
  if (!connector.gatewayBaseUrl) {
    return {
      mode: "waiting_for_connector",
      message:
        "Satpam Sweater is awake on its Sprite, but no GitHub Sprites connector is granted to this Sprite yet. " +
        "Add the GitHub connector in the Fly.io dashboard (Organization -> Connectors) and allow this Sprite.",
      connectorDiscovery: connector,
      generatedAt: new Date().toISOString(),
    };
  }

  const [user, repos, issues, notifications] = await Promise.allSettled([
    githubGet(connector, "/user"),
    githubGet(connector, "/user/repos?sort=updated&per_page=10"),
    githubGet(connector, "/issues?filter=assigned&state=open&per_page=20"),
    githubGet(connector, "/notifications?per_page=20"),
  ]);

  const pick = (r) => (r.status === "fulfilled" ? r.value : { error: String(r.reason.message || r.reason) });

  const digest = {
    mode: "live_via_sprites_connector",
    connector: { provider: connector.provider, gatewayBaseUrl: connector.gatewayBaseUrl },
    generatedAt: new Date().toISOString(),
    user: pick(user),
    recentRepos: Array.isArray(pick(repos))
      ? pick(repos).map((r) => ({
          name: r.full_name,
          private: r.private,
          updatedAt: r.updated_at,
          openIssues: r.open_issues_count,
          url: r.html_url,
        }))
      : pick(repos),
    assignedOpenIssues: Array.isArray(pick(issues))
      ? pick(issues).map((i) => ({
          title: i.title,
          repo: i.repository && i.repository.full_name,
          url: i.html_url,
          updatedAt: i.updated_at,
        }))
      : pick(issues),
    notifications: Array.isArray(pick(notifications))
      ? pick(notifications).map((n) => ({
          reason: n.reason,
          title: n.subject && n.subject.title,
          repo: n.repository && n.repository.full_name,
          updatedAt: n.updated_at,
        }))
      : pick(notifications),
  };
  lastDigest = digest;
  return digest;
}

const indexHtml = () =>
  fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const sendJson = (code, obj) => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj, null, 2));
  };

  try {
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(indexHtml());
    } else if (url.pathname === "/api/health") {
      sendJson(200, {
        ok: true,
        agent: "satpam-sweater",
        runtime: "Fly.io Sprite",
        builtDuring: "Hack-mas 2026",
        time: new Date().toISOString(),
      });
    } else if (url.pathname === "/api/digest") {
      sendJson(200, await buildDigest());
    } else if (url.pathname === "/api/connector") {
      sendJson(200, await discoverGithubConnector());
    } else {
      sendJson(404, { error: "not_found", path: url.pathname });
    }
  } catch (err) {
    sendJson(500, { error: "agent_error", message: String(err && err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(`Satpam Sweater agent listening on :${PORT}`);
  // Warm the digest once at boot so the first visitor sees live data fast.
  buildDigest()
    .then((d) => console.log("boot digest mode:", d.mode))
    .catch((e) => console.log("boot digest failed:", e.message));
});
