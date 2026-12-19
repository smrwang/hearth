package com.hearth.client.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.core.view.WindowCompat
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.hearth.client.HearthBridge
import com.hearth.client.MainActivity
import com.hearth.client.R
import com.hearth.client.ServerProbe
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.Locale
import kotlinx.coroutines.delay

private const val REQUEST_VIDEO_CAPTURE = PermissionRequest.RESOURCE_VIDEO_CAPTURE
private const val REQUEST_AUDIO_CAPTURE = PermissionRequest.RESOURCE_AUDIO_CAPTURE

/**
 * Full-bleed WebView host. All product UI lives in the server's SPA; native
 * code contributes only connection, security mediation, permissions and local
 * notification plumbing.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebScreen(
    serverUrl: String,
    invite: String?,
    pendingLink: String?,
    onConsumePendingLink: (String) -> Unit,
    onSwitchServer: () -> Unit,
) {
    val activity = LocalContext.current as MainActivity
    val context = activity

    // The bundled web UI is light; keep system-bar icons dark while it is shown.
    DisposableEffect(Unit) {
        val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true
        onDispose {
            controller.isAppearanceLightStatusBars = false
            controller.isAppearanceLightNavigationBars = false
        }
    }

    var webViewGeneration by remember { mutableIntStateOf(0) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var pageFinished by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var backDepth by remember { mutableIntStateOf(0) }

    val pendingPermission = remember { mutableStateOf<PermissionRequest?>(null) }
    val pendingFileChooser = remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

    val initialUrl = remember(invite) {
        ServerProbe.localAppEntryUrl(invite)
    }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { _ -> }

    val requestNotificationPermission: () -> Unit = {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } catch (e: Exception) {
                // A permission dialog is already in flight; the next notify()
                // will get another chance. Never crash a WebView callback.
            }
        }
    }
    val latestRequestNotificationPermission = rememberUpdatedState(requestNotificationPermission)
    val latestSwitchServer = rememberUpdatedState(onSwitchServer)

    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            requestNotificationPermission()
        }
    }

    LaunchedEffect(loading, pageFinished, webViewGeneration) {
        if (!loading || pageFinished) return@LaunchedEffect
        delay(20_000)
        if (loading && !pageFinished) {
            loading = false
            loadError = "界面加载超时，请点“重新加载”再试。"
        }
    }

    val runtimePermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { _ ->
        val request = pendingPermission.value
        pendingPermission.value = null
        if (request != null) {
            grantGrantedMediaResources(request, context)
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = pendingFileChooser.value
        pendingFileChooser.value = null
        if (callback == null) return@rememberLauncherForActivityResult

        val uris = ArrayList<Uri>()
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val clipData = data?.clipData
            if (clipData != null) {
                for (index in 0 until clipData.itemCount) {
                    clipData.getItemAt(index).uri?.let(uris::add)
                }
            }
            if (uris.isEmpty()) {
                data?.data?.let(uris::add)
            }
        }
        if (uris.isEmpty()) {
            callback.onReceiveValue(null)
        } else {
            callback.onReceiveValue(uris.toTypedArray())
        }
    }

    BackHandler(enabled = canGoBack || backDepth > 0) {
        // If the error overlay is showing and WebView has history, let back
        // leave the error state and return to the previous page.
        if (loadError != null) {
            loadError = null
            loading = true
        }
        if (backDepth > 0) {
            // SPA 的 HashRouter 导航不计入 WebView 历史栈；按 JS 上报的深度回退。
            webViewRef?.evaluateJavascript("window.__hearthGoBack && window.__hearthGoBack()", null)
        } else {
            webViewRef?.goBack()
        }
    }

    // A notification tap stores a Web route in MainActivity. Deliver it once the
    // SPA has loaded: prefer the Web-provided callback, otherwise navigate within
    // the same origin. Links to other origins are intentionally ignored here.
    LaunchedEffect(pendingLink, pageFinished, loadError, webViewRef) {
        val link = pendingLink ?: return@LaunchedEffect
        if (!pageFinished || loadError != null) return@LaunchedEffect
        val view = webViewRef ?: return@LaunchedEffect
        view.evaluateJavascript(buildLinkDispatchScript(link), null)
        onConsumePendingLink(link)
    }

    // Because the WebView instance is held in a MutableState and recreated for
    // retries, dispose old instances (and any pending callbacks) explicitly.
    DisposableEffect(webViewRef) {
        val view = webViewRef
        onDispose {
            pendingPermission.value?.let { request ->
                try {
                    request.deny()
                } catch (e: Exception) {
                    // The page may have navigated away and invalidated it.
                }
            }
            pendingPermission.value = null
            pendingFileChooser.value?.let { callback ->
                try {
                    callback.onReceiveValue(null)
                } catch (e: Exception) {
                    // Input may already have been detached.
                }
            }
            pendingFileChooser.value = null
            if (view != null) {
                view.stopLoading()
                (view.parent as? ViewGroup)?.removeView(view)
                view.removeJavascriptInterface("hearthShell")
                view.removeJavascriptInterface("HearthShell")
                view.destroy()
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFFF6F3F0)),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.safeDrawing),
        ) {
            key(webViewGeneration) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { factoryContext ->
                        WebView(factoryContext).apply {
                            setBackgroundColor(AndroidColor.parseColor("#F6F3F0"))
                            settings.apply {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                databaseEnabled = true
                                useWideViewPort = true
                                loadWithOverviewMode = true
                                allowFileAccess = false
                                allowContentAccess = true
                                cacheMode = WebSettings.LOAD_DEFAULT
                                // WebRTC audio/video and in-page call sounds should not be
                                // blocked by the media autoplay gesture heuristic.
                                mediaPlaybackRequiresUserGesture = true
                                // The bundled SPA is served from a secure local https
                                // origin. An explicitly chosen http:// self-hosted
                                // server then counts as mixed content; allow it only
                                // in that case, never for an https server.
                                mixedContentMode = if (serverUrl.lowercase(Locale.ROOT).startsWith("http://")) {
                                    WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                                } else {
                                    WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                }
                                safeBrowsingEnabled = true
                                builtInZoomControls = false
                                displayZoomControls = false
                            }
                            CookieManagerCompat.acceptCookies(this)

                            webViewRef = this
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView,
                                    request: WebResourceRequest,
                                ): Boolean {
                                    return handleNavigation(context, request.url)
                                }

                                override fun shouldInterceptRequest(
                                    view: WebView,
                                    request: WebResourceRequest,
                                ): WebResourceResponse? {
                                    return localAssetResponse(context, request.url)
                                }

                                override fun onPageStarted(
                                    view: WebView,
                                    url: String?,
                                    favicon: android.graphics.Bitmap?,
                                ) {
                                    super.onPageStarted(view, url, favicon)
                                    pageFinished = false
                                    loadError = null
                                    loading = true
                                    canGoBack = view.canGoBack()
                                }

                                override fun onPageFinished(view: WebView, url: String?) {
                                    super.onPageFinished(view, url)
                                    pageFinished = true
                                    loading = false
                                    canGoBack = view.canGoBack()
                                }

                                override fun doUpdateVisitedHistory(
                                    view: WebView,
                                    url: String?,
                                    isReload: Boolean,
                                ) {
                                    super.doUpdateVisitedHistory(view, url, isReload)
                                    canGoBack = view.canGoBack()
                                }

                                override fun onReceivedError(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    error: WebResourceError,
                                ) {
                                    super.onReceivedError(view, request, error)
                                    if (request.isForMainFrame) {
                                        val message = webErrorMessage(
                                            error.errorCode,
                                            error.description?.toString().orEmpty(),
                                        )
                                        loadError = message
                                        loading = false
                                    }
                                }

                                override fun onReceivedHttpError(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    errorResponse: WebResourceResponse,
                                ) {
                                    super.onReceivedHttpError(view, request, errorResponse)
                                    if (request.isForMainFrame && errorResponse.statusCode >= 400) {
                                        loadError = "服务器返回 HTTP ${errorResponse.statusCode}，页面没有加载成功。"
                                        loading = false
                                    }
                                }

                                override fun onRenderProcessGone(
                                    view: WebView,
                                    detail: android.webkit.RenderProcessGoneDetail,
                                ): Boolean {
                                    loadError = "WebView 渲染进程异常退出，请重新加载页面。"
                                    loading = false
                                    pageFinished = false
                                    return true
                                }
                            }

                            webChromeClient = object : WebChromeClient() {
                                override fun onShowFileChooser(
                                    webView: WebView,
                                    filePathCallback: ValueCallback<Array<Uri>>,
                                    fileChooserParams: FileChooserParams,
                                ): Boolean {
                                    if (!ServerProbe.isTrustedPage(webView.url, serverUrl)) {
                                        filePathCallback.onReceiveValue(null)
                                        return true
                                    }
                                    pendingFileChooser.value?.let { previous ->
                                        try {
                                            previous.onReceiveValue(null)
                                        } catch (e: Exception) {
                                            // Replacing a stale callback is best effort.
                                        }
                                    }
                                    pendingFileChooser.value = filePathCallback
                                    val intent = buildFileChooserIntent(fileChooserParams)
                                    return try {
                                        filePickerLauncher.launch(intent)
                                        true
                                    } catch (e: ActivityNotFoundException) {
                                        pendingFileChooser.value = null
                                        filePathCallback.onReceiveValue(null)
                                        Toast.makeText(
                                            context,
                                            "没有可用的文件选择器",
                                            Toast.LENGTH_LONG,
                                        ).show()
                                        true
                                    }
                                }

                                override fun onPermissionRequest(request: PermissionRequest) {
                                    val origin = request.origin?.toString()
                                    if (!ServerProbe.isTrustedPage(origin, serverUrl)) {
                                        request.deny()
                                        return
                                    }
                                    val resources = request.resources
                                    val needed = ArrayList<String>()
                                    val cameraRequested = REQUEST_VIDEO_CAPTURE in resources
                                    val audioRequested = REQUEST_AUDIO_CAPTURE in resources
                                    if (cameraRequested && !hasPermission(context, Manifest.permission.CAMERA)) {
                                        needed.add(Manifest.permission.CAMERA)
                                    }
                                    if (audioRequested && !hasPermission(context, Manifest.permission.RECORD_AUDIO)) {
                                        needed.add(Manifest.permission.RECORD_AUDIO)
                                    }

                                    if (needed.isEmpty()) {
                                        grantGrantedMediaResources(request, context)
                                        return
                                    }

                                    pendingPermission.value?.let { previous ->
                                        try {
                                            previous.deny()
                                        } catch (e: Exception) {
                                            // Previous request is already invalid.
                                        }
                                    }
                                    pendingPermission.value = request
                                    try {
                                        runtimePermissionLauncher.launch(needed.toTypedArray())
                                    } catch (e: Exception) {
                                        pendingPermission.value = null
                                        try {
                                            request.deny()
                                        } catch (ignored: Exception) {
                                        }
                                    }
                                }
                            }

                            setDownloadListener { url, _, _, _, _ ->
                                // Server file URLs are public and can be downloaded by the
                                // system browser. blob: URLs only exist inside this WebView
                                // and cannot be handed to another app.
                                if (url.startsWith("blob:")) {
                                    Toast.makeText(
                                        context,
                                        "该文件由页面临时生成，请打开图片预览后长按保存",
                                        Toast.LENGTH_LONG,
                                    ).show()
                                } else {
                                    try {
                                        context.startActivity(
                                            Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                        )
                                    } catch (e: ActivityNotFoundException) {
                                        Toast.makeText(
                                            context,
                                            "没有可用的浏览器来打开这个文件",
                                            Toast.LENGTH_LONG,
                                        ).show()
                                    }
                                }
                            }

                            val bridge = HearthBridge(
                                activity = activity,
                                serverUrl = serverUrl,
                                webViewProvider = { webViewRef },
                                onSwitchServer = { latestSwitchServer.value() },
                                requestNotificationPermission = {
                                    latestRequestNotificationPermission.value()
                                },
                                onBackDepth = { depth -> backDepth = depth },
                                onMediaAutoplay = { enabled ->
                                    webViewRef?.settings?.mediaPlaybackRequiresUserGesture = !enabled
                                },
                            )
                            // User brief uses hearthShell; API_CONTRACT.md names
                            // HearthShell. Expose the same narrow bridge under both.
                            addJavascriptInterface(bridge, "hearthShell")
                            addJavascriptInterface(bridge, "HearthShell")

                            loadUrl(initialUrl)
                        }
                    },
                )
            }

            if (loading && loadError == null) {
                LinearProgressIndicator(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(2.dp)
                        .align(Alignment.TopCenter),
                    color = HearthOrange,
                    trackColor = Color.Transparent,
                )
            }

            loadError?.let { message ->
                WebErrorOverlay(
                    message = message,
                    onRetry = {
                        loadError = null
                        pageFinished = false
                        loading = true
                        val view = webViewRef
                        if (view != null) {
                            view.reload()
                        } else {
                            canGoBack = false
                            webViewGeneration += 1
                        }
                    },
                )
            }
        }
    }
}

private object CookieManagerCompat {
    fun acceptCookies(webView: WebView) {
        try {
            android.webkit.CookieManager.getInstance().setAcceptCookie(true)
            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)
        } catch (e: Exception) {
            // Cookie settings are best-effort; default WebView behavior applies.
        }
    }
}

private fun hasPermission(context: Context, permission: String): Boolean {
    return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}

/**
 * Grants only camera/microphone resources for which the user has actually
 * granted the matching Android runtime permission. Any other WebView permission
 * request is denied. This is the bridge between getUserMedia() and the system
 * permission dialogs.
 */
