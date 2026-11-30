package io.github.afsalachuofficialsketch.sendtophone

import android.os.Build

/** Phone makers each kill background apps in their own way; show the right steps. */
object BrandHelp {
    fun steps(): Pair<String, String> {
        val m = (Build.MANUFACTURER ?: "").lowercase()
        val name = (Build.MANUFACTURER ?: "your phone").replaceFirstChar { it.uppercase() } + " " + (Build.MODEL ?: "")
        val text = when {
            m.contains("xiaomi") || m.contains("redmi") || m.contains("poco") ->
                "1. Settings → Apps → Manage apps → Send to Phone → turn ON \"Autostart\".\n" +
                "2. Same page → Battery saver → choose \"No restrictions\".\n" +
                "3. Open the recent-apps screen, long-press the Send to Phone card and tap the lock icon."
            m.contains("oppo") || m.contains("realme") || m.contains("oneplus") ->
                "1. Settings → Apps → App management → Send to Phone → turn ON \"Allow auto-launch\" (if shown).\n" +
                "2. Battery usage → turn ON \"Allow background activity\".\n" +
                "3. Battery → set to \"Don't optimise\" / \"Unrestricted\"."
            m.contains("vivo") || m.contains("iqoo") ->
                "1. Settings → Battery → Background power consumption management → Send to Phone → \"Allow high background power consumption\".\n" +
                "2. Settings → Apps → Autostart → turn ON Send to Phone."
            m.contains("samsung") ->
                "1. Settings → Battery → Background usage limits.\n" +
                "2. Turn OFF \"Put unused apps to sleep\", or add Send to Phone to \"Never sleeping apps\".\n" +
                "3. Settings → Apps → Send to Phone → Battery → Unrestricted."
            m.contains("huawei") || m.contains("honor") ->
                "1. Settings → Apps → App launch → Send to Phone → \"Manage manually\".\n" +
                "2. Turn ON all three: Auto-launch, Secondary launch, Run in background."
            else ->
                "1. Settings → Apps → Send to Phone → Battery.\n" +
                "2. Choose \"Unrestricted\" (or \"Don't optimise\")."
        }
        return name.trim() to text
    }
}
