package com.hearth.client

import android.net.Uri
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.util.Locale
import javax.net.ssl.SSLException

class HttpStatusException(val statusCode: Int) : IOException("HTTP $statusCode")

class ProbeException(message: String, cause: Throwable? = null) : IOException(message, cause)

/**
 * Native-side discovery only. No account, token, or business endpoint is
 * handled here; those all live in the Web SPA.
 */
object ServerProbe {
    private const val CONNECT_TIMEOUT_MS = 6_000
    private const val READ_TIMEOUT_MS = 8_000
    const val LOCAL_APP_ORIGIN = "https://appassets.androidplatform.net"
    private const val MAX_RESPONSE_CHARS = 256 * 1024

    /**
     * Normalises a manually typed value to an http(s) base URL without a
     * trailing slash. The scheme is required to be http or https; a missing
     * scheme defaults to https. Credentials embedded in the URL are rejected
     * so a malicious QR code cannot make the shell display one host while
     * authenticating to another in the authority component.
     */
    fun normalizeServerUrl(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.equals("https://", ignoreCase = true) ||
            trimmed.equals("http://", ignoreCase = true)
        ) {
            throw IllegalArgumentException("请输入完整的服务器地址")
        }

        val hasScheme = trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true)
        val candidate = if (hasScheme) trimmed else "https://$trimmed"

        val uri = try {
            Uri.parse(candidate)
        } catch (e: Exception) {
            throw IllegalArgumentException("服务器地址格式不正确，请填入 https:// 开头的完整地址", e)
        }

        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            throw IllegalArgumentException("服务器地址仅支持 http:// 或 https://")
        }
        if (!uri.userInfo.isNullOrEmpty()) {
            throw IllegalArgumentException("服务器地址中请勿包含账号或密码")
        }
        val host = uri.host
        if (host.isNullOrBlank() || host.contains(' ')) {
            throw IllegalArgumentException("服务器地址格式不正确，请检查域名、端口与路径")
        }
        val port = uri.port
        if (port != -1 && (port < 1 || port > 65535)) {
            throw IllegalArgumentException("服务器端口号不正确")
        }
        val authority = uri.encodedAuthority ?: throw IllegalArgumentException("服务器地址缺少域名")
        val path = uri.encodedPath?.trimEnd('/').orEmpty()
        return "$scheme://$authority$path"
    }

    fun isInsecure(baseUrl: String): Boolean = baseUrl.startsWith("http://", ignoreCase = true)

    /**
     * Parses a scanned QR payload. Accepted forms:
     *   hearth://connect?u=<urlencoded>&i=<invite>
     *   http(s)://<server>[/path][...]
     *   http(s)://<server>[/path]/connect|/embed/connect?i=<invite>
     */
    fun parseQrValue(raw: String): Result<ConnectTarget> {
        val text = raw.trim()
        if (text.isEmpty()) {
            return Result.failure(IllegalArgumentException("二维码内容为空"))
        }
        if (text.startsWith("hearth://", ignoreCase = true)) {
            return parseHearthUri(Uri.parse(text))
        }
        if (text.startsWith("http://", ignoreCase = true) ||
            text.startsWith("https://", ignoreCase = true)
        ) {
            return try {
                Result.success(parseHttpQrTarget(text))
            } catch (error: Exception) {
                Result.failure(IllegalArgumentException("二维码中的服务器地址格式不正确", error))
            }
        }
        return Result.failure(
            IllegalArgumentException("请扫描 Hearth 连接二维码，或包含 http(s):// 的服务器地址"),
        )
    }

    /**
     * Accepts http(s) server addresses, including path-prefixed deployments,
     * and the web connect forms:
     *   https://host[/prefix]/connect?i=...
     *   https://host[/prefix]/embed/connect?invite=...
     * Connect-page suffixes are removed. A path prefix such as /hearth is
     * always preserved, because that is where the SPA and API live.
     */
    private fun parseHttpQrTarget(raw: String): ConnectTarget {
        val uri = Uri.parse(raw)
        val authority = uri.encodedAuthority
            ?: throw IllegalArgumentException("服务器地址缺少域名")
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            throw IllegalArgumentException("服务器地址仅支持 http:// 或 https://")
        }
        val path = uri.encodedPath?.trimEnd('/').orEmpty()
        var suffix = ""
        if (path.endsWith("/embed/connect")) {
            suffix = "/embed/connect"
        } else if (path.endsWith("/connect")) {
            suffix = "/connect"
        }

        val base = if (suffix.isNotEmpty()) {
            val target = uri.getQueryParameter("u")?.trim()
            if (!target.isNullOrEmpty()) {
                target
            } else {
                var basePath = path.removeSuffix(suffix)
                if (basePath == "/") basePath = ""
                "$scheme://$authority$basePath"
            }
        } else {
            "$scheme://$authority$path"
        }
        val invite = (uri.getQueryParameter("i") ?: uri.getQueryParameter("invite"))
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.take(512)
        return ConnectTarget(base, invite)
    }

    /**
     * Parses an incoming hearth://connect deep link. Used by MainActivity's
     * VIEW intent filter. Missing u is reported instead of guessed.
     */
    fun parseHearthUri(uri: Uri): Result<ConnectTarget> {
        if (!uri.scheme.equals("hearth", ignoreCase = true) ||
            !uri.host.equals("connect", ignoreCase = true)
        ) {
            return Result.failure(IllegalArgumentException("这不是 Hearth 连接链接"))
        }
        val server = uri.getQueryParameter("u")?.trim()
        if (server.isNullOrEmpty()) {
            return Result.failure(IllegalArgumentException("连接链接缺少服务器地址（u 参数）"))
        }
        val invite = uri.getQueryParameter("i")
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.take(512)
        return Result.success(ConnectTarget(server, invite))
    }

    /**
     * Returns the URL loaded by the WebView. The invitation is only appended
     * once, on the initial entry URL, as requested by the product design.
     */
    fun buildWebEntryUrl(baseUrl: String, invite: String?): String {
        val code = invite?.trim()
        return if (code.isNullOrEmpty()) {
            baseUrl
        } else {
            "$baseUrl/?invite=${Uri.encode(code)}"
        }
    }

    /**
     * Entry point for the SPA bundled into the APK. The fragment is the
     * HashRouter route; the server address is injected separately by the bridge,
     * so switching servers does not reload the UI from the network.
     */
    fun localAppEntryUrl(invite: String?): String {
        val code = invite?.trim()
        return if (code.isNullOrEmpty()) {
            "$LOCAL_APP_ORIGIN/index.html#/"
        } else {
            "$LOCAL_APP_ORIGIN/index.html#/?invite=${Uri.encode(code)}"
        }
    }

    /**
     * True when [candidate] has the same scheme, host and effective port as the
     * validated server. Comparing only the host would let another port on the
     * same host reach the JS bridge and media permission paths.
     */
    fun isTrustedHost(candidate: String?, serverUrl: String): Boolean {
        val candidateOrigin = originOf(candidate) ?: return false
        val serverOrigin = originOf(serverUrl) ?: return false
        return candidateOrigin == serverOrigin
    }

    fun isAppOrigin(candidate: String?): Boolean = originOf(candidate) == LOCAL_APP_ORIGIN

    /**
     * Pages allowed to use native capabilities: the bundled SPA (its secure
     * appassets origin) and, as a compatibility fallback, the validated server
     * origin. No arbitrary third-party page can call the JS bridge.
     */
    fun isTrustedPage(candidate: String?, serverUrl: String): Boolean {
        return isAppOrigin(candidate) || isTrustedHost(candidate, serverUrl)
    }

    private fun originOf(value: String?): String? {
        if (value.isNullOrBlank()) return null
        return try {
            val uri = Uri.parse(value)
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
            if (scheme != "http" && scheme != "https") return null
            val host = uri.host?.lowercase(Locale.ROOT)?.takeIf { it.isNotBlank() } ?: return null
            val defaultPort = if (scheme == "https") 443 else 80
            val port = if (uri.port == -1) defaultPort else uri.port
            val portPart = if (port == defaultPort) "" else ":$port"
            "$scheme://$host$portPart"
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Blocking network call; invoke from Dispatchers.IO.
     */
    fun fetchInstance(baseUrl: String): InstanceInfo {
        val endpoint = URL("$baseUrl/api/v1/instance")
        val connection = endpoint.openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "GET"
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.useCaches = false
            connection.instanceFollowRedirects = true
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("User-Agent", "Hearth-Android/${BuildConfig.VERSION_NAME}")
            val status = connection.responseCode
            if (status !in 200..299) {
                throw HttpStatusException(status)
            }
            val body = readLimited(connection)
            if (body.isBlank()) {
                throw ProbeException("服务器返回了空响应，未找到实例信息")
            }
            return parseInstance(body)
        } finally {
            connection.disconnect()
        }
    }

    private fun readLimited(connection: HttpURLConnection): String {
        val reader = connection.inputStream.bufferedReader(Charsets.UTF_8)
        reader.use {
            val builder = StringBuilder()
            val buffer = CharArray(8 * 1024)
            var total = 0
            while (true) {
                val read = it.read(buffer)
                if (read < 0) break
                total += read
                if (total > MAX_RESPONSE_CHARS) {
                    throw ProbeException("服务器实例信息过大，已停止读取")
                }
                builder.append(buffer, 0, read)
            }
            return builder.toString()
        }
    }

    private fun parseInstance(body: String): InstanceInfo {
        val root = try {
            JSONObject(body)
        } catch (e: JSONException) {
            throw ProbeException("服务器响应不是有效的 JSON，请确认这是 Hearth 服务器", e)
        }
        // The contract returns InstancePublic directly. Accept an {instance: ...}
        // wrapper too, which some deployments use for consistency with embed/info.
        val obj = root.optJSONObject("instance") ?: root
        val name = obj.stringOrNull("name", "serverName")
            ?: throw ProbeException("服务器实例信息缺少名称，请确认地址指向 Hearth 服务器")
        val registration = obj.stringOrNull("registration")?.lowercase(Locale.ROOT).orEmpty()
        val inviteRequired = obj.booleanOrNull("inviteRequired", "invite_required") ?: false
        val features = mutableListOf<String>()
        obj.optJSONArray("features")?.let { array ->
            for (i in 0 until array.length()) {
                array.optString(i).takeIf { it.isNotBlank() }?.let(features::add)
            }
        }
        val canonical = obj.stringOrNull("url")
        return InstanceInfo(
            name = name.take(200),
            description = obj.stringOrNull("description")?.take(1000),
            version = obj.stringOrNull("version")?.take(80),
            registration = registration.ifEmpty { "unknown" },
            inviteRequired = inviteRequired,
            announcement = obj.stringOrNull("announcement")?.take(1000),
            canonicalUrl = canonical?.take(500),
            features = features,
        )
    }

    private fun JSONObject.stringOrNull(vararg names: String): String? {
        for (name in names) {
            if (!has(name) || isNull(name)) continue
            val value = optString(name).trim()
            if (value.isNotEmpty() && !value.equals("null", ignoreCase = true)) return value
        }
        return null
    }

    private fun JSONObject.booleanOrNull(vararg names: String): Boolean? {
        for (name in names) {
            if (!has(name) || isNull(name)) continue
            val value = opt(name)
            when (value) {
                is Boolean -> return value
                is Number -> return value.toInt() != 0
                is String -> when (value.trim().lowercase(Locale.ROOT)) {
                    "true", "1", "yes" -> return true
                    "false", "0", "no" -> return false
                }
            }
        }
        return null
    }

    /**
     * Maps transport/HTTP/JSON failures to short, actionable Chinese messages.
     */
    fun friendlyMessage(error: Throwable): String {
        return when (error) {
            is HttpStatusException -> when (error.statusCode) {
                401, 403 -> "服务器拒绝了实例查询（HTTP ${error.statusCode}），请检查访问限制"
                404 -> "服务器没有提供 Hearth 实例接口（HTTP 404），请确认地址是否正确"
                in 500..599 -> "服务器暂时不可用（HTTP ${error.statusCode}），请稍后重试"
                else -> "服务器返回 HTTP ${error.statusCode}，连接失败"
            }
            is ProbeException -> error.message ?: "服务器响应不符合 Hearth 实例格式"
            is UnknownHostException -> "找不到服务器，请检查域名拼写或当前网络"
            is SocketTimeoutException -> "连接超时，请检查网络或稍后重试"
            is SSLException -> "HTTPS 证书校验失败，请确认服务器证书有效且域名匹配"
            is ConnectException -> "连接失败，服务器没有响应，请确认服务已启动"
            is IllegalArgumentException -> error.message ?: "服务器地址格式不正确"
            is IOException -> "网络连接失败，请检查网络或服务器地址"
            else -> "连接失败：${error.message?.take(180) ?: "未知错误"}"
        }
    }
}
