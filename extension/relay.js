// Talks to the Send to Phone relay.
export const RELAY = "https://send-to-phone.afsalachu.workers.dev";

export async function getKey() {
  const { key } = await chrome.storage.local.get("key");
  return key || null;
}

export async function setKey(key) {
  if (key) await chrome.storage.local.set({ key });
  else await chrome.storage.local.remove("key");
}

async function post(path, body) {
  const res = await fetch(RELAY + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
}

// Swap the 6-digit code shown on the phone for a private key. Returns { ok, error }.
export async function pair(code) {
  const r = await post("/pair", { code });
  if (r.status === 200 && r.json && r.json.key) {
    await setKey(r.json.key);
    return { ok: true };
  }
  if (r.status === 429) return { ok: false, error: "Too many wrong tries. Wait 10 minutes and try again." };
  if (r.status === 400) return { ok: false, error: "The code must be 6 digits." };
  return { ok: false, error: "That code is wrong or has expired. Tap \"New code\" in the phone app and try again." };
}

// Returns "ok", "not_linked", "phone_gone", "busy" or "error".
async function send(body) {
  const key = await getKey();
  if (!key) return "not_linked";
  let r;
  try {
    r = await post("/send", { key, ...body });
  } catch {
    return "error";
  }
  if (r.status === 200) return "ok";
  if (r.status === 401) { await setKey(null); return "not_linked"; }
  if (r.status === 410) { await setKey(null); return "phone_gone"; }
  if (r.status === 429) return "busy";
  return "error";
}

export const sendNumbers = (numbers) => send({ numbers });
export const sendTest = () => send({ test: true });
