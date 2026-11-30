// Run with: node --test relay/test/relay.test.mjs   (Node 22+)
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";

// ---- tiny D1 look-alike on top of node:sqlite ----
class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p; return this; }
  async first() { return this.db.prepare(this.sql).get(...this.params) ?? null; }
  async run() { const r = this.db.prepare(this.sql).run(...this.params); return { success: true, meta: { changes: Number(r.changes) } }; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.params) }; }
}
function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  return { prepare: (sql) => new Stmt(db, sql), batch: async (stmts) => { for (const s of stmts) await s.run(); return []; }, raw: db };
}

// ---- fake Google ----
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64");
const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const SA = JSON.stringify({ type: "service_account", project_id: "test-proj", client_email: "svc@test-proj.iam.gserviceaccount.com", private_key: pem });

const fcmCalls = [];
let tokenCalls = 0;
let fcmStatus = 200;
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url === "https://oauth2.googleapis.com/token") {
    tokenCalls++;
    const jwt = new URLSearchParams(init.body).get("assertion");
    const [h, c, s] = jwt.split(".");
    const sig = Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", kp.publicKey, sig, new TextEncoder().encode(`${h}.${c}`));
    const claim = JSON.parse(Buffer.from(c, "base64url").toString());
    assert.equal(ok, true, "JWT signature must verify");
    assert.equal(claim.iss, "svc@test-proj.iam.gserviceaccount.com");
    assert.equal(claim.scope, "https://www.googleapis.com/auth/firebase.messaging");
    assert.equal(claim.aud, "https://oauth2.googleapis.com/token");
    return new Response(JSON.stringify({ access_token: "ya29.fake", expires_in: 3600 }), { status: 200 });
  }
  if (url === "https://fcm.googleapis.com/v1/projects/test-proj/messages:send") {
    assert.equal(init.headers.Authorization, "Bearer ya29.fake");
    fcmCalls.push(JSON.parse(init.body).message);
    return new Response("{}", { status: fcmStatus });
  }
  throw new Error("unexpected fetch " + url);
};

const ctx = { waitUntil() {} };
function call(env, path, body, ip = "1.1.1.1") {
  return worker.fetch(new Request("https://x.test" + path, { method: "POST", headers: { "CF-Connecting-IP": ip }, body: JSON.stringify(body ?? {}) }), env, ctx);
}
const TOKEN = "t".repeat(40);
async function setup() {
  const env = { DB: makeDb(), FIREBASE_SERVICE_ACCOUNT: SA };
  const reg = await (await call(env, "/register", { fcm_token: TOKEN })).json();
  return { env, reg };
}

test("register returns a 6-digit code and credentials", async () => {
  const { reg } = await setup();
  assert.match(reg.code, /^\d{6}$/);
  assert.equal(reg.expires_in, 600);
  assert.ok(reg.device_id && reg.device_secret);
});

test("pair works once, then the code is dead", async () => {
  const { env, reg } = await setup();
  const r1 = await call(env, "/pair", { code: reg.code });
  assert.equal(r1.status, 200);
  const { key } = await r1.json();
  assert.match(key, /^stp_[0-9a-f]{48}$/);
  const r2 = await call(env, "/pair", { code: reg.code });
  assert.equal(r2.status, 404);
});

test("expired code is refused", async () => {
  const { env, reg } = await setup();
  env.DB.raw.prepare("UPDATE devices SET code_expires = ?").run(Date.now() - 1000);
  const r = await call(env, "/pair", { code: reg.code });
  assert.equal(r.status, 404);
});

test("wrong guesses are blocked after 10 tries from one address", async () => {
  const { env } = await setup();
  let last;
  for (let i = 0; i < 10; i++) last = await call(env, "/pair", { code: "000000" }, "9.9.9.9");
  assert.equal(last.status, 404);
  const blocked = await call(env, "/pair", { code: "000000" }, "9.9.9.9");
  assert.equal(blocked.status, 429);
  const other = await call(env, "/pair", { code: "000000" }, "8.8.8.8");
  assert.equal(other.status, 404, "a different address is not blocked");
});

test("addresses inside one IPv6 /64 share the same wrong-guess limit", async () => {
  const { env } = await setup();
  for (let i = 0; i < 10; i++) await call(env, "/pair", { code: "000000" }, `2001:db8:1:2:${i}::1`);
  const blocked = await call(env, "/pair", { code: "000000" }, "2001:db8:1:2:ffff:0:0:9");
  assert.equal(blocked.status, 429);
  const other = await call(env, "/pair", { code: "000000" }, "2001:db8:1:3::1");
  assert.equal(other.status, 404, "a different /64 is not blocked");
});

test("a guesser rotating addresses hits the global cap, and a real pairing is paused", async () => {
  const { env, reg } = await setup();
  for (let i = 0; i < 100; i++) await call(env, "/pair", { code: "000000" }, `10.0.${Math.floor(i / 250)}.${i % 250}`);
  const real = await call(env, "/pair", { code: reg.code }, "5.5.5.5");
  assert.equal(real.status, 429);
});

