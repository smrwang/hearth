package com.hearth.client

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import com.hearth.client.ui.HearthApp
import com.hearth.client.ui.HearthTheme

class MainActivity : ComponentActivity() {
    internal val connectPrefillState = mutableStateOf<ConnectPrefill?>(null)
    internal val pendingLinkState = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        HearthNotifications.ensureChannel(this)
        handleIntent(intent)

        setContent {
            val prefill = connectPrefillState.value
            val pendingLink = pendingLinkState.value
            HearthTheme {
                HearthApp(
                    prefill = prefill,
                    pendingLink = pendingLink,
                    onConsumePrefill = { consumed ->
                        if (connectPrefillState.value == consumed) {
                            connectPrefillState.value = null
                        }
                    },
                    onConsumePendingLink = { consumed ->
                        if (pendingLinkState.value == consumed) {
                            pendingLinkState.value = null
                        }
                    },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return

        if (intent.action == ACTION_OPEN_LINK) {
            val link = intent.getStringExtra(EXTRA_LINK)?.trim()
            if (!link.isNullOrEmpty()) {
                pendingLinkState.value = link.take(2048)
            }
            // Avoid re-delivering the same notification link if Android later
            // recreates this activity from the same Intent.
            intent.removeExtra(EXTRA_LINK)
        }

        val data = intent.data ?: return
        if (!data.scheme.equals("hearth", ignoreCase = true) ||
            !data.host.equals("connect", ignoreCase = true)
        ) {
            return
        }
        ServerProbe.parseHearthUri(data).fold(
            onSuccess = { target ->
                connectPrefillState.value = ConnectPrefill(target.url, target.invite)
            },
            onFailure = { error ->
                connectPrefillState.value = ConnectPrefill(
                    rawUrl = "https://",
                    invite = null,
                    notice = error.message ?: "连接链接格式不正确",
                )
            },
        )
    }

    companion object {
        const val ACTION_OPEN_LINK = "com.hearth.client.action.OPEN_LINK"
        const val EXTRA_LINK = "com.hearth.client.extra.LINK"
    }
}