private fun grantGrantedMediaResources(request: PermissionRequest, context: Context) {
    val grant = request.resources.filter { resource ->
        when (resource) {
            REQUEST_VIDEO_CAPTURE -> hasPermission(context, Manifest.permission.CAMERA)
            REQUEST_AUDIO_CAPTURE -> hasPermission(context, Manifest.permission.RECORD_AUDIO)
            else -> false
        }
    }
    try {
        if (grant.isEmpty()) {
            request.deny()
        } else {
            request.grant(grant.toTypedArray())
        }
    } catch (e: Exception) {
        // The request may be invalidated if the page navigated during the dialog.
    }
}

/**
 * Same-host links stay in the app. Other http(s) links, and mail/phone links,
 * go to an external handler so arbitrary websites never inherit the JS bridge.
 */
private fun handleNavigation(context: Context, uri: Uri): Boolean {
    val scheme = uri.scheme?.lowercase(Locale.ROOT)
    // The bundled SPA lives on the secure appassets origin. Every web URL,
    // including links back to the Hearth server, is handed to the system
    // browser so attachments download and the WebView never shows a raw file.
    if ((scheme == "http" || scheme == "https") && ServerProbe.isAppOrigin(uri.toString())) {
        return false
    }
    if (scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" || scheme == "sms") {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (e: ActivityNotFoundException) {
            // No browser/handler installed; leaving the page is still safer.
        }
    }
    return true
}

