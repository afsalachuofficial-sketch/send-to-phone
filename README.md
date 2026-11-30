# Send to Phone

Select a phone number on your computer, right-click, choose **Send to phone**, and your Android phone shows a notification. Tap it and the number is in the dialer. Free, no accounts, works with Chrome and Brave.

## Set up (about 5 minutes)

### 1. Install the app on your Android phone
1. On your phone, open the [app download](https://github.com/afsalachuofficial-sketch/send-to-phone/releases/download/app-latest/send-to-phone.apk).
2. Android warns that the file could be harmful (it is not on the Play Store). Tap **Download anyway**.
3. Open the file and tap **Install**. If asked, allow your browser to "install unknown apps".
4. Open **Send to Phone** and allow notifications. It shows a 6-digit code.
5. Follow the "Keep it working" steps on the app screen. They are specific to your phone brand and stop it from sleeping the app.

### 2. Install the extension on your computer (Chrome or Brave)
1. Download the [extension zip](https://github.com/afsalachuofficial-sketch/send-to-phone/releases/download/extension-latest/send-to-phone-extension.zip) and unzip it (double-click it).
2. In the browser address bar open `chrome://extensions` (Brave: `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `send-to-phone-extension` folder (the one that contains `manifest.json`).
5. The settings page opens. Type the 6-digit code from the phone and click **Link phone**.
6. Click **Send test notification**. Your phone should show "It works".

### 3. Use it
Select a number, right-click, **Send to phone**, tap the notification.

## Good to know
- One computer and one phone per person. Linking a new computer replaces the old one.
- New phone: install the app on it and link again.
- Phone numbers are passed through to your phone and are never stored or logged.
- Notifications older than one minute are dropped.
- If a number doesn't arrive, check the "Keep it working" steps in the app.

## How it works
- `extension/` Chrome/Brave extension (Manifest V3).
- `relay/` small Cloudflare Worker that swaps pairing codes for keys and forwards numbers to Firebase Cloud Messaging.
- `app/` Android app (Kotlin) that receives the push and opens the dialer.
