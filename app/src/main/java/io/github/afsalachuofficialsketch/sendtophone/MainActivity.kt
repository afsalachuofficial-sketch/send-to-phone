package io.github.afsalachuofficialsketch.sendtophone

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : Activity() {

    private lateinit var store: Store
    private val handler = Handler(Looper.getMainLooper())
    private val syncing = AtomicBoolean(false)
    private var resumed = false

    private lateinit var statusView: TextView
    private lateinit var codeView: TextView
    private lateinit var codeHint: TextView
    private lateinit var newCodeButton: Button
    private lateinit var notifButton: Button
    private lateinit var notifNote: TextView

    private val poll = object : Runnable {
        override fun run() {
            if (!resumed) return
            sync(false)
            handler.postDelayed(this, 5000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        setContentView(buildUi())
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        showStored()
        updateNotifState()
        handler.removeCallbacks(poll)
        handler.post(poll)
    }

    override fun onPause() {
        super.onPause()
        resumed = false
        handler.removeCallbacks(poll)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        updateNotifState()
    }

    // ---------- screen ----------

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics
    ).toInt()

    private fun text(s: String, sp: Float, bold: Boolean = false, color: Int = Color.parseColor("#222222")): TextView {
        val t = TextView(this)
        t.text = s
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        t.setTextColor(color)
        if (bold) t.setTypeface(t.typeface, Typeface.BOLD)
        return t
    }

    private fun buildUi(): View {
        val col = LinearLayout(this)
        col.orientation = LinearLayout.VERTICAL
        col.setPadding(dp(24), dp(40), dp(24), dp(32))

        col.addView(text("Send to Phone", 28f, true))

        statusView = text("Starting…", 16f, false, Color.parseColor("#555555"))
        statusView.setPadding(0, dp(8), 0, dp(24))
        col.addView(statusView)

        codeView = text("", 48f, true, Color.parseColor("#1E7E5A"))
        codeView.typeface = Typeface.MONOSPACE
        codeView.letterSpacing = 0.15f
        codeView.gravity = Gravity.CENTER
        col.addView(codeView, LinearLayout.LayoutParams(-1, -2))

        codeHint = text(
            "Type this code in the Send to Phone extension on your computer.\nIt works once and expires in 10 minutes.",
            14f, false, Color.parseColor("#555555")
        )
        codeHint.gravity = Gravity.CENTER
        codeHint.setPadding(0, dp(8), 0, dp(16))
        col.addView(codeHint)

        newCodeButton = Button(this)
        newCodeButton.text = "New code"
        newCodeButton.setOnClickListener { requestNewCode() }
        col.addView(newCodeButton)

        col.addView(text("Notifications", 18f, true).also { it.setPadding(0, dp(32), 0, dp(4)) })
        notifNote = text("", 14f, false, Color.parseColor("#555555"))
        col.addView(notifNote)
        notifButton = Button(this)
        notifButton.text = "Open notification settings"
        notifButton.setOnClickListener {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            )
        }
        col.addView(notifButton)

        val (phoneName, steps) = BrandHelp.steps()
        col.addView(text("Keep it working", 18f, true).also { it.setPadding(0, dp(32), 0, dp(4)) })
        col.addView(
            text(
                "Some phones stop apps in the background, so numbers arrive late or never. " +
                    "Steps for your phone ($phoneName):",
                14f, false, Color.parseColor("#555555")
            )
        )
        val stepsView = text(steps, 15f)
        stepsView.setPadding(0, dp(8), 0, dp(8))
        col.addView(stepsView)
        val battery = Button(this)
        battery.text = "Open battery settings"
        battery.setOnClickListener {
            try {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (e: Exception) {
                startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                        .setData(android.net.Uri.fromParts("package", packageName, null))
                )
            }
        }
        col.addView(battery)

        val sv = ScrollView(this)
        sv.addView(col)
        return sv
    }

    private fun updateNotifState() {
        val nm = getSystemService(NotificationManager::class.java)
        val ok = nm.areNotificationsEnabled()
        notifNote.text = if (ok) "Notifications are allowed ✓" else "Notifications are OFF. Turn them on or numbers won't show up."
        notifButton.visibility = if (ok) View.GONE else View.VISIBLE
    }

    private fun showStored() {
        val code = store.code
        if (code != null && store.codeExpires > System.currentTimeMillis()) {
            codeView.text = code
        }
    }

    private fun render(linked: Boolean?, error: String?) {
        runOnUiThread {
            when {
                error != null -> statusView.text = error
                linked == true -> statusView.text = "Linked to a computer ✓"
                linked == false -> statusView.text = "Not linked yet"
            }
            val code = store.code
            val valid = code != null && store.codeExpires > System.currentTimeMillis()
            val showCode = valid && linked != true
            codeView.visibility = if (showCode) View.VISIBLE else View.GONE
            codeHint.visibility = if (showCode) View.VISIBLE else View.GONE
            if (showCode) codeView.text = code
            newCodeButton.text = if (linked == true) "Link a different computer" else "New code"
        }
    }

    // ---------- talking to the relay ----------

    private fun requestNewCode() {
        Thread {
            try {
                val id = store.deviceId
                val secret = store.deviceSecret
                if (id == null || secret == null) {
                    sync(true)
                    return@Thread
                }
                val r = Relay.post("/code", JSONObject().put("device_id", id).put("device_secret", secret))
                if (r.status == 200 && r.json != null) {
                    store.code = r.json.getString("code")
                    store.codeExpires = System.currentTimeMillis() + r.json.getLong("expires_in") * 1000
                    render(false, null)
                } else if (r.status == 401) {
                    store.clearIdentity()
                    sync(true)
                } else {
                    render(null, "Could not get a code. Check your internet and try again.")
                }
            } catch (e: Exception) {
                render(null, "Could not reach the server. Check your internet.")
            }
        }.start()
    }

    /** Registers this phone if needed, keeps the push address fresh and checks the link status. */
    private fun sync(force: Boolean) {
        if (!syncing.compareAndSet(false, true)) return
        Thread {
            try {
                val token = Tasks.await(FirebaseMessaging.getInstance().token)
                var id = store.deviceId
                var secret = store.deviceSecret

                if (id == null || secret == null) {
                    val r = Relay.post("/register", JSONObject().put("fcm_token", token))
                    if (r.status == 200 && r.json != null) {
                        store.deviceId = r.json.getString("device_id")
                        store.deviceSecret = r.json.getString("device_secret")
                        store.code = r.json.getString("code")
                        store.codeExpires = System.currentTimeMillis() + r.json.getLong("expires_in") * 1000
                        store.sentToken = token
                        render(false, null)
                    } else if (r.status == 429) {
                        render(null, "Server is busy. Try again in a minute.")
                    } else {
                        render(null, "Could not set up. Check your internet and reopen the app.")
                    }
                    return@Thread
                }

                if (store.sentToken != token) {
                    val t = Relay.post(
                        "/token",
                        JSONObject().put("device_id", id).put("device_secret", secret).put("fcm_token", token)
                    )
                    if (t.status == 200) store.sentToken = token
                }

                val s = Relay.post("/status", JSONObject().put("device_id", id).put("device_secret", secret))
                if (s.status == 401) {
                    // The server no longer knows this phone (for example it was reset): start again.
                    store.clearIdentity()
                    syncing.set(false)
                    sync(true)
                    return@Thread
                }
                if (s.status != 200 || s.json == null) {
                    render(null, "Could not reach the server. Check your internet.")
                    return@Thread
                }
                val linked = s.json.optBoolean("linked", false)

                // Need a fresh code?
                if (!linked && (store.code == null || store.codeExpires <= System.currentTimeMillis())) {
                    val c = Relay.post("/code", JSONObject().put("device_id", id).put("device_secret", secret))
                    if (c.status == 200 && c.json != null) {
                        store.code = c.json.getString("code")
                        store.codeExpires = System.currentTimeMillis() + c.json.getLong("expires_in") * 1000
                    }
                }
                render(linked, null)
            } catch (e: Exception) {
                render(null, "Could not reach the server. Check your internet.")
            } finally {
                syncing.set(false)
            }
        }.start()
    }
}
