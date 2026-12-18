package com.ma.phonebridge

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent

/**
 * Execution boundary for commands explicitly approved in the MA admin portal.
 * No command polling or action execution is enabled until authenticated enrollment
 * and server-side approval checks are implemented and verified.
 */
class PhoneBridgeAccessibilityService : AccessibilityService() {
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
}
