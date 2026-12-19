package com.hearth.client.ui

import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hearth.client.BuildConfig
import com.hearth.client.ConnectPrefill
import com.hearth.client.InstanceInfo
import com.hearth.client.R
import com.hearth.client.ServerProbe
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

private sealed interface ProbeState {
    data object Idle : ProbeState
    data object Checking : ProbeState
    data class Ready(val url: String, val info: InstanceInfo) : ProbeState
    data class Failed(val message: String) : ProbeState
}

@Composable
fun ConnectScreen(
    prefill: ConnectPrefill?,
    lastServerUrl: String?,
    onConsumePrefill: (ConnectPrefill) -> Unit,
    onConnect: (serverUrl: String, invite: String?) -> Unit,
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current

    var serverInput by rememberSaveable {
        mutableStateOf(prefill?.rawUrl ?: "https://")
    }
    var inviteCode by rememberSaveable {
        mutableStateOf(prefill?.invite.orEmpty())
    }
    var probeState by remember {
        mutableStateOf<ProbeState>(
            prefill?.notice?.let { ProbeState.Failed(it) } ?: ProbeState.Idle,
        )
    }
    val checking = probeState is ProbeState.Checking

    fun connectNow(rawUrl: String, invite: String = inviteCode) {
        focusManager.clearFocus()
        val normalized = try {
            ServerProbe.normalizeServerUrl(rawUrl)
        } catch (e: IllegalArgumentException) {
            probeState = ProbeState.Failed(e.message ?: "服务器地址格式不正确")
            return
        }
        probeState = ProbeState.Idle
        onConnect(normalized, invite.trim().takeIf { it.isNotEmpty() })
    }

    LaunchedEffect(prefill) {
        val incoming = prefill ?: return@LaunchedEffect
        serverInput = incoming.rawUrl
        inviteCode = incoming.invite.orEmpty()
        probeState = incoming.notice?.let { ProbeState.Failed(it) } ?: ProbeState.Idle
        onConsumePrefill(incoming)
    }

    val scanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val contents = result.contents
        if (contents != null) {
            ServerProbe.parseQrValue(contents).fold(
                onSuccess = { target ->
                    serverInput = target.url
                    inviteCode = target.invite.orEmpty()
                    connectNow(target.url, target.invite.orEmpty())
                },
                onFailure = { error ->
                    Toast.makeText(
                        context,
                        error.message ?: "二维码内容不是有效的服务器地址",
                        Toast.LENGTH_LONG,
                    ).show()
                },
            )
        }
    }

    fun launchScanner() {
        val options = ScanOptions()
            .setDesiredBarcodeFormats(listOf("QR_CODE"))
            .setPrompt("将 Hearth 服务器二维码放入取景框")
            .setBeepEnabled(false)
            .setOrientationLocked(false)
            .setBarcodeImageEnabled(false)
        try {
            scanLauncher.launch(options)
        } catch (e: Exception) {
            Toast.makeText(context, "扫码组件启动失败，请手动输入服务器地址", Toast.LENGTH_LONG).show()
        }
    }

    val httpWarning = serverInput.trim().startsWith("http://", ignoreCase = true)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(Color(0xFF251411), Color(0xFF160E0D), Color(0xFF0D0908)),
                ),
            ),
    ) {
        // Warm glow behind the brand, echoing the icon's two flame colours.
        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .offset(x = 120.dp, y = (-170).dp)
                .size(340.dp)
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            HearthOrange.copy(alpha = 0.24f),
                            HearthRed.copy(alpha = 0.08f),
                            Color.Transparent,
                        ),
                    ),
                    CircleShape,
                ),
        )
        Box(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .offset(x = (-150).dp, y = 160.dp)
                .size(360.dp)
                .background(
                    Brush.radialGradient(
                        colors = listOf(HearthRed.copy(alpha = 0.18f), Color.Transparent),
                    ),
                    CircleShape,
                ),
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .verticalScroll(rememberScrollState()),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 520.dp)
                    .align(Alignment.CenterHorizontally)
                    .padding(horizontal = 24.dp),
            ) {
                Spacer(Modifier.height(34.dp))
                BrandHeader()
                Spacer(Modifier.height(28.dp))
                Text(
                    text = "连接你的服务器",
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.ExtraBold,
                    color = MaterialTheme.colorScheme.onBackground,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "输入地址或扫描二维码。连接后，聊天、社区与协作都在服务器提供的 Web 应用中完成。",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    lineHeight = 25.sp,
                )
                Spacer(Modifier.height(24.dp))

                ConnectCard(
                    serverInput = serverInput,
                    onServerInputChange = { value ->
                        serverInput = value
                        // An invitation belongs to the server it was scanned for.
                        if (inviteCode.isNotEmpty()) inviteCode = ""
                        if (probeState !is ProbeState.Idle && probeState !is ProbeState.Checking) {
                            probeState = ProbeState.Idle
                        }
                    },
                    inviteCode = inviteCode,
                    onRemoveInvite = { inviteCode = "" },
                    probeState = probeState,
                    checking = checking,
                    onStartProbe = { connectNow(serverInput, inviteCode) },
                    onScan = { launchScanner() },
                    onPrimaryAction = {
                        connectNow(serverInput, inviteCode)
                    },
                )

                if (lastServerUrl != null) {
                    Spacer(Modifier.height(14.dp))
                    LastServerCard(
                        lastServerUrl = lastServerUrl,
                        enabled = !checking,
                        onQuickConnect = {
                            serverInput = lastServerUrl
                            inviteCode = ""
                            connectNow(lastServerUrl, "")
                        },
                    )
                }

                if (httpWarning) {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "提示：HTTP 仅建议用于本机或受信任的局域网开发；正式部署请使用 HTTPS。",
                        style = MaterialTheme.typography.bodySmall,
                        color = HearthOrange.copy(alpha = 0.9f),
                        lineHeight = 18.sp,
                    )
                }

                Spacer(Modifier.height(26.dp))
                Footer()
                Spacer(Modifier.height(26.dp))
            }
        }
    }
}

