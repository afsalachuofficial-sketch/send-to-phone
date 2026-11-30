package io.github.afsalachuofficialsketch.sendtophone

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

class MessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val number = data["number"] ?: return
        val sentAt = data["sent_at"]?.toLongOrNull()

        // Drop anything older than 1 minute.
        if (sentAt != null && System.currentTimeMillis() - sentAt > 60_000L) return
        // Only digits and a leading + may ever reach the dialer.
        if (!Regex("^\\+?[0-9]{7,15}$").matches(number)) return

        if (data["test"] == "1") Notifier.showTest(this) else Notifier.showNumber(this, number)
    }

    override fun onNewToken(token: String) {
        // Google changed this phone's push address: tell the relay (if we are registered).
        val store = Store(this)
        val id = store.deviceId
        val secret = store.deviceSecret
        if (id == null || secret == null) return
        Thread {
            try {
                val r = Relay.post(
                    "/token",
                    JSONObject().put("device_id", id).put("device_secret", secret).put("fcm_token", token)
                )
                if (r.status == 200) store.sentToken = token
            } catch (e: Exception) {
                // The app retries every time it is opened.
            }
        }.start()
    }
}
