package io.github.afsalachuofficialsketch.sendtophone

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Talks to the free relay (a Cloudflare Worker). Always call from a background thread. */
object Relay {
    const val BASE = "https://send-to-phone.afsalachu.workers.dev"

    class Reply(val status: Int, val json: JSONObject?)

    fun post(path: String, body: JSONObject): Reply {
        val c = URL(BASE + path).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"
            c.connectTimeout = 10_000
            c.readTimeout = 10_000
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
            val status = c.responseCode
            val stream = if (status in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            val json = try { JSONObject(text) } catch (e: Exception) { null }
            return Reply(status, json)
        } finally {
            c.disconnect()
        }
    }
}

/** Small private storage for this phone's identity. */
class Store(context: Context) {
    private val p = context.applicationContext.getSharedPreferences("stp", Context.MODE_PRIVATE)

    var deviceId: String?
        get() = p.getString("device_id", null)
        set(v) { p.edit().putString("device_id", v).apply() }
    var deviceSecret: String?
        get() = p.getString("device_secret", null)
        set(v) { p.edit().putString("device_secret", v).apply() }
    var code: String?
        get() = p.getString("code", null)
        set(v) { p.edit().putString("code", v).apply() }
    var codeExpires: Long
        get() = p.getLong("code_expires", 0L)
        set(v) { p.edit().putLong("code_expires", v).apply() }
    var sentToken: String?
        get() = p.getString("sent_token", null)
        set(v) { p.edit().putString("sent_token", v).apply() }

    fun clearIdentity() {
        p.edit().clear().apply()
    }
}
