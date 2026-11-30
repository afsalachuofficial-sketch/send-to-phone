// Send to Phone relay (Cloudflare Worker).
//
// Flow:
//   phone app  --/register-->  relay   gets a 6-digit pairing code
//   browser    --/pair------>  relay   swaps the code for a long private key
//   browser    --/send------>  relay   --> Google FCM --> the phone
//
// Phone numbers are passed straight through to FCM. They are never stored or logged.

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

const CODE_TTL_MS = 10 * 60 * 1000; // pairing code lives 10 minutes
const MSG_TTL_SECONDS = 60; // FCM drops a message that cannot be delivered within 1 minute
const MAX_NUMBERS = 3;
const MAX_BODY_BYTES = 4096;
const GLOBAL_PAIR_FAILS = 100; // wrong pairing codes allowed per 10 minutes, all addresses together
const GLOBAL_PAIR_BUCKET = "pairfail:all";
const NUMBER_RE = /^\+?[0-9]{7,15}$/;

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code }, err.status);
      console.error("unhandled", err && err.message ? err.message : "error");
      return json({ error: "server_error" }, 500);
    }
  }
};

async function route(request, env, ctx) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  if (request.method === "GET" && url.pathname === "/") {
    return new Response("Send to Phone relay is running.\n", { headers: { "content-type": "text/plain" } });
  }
  if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");

  // Tidy old rate-limit rows now and then.
  if (Math.random() < 0.02) ctx.waitUntil(cleanup(env));

  const ip = ipBucket(request.headers.get("CF-Connecting-IP"));
  const body = await readJson(request);

  switch (url.pathname) {
    case "/register":
      return register(env, ip, body);
    case "/code":
      return newCode(env, ip, body);
    case "/token":
      return updateToken(env, ip, body);
    case "/status":
      return status(env, ip, body);
    case "/pair":
      return pair(env, ip, body);
    case "/send":
      return send(env, body);
    default:
      throw new HttpError(404, "not_found");
  }
}

// ---------- endpoints ----------

// Called by the phone app on first start.
async function register(env, ip, body) {
  if (!(await underLimit(env, `reg:${ip}`, 3600_000, 60, true))) throw new HttpError(429, "too_many_requests");
  const fcmToken = body.fcm_token;
  if (typeof fcmToken !== "string" || fcmToken.length < 20 || fcmToken.length > 4096) {
    throw new HttpError(400, "bad_fcm_token");
  }
  const id = randomHex(12);
  const secret = randomHex(24);
  const code = await freshCode(env);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO devices (id, fcm_token, secret_hash, code, code_expires, created) VALUES (?, ?, ?, ?, ?, ?)"
  )
    .bind(id, fcmToken, await sha256Hex(secret), code, now + CODE_TTL_MS, now)
    .run();
  return json({ device_id: id, device_secret: secret, code, expires_in: CODE_TTL_MS / 1000 });
}

// Phone app: "New code" button.
async function newCode(env, ip, body) {
  const device = await authDevice(env, ip, body);
  const code = await freshCode(env);
  await env.DB.prepare("UPDATE devices SET code = ?, code_expires = ? WHERE id = ?")
    .bind(code, Date.now() + CODE_TTL_MS, device.id)
    .run();
  return json({ code, expires_in: CODE_TTL_MS / 1000 });
}

// Phone app: Google handed it a new push token.
async function updateToken(env, ip, body) {
  const device = await authDevice(env, ip, body);
  const fcmToken = body.fcm_token;
  if (typeof fcmToken !== "string" || fcmToken.length < 20 || fcmToken.length > 4096) {
    throw new HttpError(400, "bad_fcm_token");
  }
  await env.DB.prepare("UPDATE devices SET fcm_token = ? WHERE id = ?").bind(fcmToken, device.id).run();
  return json({ ok: true });
}

// Phone app: is a computer linked to me?
async function status(env, ip, body) {
  const device = await authDevice(env, ip, body);
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM links WHERE device_id = ?").bind(device.id).first();
  return json({ linked: !!row && row.n > 0 });
}

