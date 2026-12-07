package com.xfangmin.magicdownload

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.xfangmin.magicdownload.data.SettingsStore
import com.xfangmin.magicdownload.engine.DownloadRepository
import com.xfangmin.magicdownload.engine.YtDlpUpdater
import com.yausername.aria2c.Aria2c
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

sealed interface EngineInitState {
    data object Loading : EngineInitState
    data class Ready(val ytDlpVersion: String = "") : EngineInitState
    data class Error(val message: String) : EngineInitState
}

class MagicDownloadApp : Application() {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _engineState = MutableStateFlow<EngineInitState>(EngineInitState.Loading)
    val engineState: StateFlow<EngineInitState> = _engineState.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        initEngineAsync()
    }

    fun initEngineAsync() {
        _engineState.value = EngineInitState.Loading
        appScope.launch {
            try {
                YoutubeDL.getInstance().init(this@MagicDownloadApp)
                FFmpeg.getInstance().init(this@MagicDownloadApp)
                runCatching { Aria2c.getInstance().init(this@MagicDownloadApp) }
                val ver = YtDlpUpdater.detectInstalledVersion(this@MagicDownloadApp)
                _engineState.value = EngineInitState.Ready(ver)

                val prefs = getSharedPreferences("magic_download_prefs", MODE_PRIVATE)
                val now = System.currentTimeMillis()
                val lastCheck = prefs.getLong("ytdlp_auto_check_ts", 0L)
                val needsUpgrade = ver.isBlank() || ver.startsWith("2025.") || (now - lastCheck) > 24L * 3600L * 1000L
                if (needsUpgrade) {
                    appScope.launch {
                        prefs.edit().putLong("ytdlp_auto_check_ts", now).apply()
                        runCatching {
                            val store = SettingsStore(this@MagicDownloadApp)
                            val repo = DownloadRepository(this@MagicDownloadApp, store)
                            val proxy = repo.resolveEffectiveProxy(store.loadSettings())
                            val updatedVer = YtDlpUpdater.update(this@MagicDownloadApp, proxy)
                            if (updatedVer.isNotBlank()) {
                                _engineState.value = EngineInitState.Ready(updatedVer)
                            }
                        }
                    }
                }
            } catch (t: Throwable) {
                _engineState.value = EngineInitState.Error(t.message ?: "Engine init failed")
            }
        }
    }

    fun refreshVersion(version: String) {
        if (version.isNotBlank()) {
            _engineState.value = EngineInitState.Ready(version)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Magic Download",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Active video and file downloads"
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    companion object {
        const val CHANNEL_ID = "magic_download_channel"
    }
}