@Composable
private fun BrandHeader() {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Image(
            painter = painterResource(R.drawable.hearth_mark),
            contentDescription = "Hearth 图标",
            modifier = Modifier.size(68.dp),
        )
        Spacer(Modifier.width(15.dp))
        Column {
            Text(
                text = "Hearth",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.ExtraBold,
                color = MaterialTheme.colorScheme.onBackground,
                letterSpacing = 0.2.sp,
            )
            Text(
                text = "炉边 · 空壳客户端",
                style = MaterialTheme.typography.labelLarge,
                color = HearthOrange,
                letterSpacing = 1.4.sp,
            )
        }
    }
}

@Composable
private fun ConnectCard(
    serverInput: String,
    onServerInputChange: (String) -> Unit,
    inviteCode: String,
    onRemoveInvite: () -> Unit,
    probeState: ProbeState,
    checking: Boolean,
    onStartProbe: () -> Unit,
    onScan: () -> Unit,
    onPrimaryAction: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(28.dp),
        color = Color.White.copy(alpha = 0.045f),
        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.09f)),
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
            Text(
                text = "连接服务器",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "地址会先通过 /api/v1/instance 校验，不会自动登录。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(14.dp))

            OutlinedTextField(
                value = serverInput,
                onValueChange = onServerInputChange,
                modifier = Modifier.fillMaxWidth(),
                enabled = !checking,
                singleLine = true,
                label = { Text("服务器地址") },
                placeholder = { Text("https://chat.example.com") },
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Uri,
                    imeAction = ImeAction.Go,
                ),
                keyboardActions = KeyboardActions(onGo = { onStartProbe() }),
                shape = RoundedCornerShape(16.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = HearthOrange,
                    unfocusedBorderColor = Color.White.copy(alpha = 0.16f),
                    disabledBorderColor = Color.White.copy(alpha = 0.10f),
                    cursorColor = HearthOrange,
                    focusedLabelColor = HearthOrange,
                    unfocusedLabelColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    focusedTextColor = MaterialTheme.colorScheme.onSurface,
                    unfocusedTextColor = MaterialTheme.colorScheme.onSurface,
                ),
            )

            if (inviteCode.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = HearthOrange.copy(alpha = 0.12f),
                    border = BorderStroke(1.dp, HearthOrange.copy(alpha = 0.24f)),
                ) {
                    Row(
                        modifier = Modifier.padding(start = 14.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "已附带邀请码",
                            modifier = Modifier.weight(1f),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        TextButton(
                            onClick = onRemoveInvite,
                            enabled = !checking,
                        ) {
                            Text("移除", color = HearthOrange)
                        }
                    }
                }
            }

            Spacer(Modifier.height(14.dp))
            OutlinedButton(
                onClick = onScan,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp),
                enabled = !checking,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, HearthOrange.copy(alpha = 0.62f)),
                colors = ButtonDefaults.outlinedButtonColors(
                    contentColor = HearthOrange,
                    disabledContentColor = HearthOrange.copy(alpha = 0.35f),
                ),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_qr_scan),
                    contentDescription = null,
                    modifier = Modifier.size(20.dp),
                    tint = HearthOrange,
                )
                Spacer(Modifier.width(9.dp))
                Text("扫码连接", fontWeight = FontWeight.SemiBold)
            }

            Spacer(Modifier.height(10.dp))
            Button(
                onClick = onPrimaryAction,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp),
                enabled = !checking,
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = HearthRed,
                    contentColor = Color.White,
                    disabledContainerColor = HearthRed.copy(alpha = 0.55f),
                    disabledContentColor = Color.White,
                ),
            ) {
                if (checking) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        color = Color.White,
                        strokeWidth = 2.dp,
                    )
                    Spacer(Modifier.width(10.dp))
                    Text("正在连接…", fontWeight = FontWeight.SemiBold)
                } else {
                    Text(
                        text = when (probeState) {
                            is ProbeState.Ready -> "进入 Hearth"
                            is ProbeState.Failed -> "重试连接"
                            else -> "连接"
                        },
                        fontWeight = FontWeight.Bold,
                    )
                }
            }

            when (probeState) {
                is ProbeState.Checking -> {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "正在读取服务器名称与注册方式，请稍候…",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                is ProbeState.Failed -> {
                    Spacer(Modifier.height(12.dp))
                    ErrorCard(probeState.message, onStartProbe)
                }
                is ProbeState.Ready -> {
                    Spacer(Modifier.height(14.dp))
                    ServerCard(probeState.info, probeState.url, inviteCode)
                }
                ProbeState.Idle -> Unit
            }
        }
    }
}

