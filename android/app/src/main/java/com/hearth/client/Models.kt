package com.hearth.client

/**
 * A deep-link or QR-code target shown on the connection screen before it has
 * been validated against the server.
 */
data class ConnectPrefill(
    val rawUrl: String,
    val invite: String? = null,
    val notice: String? = null,
)

data class ConnectTarget(
    val url: String,
    val invite: String? = null,
)

/**
 * The public subset of GET /api/v1/instance that the native shell displays.
 * Business data (accounts, chats, registration, ...) stays in the Web SPA.
 */
data class InstanceInfo(
    val name: String,
    val description: String?,
    val version: String?,
    val registration: String,
    val inviteRequired: Boolean,
    val announcement: String?,
    val canonicalUrl: String?,
    val features: List<String>,
) {
    val registrationLabel: String
        get() = when (registration.lowercase()) {
            "open" -> "开放注册"
            "invite" -> "仅邀请注册"
            "approval" -> "需管理员审核"
            "closed" -> "仅限登录"
            else -> "由服务器配置"
        }
}

object Prefs {
    const val NAME = "hearth_shell"
    const val KEY_SERVER_URL = "serverUrl"
    const val KEY_LAST_SERVER_URL = "lastServerUrl"
}
