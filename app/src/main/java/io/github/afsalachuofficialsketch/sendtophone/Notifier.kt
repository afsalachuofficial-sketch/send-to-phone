package io.github.afsalachuofficialsketch.sendtophone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri

object Notifier {
    // Pop-up on screen, no sound, short vibration.
    private const val CHANNEL = "calls_v1"

    private fun ensureChannel(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) != null) return
        val ch = NotificationChannel(CHANNEL, "Numbers to call", NotificationManager.IMPORTANCE_HIGH)
        ch.description = "Shows a number you sent from your computer. Tap it to open the dialer."
        ch.setSound(null, null)
        ch.enableVibration(true)
        ch.vibrationPattern = longArrayOf(0, 150)
        nm.createNotificationChannel(ch)
    }

    fun showNumber(context: Context, number: String) {
        ensureChannel(context)
        val dial = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val id = (System.currentTimeMillis() % Int.MAX_VALUE).toInt()
        val pi = PendingIntent.getActivity(context, id, dial, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(pretty(number))
            .setContentText("Tap to open the dialer")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_CALL)
            .setTimeoutAfter(10 * 60 * 1000L)
            .build()
        context.getSystemService(NotificationManager::class.java).notify(id, n)
    }

    fun showTest(context: Context) {
        ensureChannel(context)
        val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val id = (System.currentTimeMillis() % Int.MAX_VALUE).toInt()
        val pi = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("It works ✓")
            .setContentText("Your phone and computer are linked.")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setTimeoutAfter(10 * 60 * 1000L)
            .build()
        context.getSystemService(NotificationManager::class.java).notify(id, n)
    }

    private fun pretty(number: String): String {
        if (number.startsWith("+91") && number.length == 13) {
            return "+91 " + number.substring(3, 8) + " " + number.substring(8)
        }
        return number
    }
}
