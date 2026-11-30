import { getKey, setKey, pair, sendTest } from "./relay.js";

const $ = (id) => document.getElementById(id);

async function show() {
  const linked = !!(await getKey());
  $("linkCard").classList.toggle("hidden", linked);
  $("linkedCard").classList.toggle("hidden", !linked);
  $("unlinkCard").classList.toggle("hidden", !linked);
}

$("code").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
});
$("code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("link").click();
});

$("link").addEventListener("click", async () => {
  const msg = $("linkMsg");
  const code = $("code").value.trim();
  msg.className = "msg";
  if (code.length !== 6) {
    msg.className = "msg bad";
    msg.textContent = "Type the 6-digit code from the phone app.";
    return;
  }
  msg.textContent = "Linking...";
  try {
    const r = await pair(code);
    if (r.ok) {
      $("code").value = "";
      msg.textContent = "";
      await show();
    } else {
      msg.className = "msg bad";
      msg.textContent = r.error;
    }
  } catch {
    msg.className = "msg bad";
    msg.textContent = "Could not reach the server. Check your internet and try again.";
  }
});

$("test").addEventListener("click", async () => {
  const msg = $("testMsg");
  msg.className = "msg";
  msg.textContent = "Sending...";
  const r = await sendTest();
  if (r === "ok") {
    msg.className = "msg ok";
    msg.textContent = "Sent. Check your phone. If nothing arrives, see \"Keep it working\" in the phone app.";
  } else if (r === "not_linked" || r === "phone_gone") {
    msg.className = "msg bad";
    msg.textContent = "Your phone is not linked any more. Link it again.";
    await show();
  } else if (r === "busy") {
    msg.className = "msg bad";
    msg.textContent = "Too many sends in a short time. Wait a minute.";
  } else {
    msg.className = "msg bad";
    msg.textContent = "Could not send. Check your internet connection and try again.";
  }
});

$("unlink").addEventListener("click", async () => {
  if (!confirm("Unlink this computer from your phone?")) return;
  await setKey(null);
  await show();
});

// If the key disappears (for example the phone was re-linked elsewhere), refresh the screen.
chrome.storage.onChanged.addListener(show);
show();
