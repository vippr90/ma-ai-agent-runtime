package com.ma.phoneagent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AgentService : Service() {
    private val executor = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var stopped = false

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(42, notification("Starting secure cloud connection"))
        executor.scheduleWithFixedDelay({
            if (!stopped) runCatching { pollOnce() }.onFailure { recordStatus("Connection error: ${it.message ?: it.javaClass.simpleName}") }
        }, 0, 10, TimeUnit.SECONDS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        stopped = true
        executor.shutdownNow()
        super.onDestroy()
    }

    private fun recordStatus(message: String) {
        getSharedPreferences("ma_phone_agent", MODE_PRIVATE).edit()
            .putString("agent_status", message)
            .putLong("agent_status_at", System.currentTimeMillis())
            .apply()
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(42, notification(message))
    }

    private fun pollOnce() {
        val prefs = getSharedPreferences("ma_phone_agent", MODE_PRIVATE)
        val base = (prefs.getString("endpoint", "") ?: "").trimEnd('/')
        val token = SecureTokenStore.read(this) ?: run {
            recordStatus("Not enrolled: device token is missing")
            return
        }
        if (!base.startsWith("https://")) {
            recordStatus("Invalid cloud endpoint: HTTPS is required")
            return
        }

        // Heartbeat is explicit so the Cloud inventory proves the agent is alive,
        // even when there are no commands waiting in the queue.
        request("$base/v1/device/heartbeat", token, "POST", "{}")
        recordStatus("Cloud connected • heartbeat received")

        val response = request("$base/v1/device/commands", token, "GET")
        val command = JSONObject(response).optJSONObject("command") ?: return
        val id = command.optString("id")
        val action = command.optString("action")
        val payload = command.optJSONObject("payload") ?: JSONObject()
        val accessibility = PhoneAccessibilityService.instance
        val result = if (accessibility == null) JSONObject().put("ok", false).put("errorCode", "ACCESSIBILITY_SERVICE_DISABLED")
            else accessibility.execute(action, payload)
        val ok = result.optBoolean("ok", false)
        val body = JSONObject().put("status", if (ok) "completed" else "failed")
            .put("result", result).put("errorCode", result.optString("errorCode", ""))
        request("$base/v1/device/commands/$id/result", token, "POST", body.toString())
        recordStatus(if (ok) "Cloud connected • last command completed" else "Cloud connected • command failed: ${result.optString("errorCode")}")
    }

    private fun request(url: String, token: String, method: String, body: String? = null): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 8000
            readTimeout = 10000
            setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray()) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
            if (code !in 200..299) {
                val detail = runCatching { JSONObject(response).optString("error", "HTTP $code") }.getOrDefault("HTTP $code")
                throw IllegalStateException("$detail (HTTP $code)")
            }
            return response
        } finally {
            connection.disconnect()
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel("ma_phone_agent", "MA Phone Agent", NotificationManager.IMPORTANCE_LOW))
        }
    }

    private fun notification(message: String): Notification {
        return if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "ma_phone_agent")
            .setContentTitle("MA Phone Agent").setContentText(message)
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim).build()
        else @Suppress("DEPRECATION") Notification.Builder(this)
            .setContentTitle("MA Phone Agent").setContentText(message)
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim).build()
    }
}