// Browser extension: swap the 6-digit code for a long private key.
async function pair(env, ip, body) {
  const failBucket = `pairfail:${ip}`;
  // Per address, and across everyone: stops a guesser who rotates addresses.
  if (!(await underLimit(env, failBucket, 600_000, 10, false))) throw new HttpError(429, "too_many_attempts");
  if (!(await underLimit(env, GLOBAL_PAIR_BUCKET, 600_000, GLOBAL_PAIR_FAILS, false))) {
    throw new HttpError(429, "too_many_attempts");
  }
  const fail = async () => {
    await bump(env, failBucket, 600_000);
    await bump(env, GLOBAL_PAIR_BUCKET, 600_000);
  };

  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) {
    await fail();
    throw new HttpError(400, "invalid_code");
  }

  const now = Date.now();
  const device = await env.DB.prepare("SELECT id FROM devices WHERE code = ? AND code_expires > ?")
    .bind(code, now)
    .first();
  if (!device) {
    await fail();
    throw new HttpError(404, "invalid_or_expired_code");
  }

  // Use the code up so it works only once.
  const used = await env.DB.prepare(
    "UPDATE devices SET code = NULL, code_expires = NULL WHERE id = ? AND code = ?"
  )
    .bind(device.id, code)
    .run();
  if (!used.meta || used.meta.changes !== 1) {
    await fail();
    throw new HttpError(404, "invalid_or_expired_code");
  }

  // One computer per phone: a new pairing replaces the old one.
  const key = "stp_" + randomHex(24);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM links WHERE device_id = ?").bind(device.id),
    env.DB.prepare("INSERT INTO links (key_hash, device_id, created) VALUES (?, ?, ?)").bind(
      await sha256Hex(key),
      device.id,
      now
    )
  ]);
  return json({ key });
}

// Browser extension: send 1-3 numbers (or a test) to the paired phone.
async function send(env, body) {
  const key = typeof body.key === "string" ? body.key : "";
  if (!/^stp_[0-9a-f]{48}$/.test(key)) throw new HttpError(401, "invalid_key");

  const row = await env.DB.prepare(
    "SELECT d.id AS id, d.fcm_token AS token FROM links l JOIN devices d ON d.id = l.device_id WHERE l.key_hash = ?"
  )
    .bind(await sha256Hex(key))
    .first();
  if (!row) throw new HttpError(401, "invalid_key");

  if (!(await underLimit(env, `send:${row.id}`, 60_000, 30, true))) throw new HttpError(429, "too_many_requests");

  const isTest = body.test === true;
  let numbers;
  if (isTest) {
    numbers = ["+910000000000"];
  } else {
    numbers = Array.isArray(body.numbers) ? body.numbers.slice(0, MAX_NUMBERS) : [];
    if (numbers.length === 0) throw new HttpError(400, "no_numbers");
    for (const n of numbers) {
      if (typeof n !== "string" || !NUMBER_RE.test(n)) throw new HttpError(400, "bad_number");
    }
  }

  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new HttpError(503, "relay_not_configured");

  for (const number of numbers) {
    const result = await pushToPhone(env, row.token, number, isTest);
    if (result === "unregistered") {
      // The app was uninstalled or its token is dead: forget this phone.
      await env.DB.batch([
        env.DB.prepare("DELETE FROM links WHERE device_id = ?").bind(row.id),
        env.DB.prepare("DELETE FROM devices WHERE id = ?").bind(row.id)
      ]);
      throw new HttpError(410, "phone_not_registered");
    }
  }
  return json({ sent: numbers.length });
}

// ---------- Firebase Cloud Messaging ----------

let cachedAccessToken = null; // { token, exp }

async function pushToPhone(env, fcmToken, number, isTest) {
  const sa = parseServiceAccount(env);
  const doSend = async () => {
    const accessToken = await getAccessToken(sa);
    return fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token: fcmToken,
          data: { number, test: isTest ? "1" : "0", sent_at: String(Date.now()) },
          android: { priority: "HIGH", ttl: `${MSG_TTL_SECONDS}s` }
        }
      })
    });
  };

  let res = await doSend();
  if (res.status === 401) {
    cachedAccessToken = null; // token went stale: fetch a fresh one once
    res = await doSend();
  }
  if (res.ok) return "ok";
  if (res.status === 404) return "unregistered";
  console.error("fcm_error", res.status);
  throw new HttpError(502, "push_failed");
}

