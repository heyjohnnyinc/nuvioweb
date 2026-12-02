// Password gate for the whole site (Cloudflare Pages Functions).
// Set the password in Cloudflare: Pages project > Settings > Variables and Secrets,
// add a Secret named SITE_PASSWORD, then redeploy. Changing it logs everyone out.

const COOKIE = "nuvio_gate";
const MAX_AGE = 60 * 60 * 24 * 365; // stay signed in for a year
const LOGIN_PATH = "/__login";
// Needed before sign-in so "Add to Home Screen" gets the right name and icon.
const PUBLIC = [/^\/manifest\.webmanifest$/, /^\/assets\/brand\/[^/]+\.png$/, /^\/favicon\.ico$/];

// Accept small slips in the secret's name (spaces, case, dash instead of underscore),
// and the case where the Name and Value boxes were swapped.
const norm = (s) =>
  s
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

function lookup(env) {
  if (typeof env.SITE_PASSWORD === "string" && env.SITE_PASSWORD)
    return { password: env.SITE_PASSWORD, how: "exact" };
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string" && v && norm(k) === "SITE_PASSWORD")
      return { password: v, how: "name" };
  }
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string" && norm(v) === "SITE_PASSWORD" && k)
      return { password: k, how: "swapped" };
  }
  return { password: "", how: "none" };
}

function findPassword(env) {
  return lookup(env).password;
}

function textVarCount(env) {
  const known = /^(NODE_VERSION|CF_PAGES[A-Z_]*|SITE_PASSWORD)$/;
  const strings = Object.entries(env).filter(([, v]) => typeof v === "string");
  const seen = strings.filter(([k]) => known.test(k)).map(([k]) => k);
  const other = strings
    .filter(([k]) => !known.test(k))
    .map(
      ([k]) =>
        `${k.length} chars${/^[A-Z0-9_]+$/.test(k) ? ", caps" : ""}${/\s/.test(k) ? ", has spaces" : ""}`
    );
  return `${strings.length}; known: ${seen.join(", ") || "none"}; other names: ${other.join(" | ") || "none"}`;
}

async function token(password) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("nuvio-gate-v1"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function safeNext(value) {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    ? value
    : "/";
}

function page(message, next, status = 200) {
  const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex"><title>Nuvio</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e0e10;color:#f2f2f5;
    font:16px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  form{width:min(340px,86vw);display:grid;gap:14px;padding:28px;border:1px solid #2a2a30;border-radius:18px;background:#16161a}
  h1{margin:0 0 4px;font-size:22px} p{margin:0;color:#a0a0aa;font-size:14px}
  input{font-size:17px;padding:13px 14px;border-radius:11px;border:1px solid #33333a;background:#0e0e10;color:inherit}
  button{font-size:17px;font-weight:600;padding:13px;border:0;border-radius:11px;background:#fff;color:#000}
  .err{color:#ff6b6b}
</style></head><body>
<form method="post" action="${LOGIN_PATH}">
  <h1>Nuvio</h1><p>Enter the site password to continue.</p>
  ${message ? `<p class="err">${esc(message)}</p>` : ""}
  <input type="password" name="password" autocomplete="current-password" required autofocus>
  <input type="hidden" name="next" value="${esc(next)}">
  <button type="submit">Unlock</button>
</form></body></html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const password = findPassword(env);

  if (!password) {
    return new Response(
      `Site locked: set the SITE_PASSWORD secret in Cloudflare Pages settings, then redeploy. (Variables visible: ${textVarCount(env)})`,
      {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
      }
    );
  }

  if (url.pathname === LOGIN_PATH) {
    if (request.method === "POST") {
      const form = await request.formData();
      const attempt = String(form.get("password") || "");
      const target = safeNext(String(form.get("next") || "/"));
      const expected = await token(password);
      if (!same(await token(attempt), expected)) {
        await new Promise((r) => setTimeout(r, 800)); // slow down guessing
        return page("Wrong password. Try again.", target, 401);
      }
      return new Response(null, {
        status: 303,
        headers: {
          Location: target,
          "Set-Cookie": `${COOKIE}=${expected}; Max-Age=${MAX_AGE}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          "Cache-Control": "no-store"
        }
      });
    }
    return page("", safeNext(url.searchParams.get("next")));
  }

  if (PUBLIC.some((re) => re.test(url.pathname))) return next();

  if (same(readCookie(request, COOKIE), await token(password))) return next();

  const accept = request.headers.get("Accept") || "";
  if (request.method === "GET" && accept.includes("text/html")) {
    const back = url.pathname + url.search;
    return Response.redirect(`${url.origin}${LOGIN_PATH}?next=${encodeURIComponent(back)}`, 302);
  }
  return new Response("Unauthorised", { status: 401, headers: { "Cache-Control": "no-store" } });
}
