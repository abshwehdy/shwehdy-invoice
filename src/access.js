// Cloudflare Access: checks the signed token Access adds to every request.
// Access already blocks anyone who isn't you at the edge; this is the second
// lock, so the Worker refuses requests that somehow arrive without a valid
// token (e.g. if the Access app is removed by mistake).

const certCache = {}; // team -> { at, keys }

function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const decodeJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKeys(team) {
  const c = certCache[team];
  if (c && Date.now() - c.at < 3600_000 && c.keys.length) return c.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("Could not load Access certs");
  const body = await res.json();
  certCache[team] = { at: Date.now(), keys: body.keys || [] };
  return certCache[team].keys;
}

function readCookie(req, name) {
  const c = req.headers.get("Cookie") || "";
  for (const part of c.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

/** Returns { ok, email?, reason? } */
export async function checkAccess(req, env) {
  // Only ever set in .dev.vars for `wrangler dev`; that file is never deployed.
  // (wrangler dev rewrites the URL to the route's hostname, so we can't test for localhost.)
  if (env.DEV_BYPASS_AUTH === "true" && !env.ACCESS_AUD) return { ok: true, email: "dev@localhost" };

  // one or more team domains, comma-separated; the token's issuer picks which one
  const teams = String(env.ACCESS_TEAM_DOMAIN || "").split(",")
    .map((t) => t.trim().replace(/^https?:\/\//, "").replace(/\/$/, "")).filter(Boolean);
  const team = teams.join(",");
  // one or more AUD tags, comma-separated (e.g. the Worker's Access app plus a hostname app)
  const auds = String(env.ACCESS_AUD || "").split(",").map((x) => x.trim()).filter(Boolean);
  const aud = auds.join(",");
  if (!team || !aud) return { ok: false, reason: "Access is not configured (set ACCESS_TEAM_DOMAIN and ACCESS_AUD)." };

  const token = req.headers.get("Cf-Access-Jwt-Assertion") || readCookie(req, "CF_Authorization");
  if (!token) return { ok: false, reason: "Not signed in." };

  try {
    const [h, p, s] = token.split(".");
    const header = decodeJson(h);
    const payload = decodeJson(p);
    if (header.alg !== "RS256") return { ok: false, reason: "Bad token." };
    // only ever fetch keys from a team we were configured with
    const issHost = String(payload.iss || "").replace(/^https:\/\//, "").replace(/\/$/, "");
    const tokenTeam = teams.length === 1 && !payload.iss ? teams[0] : teams.find((t) => t === issHost);
    if (!tokenTeam) return { ok: false, reason: "Wrong issuer." };

    let keys = await getKeys(tokenTeam);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) { certCache[tokenTeam] = null; keys = await getKeys(tokenTeam); jwk = keys.find((k) => k.kid === header.kid); }
    if (!jwk) return { ok: false, reason: "Unknown signing key." };

    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(s), new TextEncoder().encode(h + "." + p));
    if (!valid) return { ok: false, reason: "Bad signature." };

    const now = Math.floor(Date.now() / 1000);
    const tokenAuds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!tokenAuds.some((x) => auds.includes(x))) return { ok: false, reason: "Wrong audience." };
    if (payload.exp && payload.exp < now - 30) return { ok: false, reason: "Session expired." };

    const allowed = (env.ALLOWED_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
    const email = String(payload.email || "").toLowerCase();
    if (allowed.length && !allowed.includes(email)) return { ok: false, reason: "This account is not allowed." };
    return { ok: true, email };
  } catch (e) {
    return { ok: false, reason: "Could not verify sign-in." };
  }
}
