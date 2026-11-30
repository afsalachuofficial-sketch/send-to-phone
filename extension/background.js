import { extractNumbers } from "./numbers.js";
import { sendNumbers } from "./relay.js";

const MENU_ID = "send-to-phone";

function flash(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
}

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "📞 Send to phone",
      contexts: ["selection"]
    });
  });
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

// Clicking the toolbar icon opens the settings page.
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_ID) return;

  const numbers = extractNumbers(info.selectionText);
  if (numbers.length === 0) {
    flash("!", "#d93025"); // no phone number in the selection
    return;
  }

  const result = await sendNumbers(numbers);
  if (result === "ok") {
    flash("✓", "#188038");
  } else if (result === "not_linked" || result === "phone_gone") {
    flash("LINK", "#d93025");
    chrome.runtime.openOptionsPage(); // pair again
  } else {
    flash("ERR", "#d93025"); // internet or server problem
  }
});