test("send delivers a data message with 60s TTL and high priority", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  fcmCalls.length = 0;
  const r = await call(env, "/send", { key, numbers: ["+917506439739", "+919876543210"] });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { sent: 2 });
  assert.equal(fcmCalls.length, 2);
  const m = fcmCalls[0];
  assert.equal(m.token, TOKEN);
  assert.equal(m.data.number, "+917506439739");
  assert.equal(m.data.test, "0");
  assert.match(m.data.sent_at, /^\d+$/);
  assert.equal(m.android.ttl, "60s");
  assert.equal(m.android.priority, "HIGH");
  assert.equal(m.notification, undefined, "data-only message");
});

test("send test uses a dummy number and test flag", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  fcmCalls.length = 0;
  const r = await call(env, "/send", { key, test: true });
  assert.equal(r.status, 200);
  assert.equal(fcmCalls[0].data.test, "1");
  assert.equal(fcmCalls[0].data.number, "+910000000000");
});

test("send validates key and numbers", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  assert.equal((await call(env, "/send", { key: "stp_" + "0".repeat(48), numbers: ["+917506439739"] })).status, 401);
  assert.equal((await call(env, "/send", { key: "nope", numbers: ["+917506439739"] })).status, 401);
  assert.equal((await call(env, "/send", { key, numbers: ["abc"] })).status, 400);
  assert.equal((await call(env, "/send", { key, numbers: [] })).status, 400);
  assert.equal((await call(env, "/send", { key, numbers: ["+91 750"] })).status, 400);
  fcmCalls.length = 0;
  const r = await call(env, "/send", { key, numbers: ["+911111111111", "+912222222222", "+913333333333", "+914444444444"] });
  assert.deepEqual(await r.json(), { sent: 3 }, "max 3 numbers");
});

test("re-pairing replaces the old computer's key", async () => {
  const { env, reg } = await setup();
  const k1 = (await (await call(env, "/pair", { code: reg.code })).json()).key;
  const nc = await (await call(env, "/code", { device_id: reg.device_id, device_secret: reg.device_secret })).json();
  const k2 = (await (await call(env, "/pair", { code: nc.code })).json()).key;
  assert.equal((await call(env, "/send", { key: k1, numbers: ["+917506439739"] })).status, 401);
  assert.equal((await call(env, "/send", { key: k2, numbers: ["+917506439739"] })).status, 200);
});

test("status shows linked after pairing", async () => {
  const { env, reg } = await setup();
  const dev = { device_id: reg.device_id, device_secret: reg.device_secret };
  assert.deepEqual(await (await call(env, "/status", dev)).json(), { linked: false });
  await call(env, "/pair", { code: reg.code });
  assert.deepEqual(await (await call(env, "/status", dev)).json(), { linked: true });
  assert.equal((await call(env, "/status", { ...dev, device_secret: "wrong" })).status, 401);
});

test("token update changes where messages go", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  const r = await call(env, "/token", { device_id: reg.device_id, device_secret: reg.device_secret, fcm_token: "n".repeat(40) });
  assert.equal(r.status, 200);
  fcmCalls.length = 0;
  await call(env, "/send", { key, numbers: ["+917506439739"] });
  assert.equal(fcmCalls[0].token, "n".repeat(40));
});

test("a dead phone (FCM 404) is forgotten and reported", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  fcmStatus = 404;
  const r = await call(env, "/send", { key, numbers: ["+917506439739"] });
  fcmStatus = 200;
  assert.equal(r.status, 410);
  assert.equal((await call(env, "/send", { key, numbers: ["+917506439739"] })).status, 401);
});

test("missing or broken Firebase secret gives a clear error", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  env.FIREBASE_SERVICE_ACCOUNT = undefined;
  assert.equal((await call(env, "/send", { key, numbers: ["+917506439739"] })).status, 503);
  env.FIREBASE_SERVICE_ACCOUNT = "not json";
  assert.equal((await call(env, "/send", { key, numbers: ["+917506439739"] })).status, 503);
});

test("access token is reused between sends", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  const before = tokenCalls;
  await call(env, "/send", { key, numbers: ["+917506439739"] });
  await call(env, "/send", { key, numbers: ["+917506439739"] });
  assert.ok(tokenCalls - before <= 1);
});

test("no phone numbers in the database", async () => {
  const { env, reg } = await setup();
  const { key } = await (await call(env, "/pair", { code: reg.code })).json();
  await call(env, "/send", { key, numbers: ["+917506439739"] });
  const dump = JSON.stringify([
    env.DB.raw.prepare("SELECT * FROM devices").all(),
    env.DB.raw.prepare("SELECT * FROM links").all(),
    env.DB.raw.prepare("SELECT * FROM attempts").all()
  ]);
  assert.ok(!dump.includes("7506439739"));
});

test("health page and bad routes", async () => {
  const env = { DB: makeDb() };
  const ok = await worker.fetch(new Request("https://x.test/"), env, ctx);
  assert.equal(ok.status, 200);
  assert.equal((await call(env, "/nope", {})).status, 404);
  const get = await worker.fetch(new Request("https://x.test/send"), env, ctx);
  assert.equal(get.status, 405);
});
