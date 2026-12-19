package com.hearth.client

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.concurrent.atomic.AtomicInteger

/**
 * Local system notifications posted on behalf of the Web SPA. This is the v1
 * online path described in design chapter 7.4 (WebSocket in the page + local
 * notification while the app process is alive); no cloud push SDK is bundled.
 */
object HearthNotifications {
    const val CHANNEL_ID = "hearth_notifications"
    private const val CHANNEL_NAME = "Hearth 通知"
    private const val CHANNEL_DESCRIPTION = "来自 Hearth Web 应用的新消息、任务与公告"

    private val nextId = AtomicInteger(1000)

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = CHANNEL_DESCRIPTION
            }
            manager.createNotificationChannel(channel)
        }
    }

    fun show(context: Context, title: String, body: String, link: String?) {
        ensureChannel(context)
        val notificationId = nextId.getAndIncrement()
        val openIntent = Intent(context, MainActivity::class.java).apply {
            action = MainActivity.ACTION_OPEN_LINK
            putExtra(MainActivity.EXTRA_LINK, link)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_hearth)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true)
        if (!body.isNullOrBlank()) {
            builder.setTicker(body)
        }
        try {
            NotificationManagerCompat.from(context).notify(notificationId, builder.build())
        } catch (e: SecurityException) {
            // The bridge checks POST_NOTIFICATIONS first. If the permission is
            // revoked between check and notify, ignore instead of crashing.
        }
    }
}
