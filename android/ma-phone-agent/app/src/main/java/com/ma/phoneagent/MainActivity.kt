package com.ma.phoneagent

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

class MainActivity : Activity() {
    private lateinit var endpoint: EditText
    private lateinit var deviceName: EditText
    private lateinit var pairingSecret: EditText
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 32, 32, 32)
        }
        endpoint = EditText(this).apply {
            hint = "Cloud endpoint"
            setText(getSharedPreferences("ma_phone_agent", MODE_PRIVATE).getString("endpoint", "https://ma-phone-bridge.vippr90.workers.dev"))
        }
        deviceName = EditText(this).apply { hint = "Device name"; setText(android.os.Build.MODEL) }
        pairingSecret = EditText(this).apply {
            hint = "One-time pairing secret"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        status = TextView(this).apply {
            text = "1. Enroll this phone. 2. Enable MA accessibility service in Android Settings. 3. Start Agent."
        }
        val enroll = Button(this).apply { text = "Enroll phone" }
        val start = Button(this).apply { text = "Start cloud agent" }
        val accessibility = Button(this).apply { text = "Open Accessibility settings" }
        val stop = Button(this).apply { text = "Stop cloud agent" }
        listOf(endpoint, deviceName, pairingSecret, enroll, accessibility, start, stop, status).forEach(layout::addView)
        setContentView(layout)

        enroll.setOnClickListener { enroll() }
        accessibility.setOnClickListener {
            startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        start.setOnClickListener {
            if (SecureTokenStore.read(this).isNullOrBlank()) {
                status.text = "Enroll this phone first."
                return@setOnClickListener
            }
            getSharedPreferences("ma_phone_agent", MODE_PRIVATE).edit()
                .putString("endpoint", endpoint.text.toString().trim()).apply()
            startForegroundService(Intent(this, AgentService::class.java))
            status.text = "Agent started. Enable the accessibility service if it is not already enabled."
        }
        stop.setOnClickListener {
            stopService(Intent(this, AgentService::class.java))
            status.text = "Agent stopped."
        }
    }

    /**
     * A stable installation UUID lets the Cloud Worker re-authenticate this same
     * installation instead of creating a new device row on every reinstall/enroll.
     * It is not a credential; the per-enrollment device token remains Keystore-backed.
     */
    private fun installationId(): String {
        val prefs = getSharedPreferences("ma_phone_agent", MODE_PRIVATE)
        val existing = prefs.getString("installation_id", null)
        if (!existing.isNullOrBlank()) return existing
        val created = UUID.randomUUID().toString()
        prefs.edit().putString("installation_id", created).commit()
        return created
    }

    private fun enroll() {
        val base = endpoint.text.toString().trim().trimEnd('/')
        val secret = pairingSecret.text.toString()
        val name = deviceName.text.toString().ifBlank { android.os.Build.MODEL }
        if (!base.startsWith("https://") || secret.isBlank()) {
            status.text = "HTTPS endpoint and pairing secret are required."
            return
        }
        status.text = "Enrolling…"
        Thread {
            try {
                val connection = (URL("$base/v1/devices/enroll").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10000
                    readTimeout = 15000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("X-MA-Pairing-Secret", secret)
                }
                connection.outputStream.use {
                    val body = JSONObject()
                        .put("name", name)
                        .put("appVersion", BuildConfig.VERSION_NAME)
                        .put("installationId", installationId())
                    it.write(body.toString().toByteArray(Charsets.UTF_8))
                }
                val code = connection.responseCode
                val response = (if (code in 200..299) connection.inputStream else connection.errorStream)
                    ?.bufferedReader()?.use { it.readText() } ?: "{}"
                if (code !in 200..299) throw IllegalStateException("Enrollment failed (HTTP $code)")
                val result = JSONObject(response)
                SecureTokenStore.save(this, result.getString("deviceToken"))
                getSharedPreferences("ma_phone_agent", MODE_PRIVATE).edit().putString("endpoint", base).apply()
                runOnUiThread {
                    pairingSecret.text.clear()
                    val registration = if (result.optBoolean("reused", false))
                        "Existing device registration securely renewed."
                    else "New device registration created."
                    status.text = "Enrolled. Device ID: " + result.getString("deviceId") +
                        "\n" + registration +
                        "\nEnable MA Phone Agent in Accessibility settings, then start the agent."
                }
                connection.disconnect()
            } catch (error: Exception) {
                runOnUiThread { status.text = error.message ?: "Enrollment failed." }
            }
        }.start()
    }
}
