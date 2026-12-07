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


function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
function platformInfo(platform) {
  const data = {
    youtube:["YouTube","View Channel","Watch videos and explore this YouTube destination.","#ff0033","▶"],
    facebook:["Facebook","Visit Page","Open this Facebook profile or page.","#1877f2","f"],
    instagram:["Instagram","View Profile","Explore this Instagram profile.","#d9468f","◎"],
    whatsapp:["WhatsApp","Continue to WhatsApp","Open this WhatsApp destination.","#20c878","☎"],
    telegram:["Telegram","Open Telegram","Continue to this Telegram destination.","#2aabee","➤"],
    tiktok:["TikTok","Watch on TikTok","Open this TikTok profile or video.","#111111","♪"],
    x:["X","Visit on X","Open this destination on X.","#111111","𝕏"],
    other:["Website","Visit Website","Continue to the shared website.","#53627e","↗"]
  };
  return data[platform] || data.other;
}
function appIntentUrl(destination, platform) {
  const packages = {
    youtube: "com.google.android.youtube",
    facebook: "com.facebook.katana",
    instagram: "com.instagram.android",
    whatsapp: "com.whatsapp",
    telegram: "org.telegram.messenger",
    tiktok: "com.zhiliaoapp.musically",
    x: "com.twitter.android"
  };
  const pkg = packages[platform];
  if (!pkg) return destination;
  const target = new URL(destination);
  return "intent://" + target.host + target.pathname + target.search +
    "#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=" + pkg + ";end";
}
function previewPage(link, slug, origin) {
  const [name, button, description, color, mark] = platformInfo(link.platform);
  const pathLabel = new URL(link.destination_url).pathname.split("/").filter(Boolean).pop();
  let decodedLabel = name + " destination";
  try { decodedLabel = pathLabel ? decodeURIComponent(pathLabel) : decodedLabel; } catch {}
  const title = escapeHtml(link.title || decodedLabel);
  const destination = escapeHtml(link.destination_url);
  // Use the platform's normal HTTPS URL. Android verified App Links can
  // hand this URL to the installed app when the visitor taps the button.
  const appUrl = destination;
  const page = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0b1020">' +
    '<meta name="robots" content="noindex,nofollow"><title>' + title + ' · LINKTROVE</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:22px;background:radial-gradient(ellipse at 50% 0%,#29234f 0,transparent 48%),#0b1020;color:#f6f7ff;font:16px/1.5 system-ui,Arial,sans-serif}' +
    '.card{width:min(100%,440px);padding:28px 24px 24px;border:1px solid #293653;border-radius:24px;background:linear-gradient(150deg,#19233c,#11182a);box-shadow:0 24px 70px #0007;text-align:center}' +
    '.brand{font-size:13px;font-weight:900;letter-spacing:2px;color:#a9b5d0}.brand span{color:#42dbc7}' +
    '.mark{width:76px;height:76px;margin:25px auto 17px;border-radius:23px;display:grid;place-items:center;background:' + color + ';color:white;font-size:39px;font-weight:900;box-shadow:0 10px 28px #0005}' +
    'h1{font-size:25px;line-height:1.2;margin:8px 0 9px;overflow-wrap:anywhere}.platform{font-size:13px;color:#aebbd5;margin-bottom:17px}' +
    'p{color:#b5c0d8;font-size:14px;margin:0 0 18px}.destination{padding:12px;border:1px solid #2a3858;border-radius:12px;background:#0b1325;color:#9eacd0;font-size:12px;overflow-wrap:anywhere;margin-bottom:20px}' +
    '.cta{display:block;text-decoration:none;background:linear-gradient(100deg,#7867f4,#419be7);color:white;font-weight:850;padding:15px 18px;border-radius:13px;border:0;width:100%;font-size:15px;cursor:pointer}' +
    '.note{font-size:11px;color:#8391af;margin:17px 0 0}.footer{font-size:11px;color:#8391af;margin-top:24px}</style></head><body>' +
    '<main class="card"><div class="brand">LINK<span>TROVE</span> · SMART LINK</div>' +
    '<div class="mark" aria-hidden="true">' + mark + '</div><div class="platform">Opening <b>' + name + '</b> app…</div>' +
    '<h1>' + title + '</h1><p>' + description + '</p><div class="destination">' + destination + '</div>' +
    '<a id="openApp" class="cta" href="' + appUrl + '" hidden>OPEN IN ' + name.toUpperCase() + ' APP →</a>' +
    '<div id="status" class="note">Trying to open the installed app…</div><div class="footer">Powered by <b>LINKTROVE</b></div></main>' +
    '<script>(function(){var link=document.getElementById("openApp");var status=document.getElementById("status");' +
    'function showButton(){link.hidden=false;status.textContent="If the app did not open, tap the button above."}' +
    'showButton()' +
    '})();</script></body></html>';
  return new Response(page,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Normalize trailing slashes so /slug and /slug/ resolve identically.
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    if (url.pathname.startsWith("/api/") || request.method === "OPTIONS") {
      return withCors(await handleApi(request, env, url));
    }

    const goMatch = url.pathname.match(/^\/go\/([a-z0-9-]{3,30})$/);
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

    if (request.method === "GET" && /^\/[a-z0-9-]{3,30}$/.test(url.pathname)) {
      const slug = url.pathname.slice(1);
      const link = await env.DB.prepare("SELECT id, destination_url, platform, title FROM links WHERE slug = ? AND is_active = 1").bind(slug).first();
      if (!link) return new Response("Smart link not found.", { status: 404 });
      const ua = request.headers.get("user-agent") || "";
      const country = request.cf?.country || "Unknown";
      const device = deviceFromUA(ua);
      const referrer = (request.headers.get("referer") || "").slice(0, 300);
      await env.DB.prepare("INSERT INTO clicks (link_id, country, device, referrer) VALUES (?, ?, ?, ?)")
        .bind(link.id, country, device, referrer).run();
      return previewPage(link, slug, url.origin);
    }

    return env.ASSETS.fetch(request);
  }
};