@Composable
private fun ErrorCard(message: String, onRetry: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.26f)),
    ) {
        Column(modifier = Modifier.padding(start = 14.dp, end = 8.dp, top = 12.dp, bottom = 8.dp)) {
            Text(
                text = "连接失败",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onErrorContainer,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onErrorContainer,
                lineHeight = 19.sp,
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onRetry) {
                    Icon(
                        painter = painterResource(R.drawable.ic_refresh),
                        contentDescription = null,
                        modifier = Modifier.size(17.dp),
                        tint = MaterialTheme.colorScheme.onErrorContainer,
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("重试", color = MaterialTheme.colorScheme.onErrorContainer)
                }
            }
        }
    }
}

@Composable
private fun ServerCard(info: InstanceInfo, url: String, inviteCode: String) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = Color.White.copy(alpha = 0.055f),
        border = BorderStroke(1.dp, HearthOrange.copy(alpha = 0.34f)),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Surface(
                    shape = CircleShape,
                    color = HearthRed.copy(alpha = 0.22f),
                ) {
                    Text(
                        text = "✓",
                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                        color = HearthOrange,
                        fontWeight = FontWeight.ExtraBold,
                    )
                }
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "服务器已验证",
                        style = MaterialTheme.typography.labelMedium,
                        color = HearthOrange,
                    )
                    Text(
                        text = info.name,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            if (!info.description.isNullOrBlank()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    text = info.description!!,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    lineHeight = 21.sp,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                InfoPill(
                    label = "注册方式",
                    value = info.registrationLabel,
                    modifier = Modifier.weight(1f),
                )
                if (!info.version.isNullOrBlank()) {
                    InfoPill(
                        label = "服务端版本",
                        value = info.version!!,
                        modifier = Modifier.weight(1f),
                    )
                }
            }

            if (info.inviteRequired) {
                Spacer(Modifier.height(10.dp))
                Text(
                    text = if (inviteCode.isNotEmpty()) {
                        "此服务器需要邀请码：进入时会自动携带当前邀请码。"
                    } else {
                        "此服务器需要邀请码：请重新扫描邀请二维码，或在进入后按页面提示填写。"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = HearthOrange,
                    lineHeight = 19.sp,
                )
            }

            if (!info.announcement.isNullOrBlank()) {
                Spacer(Modifier.height(10.dp))
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = HearthOrange.copy(alpha = 0.10f),
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(
                            text = "服务器公告",
                            style = MaterialTheme.typography.labelMedium,
                            color = HearthOrange,
                            fontWeight = FontWeight.Bold,
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = info.announcement!!,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            lineHeight = 19.sp,
                        )
                    }
                }
            }

            if (ServerProbe.isInsecure(url)) {
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "当前地址使用 HTTP 明文传输。正式使用请切换到 HTTPS，避免登录凭据被窃听。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                    lineHeight = 18.sp,
                )
            }
        }
    }
}

@Composable
private fun InfoPill(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .background(Color.White.copy(alpha = 0.055f), RoundedCornerShape(13.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun LastServerCard(
    lastServerUrl: String,
    enabled: Boolean,
    onQuickConnect: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = Color.White.copy(alpha = 0.035f),
        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.08f)),
    ) {
        Row(
            modifier = Modifier.padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "上次连接的服务器",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = lastServerUrl.substringAfter("://").trimEnd('/'),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            TextButton(onClick = onQuickConnect, enabled = enabled) {
                Icon(
                    painter = painterResource(R.drawable.ic_refresh),
                    contentDescription = null,
                    modifier = Modifier.size(17.dp),
                    tint = HearthOrange.copy(alpha = if (enabled) 1f else 0.35f),
                )
                Spacer(Modifier.width(5.dp))
                Text("快捷连接", color = HearthOrange.copy(alpha = if (enabled) 1f else 0.35f))
            }
        }
    }
}

@Composable
private fun Footer() {
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = "Hearth ${BuildConfig.VERSION_NAME} · 空壳客户端",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "账号与数据只属于你选择的服务器",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f),
        )
    }
}