private fun localAssetResponse(context: Context, uri: Uri): WebResourceResponse? {
    if (uri.scheme != "https" || uri.host != "appassets.androidplatform.net") {
        return null
    }
    val requested = uri.path?.trimStart('/').orEmpty().ifEmpty { "index.html" }
    val assetPath = "www/$requested"
    try {
        val mime = assetMimeType(assetPath)
        val encoding = if (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")) "utf-8" else null
        return WebResourceResponse(mime, encoding, context.assets.open(assetPath))
    } catch (e: IOException) {
        // Only extension-less SPA paths fall back to index.html. Missing JS/CSS
        // must be a real 404, otherwise a blank page hides the deployment error.
        if (!requested.contains('.')) {
            try {
                return WebResourceResponse(
                    "text/html",
                    "utf-8",
                    context.assets.open("www/index.html"),
                )
            } catch (ignored: IOException) {
            }
        }
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            emptyMap(),
            ByteArrayInputStream("Not found".toByteArray()),
        )
    }
}

private fun assetMimeType(path: String): String {
    return when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "application/javascript"
        "css" -> "text/css"
        "json", "map" -> "application/json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "ico" -> "image/x-icon"
        "woff" -> "font/woff"
        "woff2" -> "font/woff2"
        "ttf" -> "font/ttf"
        else -> "application/octet-stream"
    }
}

