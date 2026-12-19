package com.hearth.client

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * The only JavaScript interface injected into the WebView. Every method has a
 * narrow, non-privileged purpose. It cannot read or write files, cookies,
 * tokens, local storage, or arbitrary URLs.
 *
 * The bridge is also registered under "HearthShell" because the API contract
 * names that object while the shell/design documents use "hearthShell".
 */
class HearthBridge(
    private val activity: MainActivity,
    private val serverUrl: String,
    private val webViewProvider: () -> WebView?,
    private val onSwitchServer: () -> Unit,
    private val requestNotificationPermission: () -> Unit,
    private val onBackDepth: (Int) -> Unit = {},
    private val onMediaAutoplay: (Boolean) -> Unit = {},
) {
    @JavascriptInterface
    fun notify(title: String?, body: String?, link: String?) {
        val safeTitle = clean(title, fallback = "Hearth", maxLength = 120)
        val safeBody = clean(body, fallback = "", maxLength = 600)
        val safeLink = link?.trim()?.takeIf { it.isNotEmpty() }?.take(2048)

        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
            if (!isTrustedPage()) return@runOnUiThread
            HearthNotifications.ensureChannel(activity)

            val needsRuntimePermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    activity,
                    Manifest.permission.POST_NOTIFICATIONS,
                ) != PackageManager.PERMISSION_GRANTED
            if (needsRuntimePermission) {
                requestNotificationPermission()
                return@runOnUiThread
            }
            if (!NotificationManagerCompat.from(activity).areNotificationsEnabled()) {
                Toast.makeText(
                    activity,
                    "系统通知已关闭，请在系统设置中开启 Hearth 通知",
                    Toast.LENGTH_SHORT,
                ).show()
                return@runOnUiThread
            }
            HearthNotifications.show(activity, safeTitle, safeBody, safeLink)
        }
    }

    @JavascriptInterface
    fun switchServer() {
        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
            if (!isTrustedPage()) return@runOnUiThread
            onSwitchServer()
        }
    }

    @JavascriptInterface
    fun getServer(): String = serverUrl

    @JavascriptInterface
    fun setBackDepth(depth: Int) {
        val safe = depth.coerceIn(0, 1000)
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) onBackDepth(safe)
        }
    }

    @JavascriptInterface
    fun setMediaAutoplay(enabled: Boolean) {
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) onMediaAutoplay(enabled)
        }
    }

    private fun isTrustedPage(): Boolean {
        val currentUrl = webViewProvider()?.url ?: return false
        return ServerProbe.isTrustedPage(currentUrl, serverUrl)
    }

    private fun clean(value: String?, fallback: String, maxLength: Int): String {
        val text = value?.replace('\u0000', ' ')?.trim().orEmpty()
        return text.take(maxLength).ifBlank { fallback }
    }
}
