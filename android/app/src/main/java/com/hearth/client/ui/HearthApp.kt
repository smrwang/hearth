package com.hearth.client.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hearth.client.ConnectPrefill
import com.hearth.client.Prefs
import com.hearth.client.ServerProbe

/**
 * Single-activity navigation for the shell:
 *
 *   Connect (native Compose)  <──switchServer()──  Web (WebView)
 *          └──────── validated connect / invite ────────┘
 *
 * There is intentionally no native message/community/project UI.
 */
@Composable
fun HearthApp(
    prefill: ConnectPrefill?,
    pendingLink: String?,
    onConsumePrefill: (ConnectPrefill) -> Unit,
    onConsumePendingLink: (String) -> Unit,
) {
    val context = LocalContext.current
    val prefs = remember(context) {
        context.getSharedPreferences(Prefs.NAME, Context.MODE_PRIVATE)
    }

    // Persisted URLs are re-validated before use so a corrupt preference cannot
    // make the WebView load a non-http(s) URL.
    var activeServer by remember {
        mutableStateOf(sanitizeStoredUrl(prefs.getString(Prefs.KEY_SERVER_URL, null)))
    }
    var lastServer by remember {
        mutableStateOf(sanitizeStoredUrl(prefs.getString(Prefs.KEY_LAST_SERVER_URL, null)))
    }
    var invite by rememberSaveable { mutableStateOf<String?>(null) }
    var showWeb by rememberSaveable {
        mutableStateOf(prefill == null && activeServer != null)
    }

    // A hearth://connect link always opens the native connection screen, even
    // if this installation is already connected to another server.
    LaunchedEffect(prefill) {
        if (prefill != null) {
            showWeb = false
        }
    }

    // Defensive fallback if the active server vanished while the Web layer was
    // being restored after process death.
    LaunchedEffect(activeServer) {
        if (activeServer == null) {
            showWeb = false
        }
    }

    if (showWeb && activeServer != null) {
        WebScreen(
            serverUrl = activeServer!!,
            invite = invite,
            pendingLink = pendingLink,
            onConsumePendingLink = onConsumePendingLink,
            onSwitchServer = {
                prefs.edit().remove(Prefs.KEY_SERVER_URL).apply()
                activeServer = null
                invite = null
                showWeb = false
            },
        )
    } else {
        ConnectScreen(
            prefill = prefill,
            lastServerUrl = lastServer,
            onConsumePrefill = onConsumePrefill,
            onConnect = { serverUrl, inviteCode ->
                prefs.edit()
                    .putString(Prefs.KEY_SERVER_URL, serverUrl)
                    .putString(Prefs.KEY_LAST_SERVER_URL, serverUrl)
                    .apply()
                activeServer = serverUrl
                lastServer = serverUrl
                invite = inviteCode
                showWeb = true
            },
        )
    }
}

private fun sanitizeStoredUrl(value: String?): String? {
    if (value.isNullOrBlank()) return null
    return try {
        ServerProbe.normalizeServerUrl(value)
    } catch (e: IllegalArgumentException) {
        null
    }
}
