const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization"
};

function withCors(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

function randomToken(bytes = 24) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function detectPlatform(url) {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtube.com" || host === "youtu.be" || host.endsWith(".youtube.com")) return "youtube";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "instagram";
  if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com") return "facebook";
  if (host === "t.me" || host === "telegram.me" || host.endsWith(".telegram.org")) return "telegram";
  if (host === "wa.me" || host === "whatsapp.com" || host.endsWith(".whatsapp.com")) return "whatsapp";
  if (host === "x.com" || host === "twitter.com") return "x";
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
  return "other";
}

function validDestination(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch { return false; }
}

function deviceFromUA(ua = "") {
  if (/tablet|ipad/i.test(ua)) return "Tablet";
  if (/mobile|android|iphone|ipod/i.test(ua)) return "Mobile";
  if (ua) return "Desktop";
  return "Unknown";
}

async function handleApi(request, env, url) {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  if (url.pathname === "/api/links" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
    const destination = String(body.url || "").trim();
    const title = String(body.title || "").trim().slice(0, 80);
    const customSlug = String(body.slug || "").trim().toLowerCase();
    if (!validDestination(destination)) return json({ error: "Please enter a valid HTTPS link." }, 400);
    if (customSlug && !/^[a-z0-9-]{3,30}$/.test(customSlug)) {
      return json({ error: "Custom slug must be 3–30 characters: letters, numbers or hyphens." }, 400);
    }
    const slug = customSlug || randomToken(5);
    const token = randomToken(24);
    const tokenHash = await sha256(token);
    const platform = detectPlatform(destination);
    try {
      await env.DB.prepare(
        "INSERT INTO links (slug, destination_url, platform, title, manage_token_hash) VALUES (?, ?, ?, ?, ?)"
      ).bind(slug, destination, platform, title, tokenHash).run();
    } catch (e) {
      if (String(e).toLowerCase().includes("unique")) return json({ error: "That short name is already taken. Try another." }, 409);
      return json({ error: "Could not save the link. Check the D1 database setup." }, 500);
    }
    return json({ slug, shortUrl: new URL("/" + slug, url.origin).toString(), token, platform }, 201);
  }

  const statsMatch = url.pathname.match(/^\/api\/stats\/([a-z0-9-]{3,30})$/);
  if (statsMatch && request.method === "GET") {
    const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Management token required." }, 401);
    const link = await env.DB.prepare("SELECT id, slug, destination_url, platform, title, created_at FROM links WHERE slug = ? AND manage_token_hash = ?")
      .bind(statsMatch[1], await sha256(token)).first();
    if (!link) return json({ error: "Link not found or token is incorrect." }, 404);
    const total = await env.DB.prepare("SELECT COUNT(*) AS total FROM clicks WHERE link_id = ?").bind(link.id).first();
    const countries = await env.DB.prepare("SELECT country, COUNT(*) AS clicks FROM clicks WHERE link_id = ? GROUP BY country ORDER BY clicks DESC LIMIT 10").bind(link.id).all();
    const devices = await env.DB.prepare("SELECT device, COUNT(*) AS clicks FROM clicks WHERE link_id = ? GROUP BY device ORDER BY clicks DESC").bind(link.id).all();
    const recent = await env.DB.prepare("SELECT country, device, referrer, clicked_at FROM clicks WHERE link_id = ? ORDER BY id DESC LIMIT 20").bind(link.id).all();
    return json({ link, totalClicks: total.total, countries: countries.results, devices: devices.results, recent: recent.results });
  }

  const deleteMatch = url.pathname.match(/^\/api\/links\/([a-z0-9-]{3,30})$/);
  if (deleteMatch && request.method === "DELETE") {
    const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Management token required." }, 401);
    const result = await env.DB.prepare("DELETE FROM links WHERE slug = ? AND manage_token_hash = ?")
      .bind(deleteMatch[1], await sha256(token)).run();
    if (!result.meta.changes) return json({ error: "Link not found or token is incorrect." }, 404);
    return json({ deleted: true });
  }

  return json({ error: "API route not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || request.method === "OPTIONS") {
      return withCors(await handleApi(request, env, url));
    }

    if (request.method === "GET" && /^\/[a-z0-9-]{3,30}$/.test(url.pathname)) {
      const slug = url.pathname.slice(1);
      const link = await env.DB.prepare("SELECT id, destination_url FROM links WHERE slug = ? AND is_active = 1").bind(slug).first();
      if (link) {
        const ua = request.headers.get("user-agent") || "";
        const country = request.cf?.country || "Unknown";
        const device = deviceFromUA(ua);
        const referrer = (request.headers.get("referer") || "").slice(0, 300);
        await env.DB.prepare("INSERT INTO clicks (link_id, country, device, referrer) VALUES (?, ?, ?, ?)")
          .bind(link.id, country, device, referrer).run();
        return Response.redirect(link.destination_url, 302);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