private fun buildFileChooserIntent(params: WebChromeClient.FileChooserParams): Intent {
    val intent = Intent(Intent.ACTION_GET_CONTENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType("*/*")

    if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
    }

    val mimeTypes = LinkedHashSet<String>()
    var allowAny = false
    val acceptTypes = params.acceptTypes
    if (acceptTypes == null || acceptTypes.isEmpty()) {
        allowAny = true
    } else {
        for (raw in acceptTypes) {
            val token = raw.trim().lowercase(Locale.ROOT)
            if (token.isEmpty() || token == "*/*" || token == "*") {
                allowAny = true
                continue
            }
            if (token.startsWith(".")) {
                val extension = token.removePrefix(".").substringAfterLast('.')
                val mapped = android.webkit.MimeTypeMap.getSingleton()
                    .getMimeTypeFromExtension(extension)
                if (mapped.isNullOrBlank()) allowAny = true else mimeTypes.add(mapped)
            } else if (isConcreteMime(token)) {
                mimeTypes.add(token)
            } else if (isWildcardMime(token)) {
                mimeTypes.add(token)
            } else {
                // HTML accept can also contain extension lists or custom tokens;
                // fall back to any file instead of making the picker unusable.
                allowAny = true
            }
        }
    }

    if (!allowAny && mimeTypes.isNotEmpty()) {
        if (mimeTypes.size == 1) {
            intent.type = mimeTypes.first()
        } else {
            intent.type = "*/*"
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
        }
    }
    return intent
}

