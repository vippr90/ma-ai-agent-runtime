package com.ma.phonebridge

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(40, 56, 40, 40)
        }
        layout.addView(TextView(this).apply {
            text = "MA PhoneBridge\n\nĐiều khiển điện thoại qua Cloud, không cần PC hoặc ADB.\n\nBản Android Agent đang trong giai đoạn dựng lại; chưa bật kết nối cho đến khi hoàn tất ghép nối an toàn."
            textSize = 18f
        })
        layout.addView(Button(this).apply {
            text = "Mở cài đặt Trợ năng"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        })
        setContentView(layout)
    }
}