function parseServiceAccount(env) {
  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    if (!sa.client_email || !sa.private_key || !sa.project_id) throw new Error("incomplete");
    return sa;
  } catch {
    console.error("service_account_unreadable");
    throw new HttpError(503, "relay_not_configured");
  }
}

async function getAccessToken(sa) {
  if (cachedAccessToken && cachedAccessToken.exp > Date.now() + 60_000) return cachedAccessToken.token;

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = { iss: sa.client_email, scope: FCM_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const unsigned = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(claim))}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${b64urlBytes(new Uint8Array(sig))}`;

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt })
  });
  if (!res.ok) {
    console.error("google_token_error", res.status);
    throw new HttpError(502, "push_failed");
  }
  const data = await res.json();
  cachedAccessToken = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedAccessToken.token;
}

// ---------- helpers ----------

// One bucket per IPv4 address, or per IPv6 /64 (an attacker can rotate inside a /64 for free).
function ipBucket(raw) {
  if (!raw) return "unknown";
  if (!raw.includes(":")) return raw;
  let [head, tail] = raw.split("::");
  const a = head ? head.split(":") : [];
  const b = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return "v6:" + groups.slice(0, 4).map((g) => parseInt(g || "0", 16).toString(16)).join(":");
}

async function authDevice(env, ip, body) {
  const failBucket = `authfail:${ip}`;
  if (!(await underLimit(env, failBucket, 600_000, 30, false))) throw new HttpError(429, "too_many_attempts");
  const id = typeof body.device_id === "string" ? body.device_id : "";
  const secret = typeof body.device_secret === "string" ? body.device_secret : "";
  const row = id ? await env.DB.prepare("SELECT id, secret_hash FROM devices WHERE id = ?").bind(id).first() : null;
  if (!row || !safeEqual(row.secret_hash, await sha256Hex(secret))) {
    await bump(env, failBucket, 600_000);
    throw new HttpError(401, "invalid_device");
  }
  return row;
}

async function freshCode(env) {
  for (let i = 0; i < 20; i++) {
    const code = randomCode();
    const taken = await env.DB.prepare("SELECT 1 AS x FROM devices WHERE code = ? AND code_expires > ?")
      .bind(code, Date.now())
      .first();
    if (!taken) return code;
  }
  throw new HttpError(503, "try_again");
}

function randomCode() {
  // Uniform 6 digits without modulo bias.
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  let v;
  do {
    crypto.getRandomValues(buf);
    v = buf[0];
  } while (v >= limit);
  return String(v % 1_000_000).padStart(6, "0");
}

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function winStart(windowMs) {
  return Math.floor(Math.floor(Date.now() / windowMs) * windowMs / 1000);
}

async function bump(env, bucket, windowMs) {
  await env.DB.prepare(
    "INSERT INTO attempts (bucket, win, n) VALUES (?, ?, 1) ON CONFLICT (bucket, win) DO UPDATE SET n = n + 1"
  )
    .bind(bucket, winStart(windowMs))
    .run();
}

// Returns true while the bucket is still under its limit.
// If count is true, this call itself is counted.
async function underLimit(env, bucket, windowMs, limit, count) {
  if (count) await bump(env, bucket, windowMs);
  const row = await env.DB.prepare("SELECT n FROM attempts WHERE bucket = ? AND win = ?")
    .bind(bucket, winStart(windowMs))
    .first();
  const n = row ? row.n : 0;
  return count ? n <= limit : n < limit;
}

async function cleanup(env) {
  const cutoff = Math.floor(Date.now() / 1000) - 86400;
  await env.DB.prepare("DELETE FROM attempts WHERE win < ?").bind(cutoff).run();
  await env.DB.prepare("UPDATE devices SET code = NULL, code_expires = NULL WHERE code_expires IS NOT NULL AND code_expires < ?")
    .bind(Date.now())
    .run();
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "too_large");
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new HttpError(400, "bad_json");
  }
}

function pemToDer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = atob(b64);
  const der = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) der[i] = raw.charCodeAt(i);
  return der.buffer;
}

function b64urlBytes(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlText(text) {
  return b64urlBytes(new TextEncoder().encode(text));
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, GET, OPTIONS",
    "access-control-allow-headers": "content-type"
  };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...corsHeaders() }
  });
}