private val concreteMime = Regex("^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$")
private val wildcardMime = Regex("^[a-z0-9][a-z0-9.+-]*/\\*$")

private fun isConcreteMime(value: String): Boolean = concreteMime.matches(value)

private fun isWildcardMime(value: String): Boolean = wildcardMime.matches(value)

private fun webErrorMessage(errorCode: Int, description: String): String {
    return when (errorCode) {
        WebViewClient.ERROR_HOST_LOOKUP -> "找不到服务器，请检查域名或当前网络。"
        WebViewClient.ERROR_CONNECT -> "连接服务器失败，请确认服务已启动。"
        WebViewClient.ERROR_TIMEOUT -> "页面加载超时，请稍后重试。"
        WebViewClient.ERROR_FAILED_SSL_HANDSHAKE -> "HTTPS 握手失败，请确认服务器证书有效。"
        WebViewClient.ERROR_UNSUPPORTED_SCHEME -> "服务器返回了不支持的地址类型。"
        else -> "页面加载失败（${description.ifBlank { "错误码 $errorCode" }}）。"
    }
}

/**
 * Builds the JavaScript that hands a notification route to the SPA. It waits
 * briefly for window.__hearthOpenLink (which an SPA may install after hydration)
 * before falling back to a same-origin navigation. No untrusted string is ever
 * interpolated outside a JSON-quoted JavaScript string.
 */
internal fun buildLinkDispatchScript(link: String): String {
    val quoted = JSONObject.quote(link)
    return """
        (function () {
          var link = $quoted;
          var attempts = 0;
          function deliver() {
            try {
              if (typeof window.__hearthOpenLink === 'function') {
                window.__hearthOpenLink(link);
                return;
              }
            } catch (e) {}
            if (attempts++ < 5) {
              window.setTimeout(deliver, 200);
              return;
            }
            try {
              var resolved = new URL(String(link), window.location.href);
              if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
                  resolved.origin === window.location.origin) {
                window.location.assign(resolved.href);
              }
            } catch (e) {}
          }
          deliver();
        })();
    """.trimIndent()
}

@Composable
private fun WebErrorOverlay(message: String, onRetry: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF231411), HearthInk, Color(0xFF0B0807)),
                ),
            ),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier
                .padding(24.dp)
                .widthIn(max = 420.dp),
            shape = RoundedCornerShape(26.dp),
            color = Color.White.copy(alpha = 0.05f),
            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.10f)),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Image(
                    painter = painterResource(R.drawable.hearth_mark),
                    contentDescription = null,
                    modifier = Modifier.size(58.dp),
                )
                Spacer(Modifier.height(16.dp))
                Text(
                    text = "页面加载失败",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.ExtraBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    lineHeight = 21.sp,
                )
                Spacer(Modifier.height(20.dp))
                Button(
                    onClick = onRetry,
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = HearthRed,
                        contentColor = Color.White,
                    ),
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_refresh),
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("重新加载", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
