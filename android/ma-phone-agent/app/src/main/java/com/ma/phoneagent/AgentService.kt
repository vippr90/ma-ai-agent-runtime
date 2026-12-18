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
        startForeground(42, notification())
        executor.scheduleWithFixedDelay({ if (!stopped) pollOnce() }, 0, 5, TimeUnit.SECONDS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        stopped = true
        executor.shutdownNow()
        super.onDestroy()
    }

    private fun pollOnce() {
        val base = getSharedPreferences("ma_phone_agent", MODE_PRIVATE).getString("endpoint", "") ?: ""
        val token = SecureTokenStore.read(this) ?: return
        if (!base.startsWith("https://")) return
        runCatching { request("$base/v1/device/heartbeat", token, "POST") }
        val response = runCatching { request("$base/v1/device/commands", token, "GET") }.getOrNull() ?: return
        val command = runCatching { JSONObject(response).optJSONObject("command") }.getOrNull() ?: return
        if (command == null) return
        val id = command.optString("id")
        val action = command.optString("action")
        val payload = command.optJSONObject("payload") ?: JSONObject()
        val service = PhoneAccessibilityService.instance
        val result = if (service == null) JSONObject().put("ok", false).put("errorCode", "ACCESSIBILITY_SERVICE_DISABLED")
            else service.execute(action, payload)
        val ok = result.optBoolean("ok", false)
        val body = JSONObject().put("status", if (ok) "completed" else "failed")
            .put("result", result).put("errorCode", result.optString("errorCode", ""))
        runCatching { request("$base/v1/device/commands/$id/result", token, "POST", body.toString()) }
    }

    private fun request(url: String, token: String, method: String, body: String? = null): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method; connectTimeout = 8000; readTimeout = 10000
            setRequestProperty("Authorization", "Bearer $token")
            if (body != null) { doOutput = true; setRequestProperty("Content-Type", "application/json") }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray()) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            return stream?.bufferedReader()?.use { it.readText() } ?: "{}"
        } finally { connection.disconnect() }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel("ma_phone_agent", "MA Phone Agent", NotificationManager.IMPORTANCE_LOW))
        }
    }

    private fun notification(): Notification {
        return if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "ma_phone_agent")
            .setContentTitle("MA Phone Agent").setContentText("Secure cloud connection active")
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim).build()
        else @Suppress("DEPRECATION") Notification.Builder(this)
            .setContentTitle("MA Phone Agent").setContentText("Secure cloud connection active")
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim).build()
    }
}
