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
    const goMatch = url.pathname.match(/^\\/go\\/([a-z0-9-]{3,30})$/);
    if (request.method === "GET" && goMatch) {
      const slug = goMatch[1];
      const link = await env.DB.prepare("SELECT id, destination_url FROM links WHERE slug = ? AND is_active = 1").bind(slug).first();
      if (!link) return new Response("This smart link is unavailable.", { status: 404 });
      const ua = request.headers.get("user-agent") || "";
      const country = request.cf?.country || "Unknown";
      const device = deviceFromUA(ua);
      const referrer = (request.headers.get("referer") || "").slice(0, 300);
      await env.DB.prepare("INSERT INTO clicks (link_id, country, device, referrer) VALUES (?, ?, ?, ?)")
        .bind(link.id, country, device, referrer).run();
      return Response.redirect(link.destination_url, 302);
    }

    if (request.method === "GET" && /^\\/[a-z0-9-]{3,30}$/.test(url.pathname)) {
      const slug = url.pathname.slice(1);
      const link = await env.DB.prepare("SELECT destination_url, platform, title FROM links WHERE slug = ? AND is_active = 1").bind(slug).first();
      if (!link) return new Response("Smart link not found.", { status: 404 });
      return previewPage(link, slug, url.origin);
    }

    return env.ASSETS.fetch(request);
  }
};
