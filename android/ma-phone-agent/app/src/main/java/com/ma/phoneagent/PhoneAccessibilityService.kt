package com.ma.phoneagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class PhoneAccessibilityService : AccessibilityService() {
    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}
    override fun onServiceConnected() { instance = this }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun execute(action: String, payload: JSONObject): JSONObject {
        val latch = CountDownLatch(1)
        var response = JSONObject().put("ok", false).put("action", action).put("errorCode", "ACTION_TIMEOUT")
        mainHandler.post {
            try {
                when (action) {
                    "tap", "swipe" -> startGesture(action, payload) { ok ->
                        response = result(action, ok)
                        latch.countDown()
                    }
                    else -> {
                        val ok = when (action) {
                            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
                            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
                            "open_app" -> {
                                val intent = packageManager.getLaunchIntentForPackage(payload.getString("packageName"))
                                if (intent == null) false else {
                                    intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                                    startActivity(intent)
                                    true
                                }
                            }
                            "type_text" -> {
                                val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                                val args = Bundle().apply {
                                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, payload.getString("text"))
                                }
                                node?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) == true
                            }
                            else -> false
                        }
                        response = result(action, ok)
                        latch.countDown()
                    }
                }
            } catch (_: Exception) {
                response = JSONObject().put("ok", false).put("action", action).put("errorCode", "ACTION_EXCEPTION")
                latch.countDown()
            }
        }
        if (!latch.await(5, TimeUnit.SECONDS)) return response
        return response
    }

    private fun result(action: String, ok: Boolean) = JSONObject()
        .put("ok", ok).put("action", action)
        .put("errorCode", if (ok) JSONObject.NULL else "ANDROID_ACTION_REJECTED")

    private fun startGesture(action: String, payload: JSONObject, callback: (Boolean) -> Unit) {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        (getSystemService(WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(metrics)
        val x1 = if (action == "tap") payload.getDouble("x") else payload.getDouble("x1")
        val y1 = if (action == "tap") payload.getDouble("y") else payload.getDouble("y1")
        val x2 = if (action == "tap") x1 else payload.getDouble("x2")
        val y2 = if (action == "tap") y1 else payload.getDouble("y2")
        val duration = if (action == "tap") 80L else payload.getLong("durationMs").coerceIn(100, 2000)
        val path = Path().apply {
            moveTo((x1 * metrics.widthPixels).toFloat(), (y1 * metrics.heightPixels).toFloat())
            lineTo((x2 * metrics.widthPixels).toFloat(), (y2 * metrics.heightPixels).toFloat())
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, duration)).build()
        val accepted = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) { callback(true) }
            override fun onCancelled(gestureDescription: GestureDescription?) { callback(false) }
        }, null)
        if (!accepted) callback(false)
    }

    companion object {
        @Volatile var instance: PhoneAccessibilityService? = null
    }
}
