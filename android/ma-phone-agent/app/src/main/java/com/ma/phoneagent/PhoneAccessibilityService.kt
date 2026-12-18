package com.ma.phoneagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class PhoneAccessibilityService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}
    override fun onServiceConnected() { instance = this }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun execute(action: String, payload: JSONObject): JSONObject {
        return try {
            val ok = when (action) {
                "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
                "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
                "open_app" -> {
                    val intent = packageManager.getLaunchIntentForPackage(payload.getString("packageName"))
                    if (intent == null) false else { intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(intent); true }
                }
                "tap" -> gesture(payload.getDouble("x"), payload.getDouble("y"), payload.getDouble("x"), payload.getDouble("y"), 80)
                "swipe" -> gesture(payload.getDouble("x1"), payload.getDouble("y1"), payload.getDouble("x2"), payload.getDouble("y2"), payload.getLong("durationMs"))
                "type_text" -> {
                    val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                    val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, payload.getString("text")) }
                    node?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) == true
                }
                "capture_screen" -> false // Requires a separately user-authorized MediaProjection session.
                else -> false
            }
            JSONObject().put("ok", ok).put("action", action)
                .put("errorCode", if (ok) JSONObject.NULL else if (action == "capture_screen") "MEDIA_PROJECTION_NOT_GRANTED" else "ANDROID_ACTION_REJECTED")
        } catch (error: Exception) {
            JSONObject().put("ok", false).put("action", action).put("errorCode", "ACTION_EXCEPTION")
        }
    }

    private fun gesture(x1: Double, y1: Double, x2: Double, y2: Double, duration: Long): Boolean {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        (getSystemService(WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(metrics)
        val path = Path().apply {
            moveTo((x1 * metrics.widthPixels).toFloat(), (y1 * metrics.heightPixels).toFloat())
            lineTo((x2 * metrics.widthPixels).toFloat(), (y2 * metrics.heightPixels).toFloat())
        }
        val latch = CountDownLatch(1)
        var completed = false
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, duration.coerceIn(80, 2000))).build()
        result = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) { result = true; latch.countDown() }
            override fun onCancelled(gestureDescription: GestureDescription?) { latch.countDown() }
        }, null)
        if (!result) return false
        latch.await(3, TimeUnit.SECONDS)
        return result
    }

    companion object {
        @Volatile var instance: PhoneAccessibilityService? = null
    }
}
