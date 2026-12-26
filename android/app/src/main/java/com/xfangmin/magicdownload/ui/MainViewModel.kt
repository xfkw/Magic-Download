package com.xfangmin.magicdownload.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.xfangmin.magicdownload.BuildConfig
import com.xfangmin.magicdownload.EngineInitState
import com.xfangmin.magicdownload.MagicDownloadApp
import com.xfangmin.magicdownload.data.AppLanguage
import com.xfangmin.magicdownload.data.AppSettings
import com.xfangmin.magicdownload.data.AppTheme
import com.xfangmin.magicdownload.data.BatchEntry
import com.xfangmin.magicdownload.data.CookieFormatter
import com.xfangmin.magicdownload.data.DownloadTask
import com.xfangmin.magicdownload.data.FormatOption
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.data.ParsedMediaInfo
import com.xfangmin.magicdownload.data.PathSanitizer
import com.xfangmin.magicdownload.data.SettingsStore
import com.xfangmin.magicdownload.data.SubtitleMode
import com.xfangmin.magicdownload.data.TaskFilter
import com.xfangmin.magicdownload.data.TaskStatus
import com.xfangmin.magicdownload.engine.AppReleaseInfo
import com.xfangmin.magicdownload.engine.AppUpdater
import com.xfangmin.magicdownload.engine.CloudCookieSync
import com.xfangmin.magicdownload.engine.CloudPullResult
import com.xfangmin.magicdownload.engine.DownloadForegroundService
import com.xfangmin.magicdownload.engine.DownloadRepository
import com.xfangmin.magicdownload.engine.SpeedSmoother
import com.xfangmin.magicdownload.engine.YtDlpUpdater
import com.xfangmin.magicdownload.i18n.Strings
import com.xfangmin.magicdownload.i18n.UiStrings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

enum class MainTab { TASKS, SETTINGS, ABOUT }

sealed interface AppUpdateUiState {
    data object Idle : AppUpdateUiState
    data object Checking : AppUpdateUiState
    data class UpToDate(val currentVersion: String) : AppUpdateUiState
    data class Available(val info: AppReleaseInfo) : AppUpdateUiState
    data class Downloading(
        val info: AppReleaseInfo,
        val percent: Int,
        val downloadedBytes: Long,
        val totalBytes: Long,
    ) : AppUpdateUiState
    data class ReadyToInstall(val info: AppReleaseInfo, val apkFile: File) : AppUpdateUiState
    data class Error(val message: String) : AppUpdateUiState
}

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as MagicDownloadApp
    private val store = SettingsStore(application)
    private val repo = DownloadRepository(application, store)

    val engineState: StateFlow<EngineInitState> = app.engineState

    private val _settings = MutableStateFlow(store.loadSettings())
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    private val _tasks = MutableStateFlow(store.loadHistory())
    val tasks: StateFlow<List<DownloadTask>> = _tasks.asStateFlow()

    private val _activeTab = MutableStateFlow(MainTab.TASKS)
    val activeTab: StateFlow<MainTab> = _activeTab.asStateFlow()

    private val _filter = MutableStateFlow(TaskFilter.ALL)
    val filter: StateFlow<TaskFilter> = _filter.asStateFlow()

    private val _urlInput = MutableStateFlow("")
    val urlInput: StateFlow<String> = _urlInput.asStateFlow()

    private val _isParsing = MutableStateFlow(false)
    val isParsing: StateFlow<Boolean> = _isParsing.asStateFlow()

    private val _parsedInfo = MutableStateFlow<ParsedMediaInfo?>(null)
    val parsedInfo: StateFlow<ParsedMediaInfo?> = _parsedInfo.asStateFlow()

    private val _existingVideoSubfolders = MutableStateFlow<List<String>>(emptyList())
    val existingVideoSubfolders: StateFlow<List<String>> = _existingVideoSubfolders.asStateFlow()

    private val _isUpdatingEngine = MutableStateFlow(false)
    val isUpdatingEngine: StateFlow<Boolean> = _isUpdatingEngine.asStateFlow()

    private val _toastMessage = MutableStateFlow<String?>(null)
    val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

    private val _parseError = MutableStateFlow<String?>(null)
    val parseError: StateFlow<String?> = _parseError.asStateFlow()

    private val _isSyncingCloud = MutableStateFlow(false)
    val isSyncingCloud: StateFlow<Boolean> = _isSyncingCloud.asStateFlow()

    private val _cloudSyncStatus = MutableStateFlow("")
    val cloudSyncStatus: StateFlow<String> = _cloudSyncStatus.asStateFlow()

    private val _appUpdateState = MutableStateFlow<AppUpdateUiState>(AppUpdateUiState.Idle)
    val appUpdateState: StateFlow<AppUpdateUiState> = _appUpdateState.asStateFlow()

    private val _showBatchDialog = MutableStateFlow(false)
    val showBatchDialog: StateFlow<Boolean> = _showBatchDialog.asStateFlow()

    private val _batchInitialUrl = MutableStateFlow("")
    val batchInitialUrl: StateFlow<String> = _batchInitialUrl.asStateFlow()

    private val _batchInitialMode = MutableStateFlow(0)
    val batchInitialMode: StateFlow<Int> = _batchInitialMode.asStateFlow()

    private val _isBatchParsing = MutableStateFlow(false)
    val isBatchParsing: StateFlow<Boolean> = _isBatchParsing.asStateFlow()

    private val _batchTitle = MutableStateFlow("")
    val batchTitle: StateFlow<String> = _batchTitle.asStateFlow()

    private val _batchEntries = MutableStateFlow<List<BatchEntry>>(emptyList())
    val batchEntries: StateFlow<List<BatchEntry>> = _batchEntries.asStateFlow()

    private val _batchError = MutableStateFlow<String?>(null)
    val batchError: StateFlow<String?> = _batchError.asStateFlow()

    private val batchSemaphore = Semaphore(2)

    private val runningJobs = ConcurrentHashMap<String, Job>()

    init {
        val cfg = _settings.value
        if (cfg.cloudAutoSync && cfg.cloudSyncUrl.isNotBlank() && cfg.cloudSyncToken.isNotBlank()) {
            syncCookiesFromCloud(silent = true, force = false)
        }
        viewModelScope.launch {
            delay(3_000L)
            checkForAppUpdate(silent = true)
        }
    }

    private fun curStrings(): UiStrings = Strings.of(_settings.value.language)

    fun setTab(tab: MainTab) { _activeTab.value = tab }
    fun setFilter(f: TaskFilter) { _filter.value = f }
    fun setUrlInput(url: String) {
        _urlInput.value = url
        _parseError.value = null
    }
    fun clearToast() { _toastMessage.value = null }
    fun clearParseError() { _parseError.value = null }
    fun dismissParsedSheet() { _parsedInfo.value = null }

    private fun formatActionableError(rawErr: String, isParse: Boolean): String {
        val cleaned = SpeedSmoother.extractErrorSummary(rawErr)
        val looksLikeBotOrAuth = listOf(
            "sign in to confirm",
            "not a bot",
            "cookies are no longer valid",
            "login required",
            "private video",
        ).any { rawErr.contains(it, ignoreCase = true) }
        if (looksLikeBotOrAuth) {
            return when (_settings.value.language) {
                AppLanguage.ZH_CN -> "YouTube 需要验证登录态：请点击「登录 YouTube」完成账号登录，或在「设置 → 导入 Cookies」导入 cookies.txt"
                AppLanguage.JA -> "YouTube のログイン確認が必要です。「ログイン」または「設定 → Cookies」で cookies.txt を設定してください"
                AppLanguage.KO -> "YouTube 로그인 인증이 필요합니다. 'YouTube 로그인' 또는 '설정 → Cookies'를 이용해 주세요"
                AppLanguage.EN -> "YouTube requires sign-in cookies. Tap YouTube Sign-In or paste cookies.txt in Settings."
            }
        }
        val looksLikeNetworkTimeout = listOf(
            "timed out",
            "unable to download",
            "urlopen",
            "connection",
            "network is unreachable",
            "failed to resolve",
        ).any { rawErr.contains(it, ignoreCase = true) }
        if (looksLikeNetworkTimeout && _settings.value.proxyUrl.isBlank()) {
            return when (_settings.value.language) {
                AppLanguage.ZH_CN -> "连接超时：访问 YouTube 等站点请先在「设置 → 代理」填写代理地址（雷电模拟器通常为 http://172.16.1.2:端口）"
                AppLanguage.JA -> "接続タイムアウトです。YouTube 等には「設定 → プロキシ」を設定してください"
                AppLanguage.KO -> "연결 시간 초과입니다. YouTube 등은 '설정 → 프록시'를 입력해 주세요"
                AppLanguage.EN -> "Connection timed out. Configure a proxy in Settings -> Proxy for YouTube/blocked sites."
            }
        }
        val looksLikeOutdatedEngine = listOf(
            "older than 90 days",
            "http error 403",
            "signature extraction",
            "n challenge",
            "unable to extract",
            "sabr",
        ).any { rawErr.contains(it, ignoreCase = true) }
        if (looksLikeOutdatedEngine) {
            val detail = cleaned.ifBlank { "HTTP 403 / Outdated yt-dlp" }.take(140)
            return when (_settings.value.language) {
                AppLanguage.ZH_CN -> "请先在「设置 → 一键更新内置 yt-dlp 内核」升级引擎后重试：$detail"
                AppLanguage.JA -> "「設定 → yt-dlp 更新」を実行して再試行してください：$detail"
                AppLanguage.KO -> "'설정 → yt-dlp 업데이트' 후 다시 시도해 주세요: $detail"
                AppLanguage.EN -> "Please update yt-dlp in Settings and retry: $detail"
            }
        }
        val prefix = if (isParse) curStrings().toastParseFailed else ""
        return prefix + cleaned.ifBlank { "Unknown error" }.take(180)
    }

    fun setThemeQuick(theme: AppTheme) {
        updateAndSaveSettings(_settings.value.copy(theme = theme))
    }

    fun setLanguageQuick(lang: AppLanguage) {
        updateAndSaveSettings(_settings.value.copy(language = lang))
    }

    fun updateAndSaveSettings(next: AppSettings, showToast: Boolean = false) {
        store.saveSettings(next)
        _settings.value = store.loadSettings()
        if (showToast) {
            _toastMessage.value = curStrings().settingsSaved
        }
    }

    fun saveCookiesFromWebLogin(site: CookieSite, domainHeaders: List<Pair<String, String>>) {
        val merged = CookieFormatter.mergeCookieHeadersIntoNetscape(
            existingNetscape = _settings.value.cookiesText,
            domainHeaders = domainHeaders,
        )
        if (merged.totalCount == 0 || merged.netscapeText.isBlank()) {
            _toastMessage.value = when (_settings.value.language) {
                AppLanguage.ZH_CN -> "未读取到有效 Cookies，请先完成账号登录再保存"
                AppLanguage.JA -> "有効な Cookies が見つかりませんでした。ログイン後に保存してください"
                AppLanguage.KO -> "유효한 Cookies를 찾지 못했습니다. 로그인 후 저장해 주세요"
                AppLanguage.EN -> "No cookies captured yet. Please complete sign-in first."
            }
            return
        }
        updateAndSaveSettings(_settings.value.copy(cookiesText = merged.netscapeText), showToast = false)
        _parseError.value = null
        val loggedIn = when (site) {
            CookieSite.YOUTUBE -> merged.hasYoutubeLogin
            CookieSite.BILIBILI -> merged.hasBiliLogin
        }
        _toastMessage.value = when (_settings.value.language) {
            AppLanguage.ZH_CN -> if (loggedIn) {
                "已保存 ${merged.totalCount} 条 Cookies（登录态有效），可重新点击解析下载"
            } else {
                "已同步 ${merged.totalCount} 条站点 Cookies（未检测到账号登录令牌，如仍报错请确认登录成功后再点保存）"
            }
            AppLanguage.JA -> "Cookies を ${merged.totalCount} 件保存しました"
            AppLanguage.KO -> "Cookies ${merged.totalCount}개를 저장했습니다"
            AppLanguage.EN -> if (loggedIn) {
                "Saved ${merged.totalCount} cookies (account session active)."
            } else {
                "Saved ${merged.totalCount} cookies (no login token detected yet)."
            }
        }
    }

    fun importCookiesFileText(rawText: String) {
        val cleaned = rawText.trim()
        if (cleaned.isEmpty()) {
            _toastMessage.value = when (_settings.value.language) {
                AppLanguage.ZH_CN -> "导入的文件内容为空"
                else -> "Selected file is empty"
            }
            return
        }
        updateAndSaveSettings(_settings.value.copy(cookiesText = cleaned + "\n"), showToast = false)
        _parseError.value = null
        _toastMessage.value = when (_settings.value.language) {
            AppLanguage.ZH_CN -> "已导入 Cookies 文件并保存"
            else -> "Cookies file imported and saved"
        }
    }

    fun syncCookiesFromCloud(silent: Boolean = false, force: Boolean = false) {
        viewModelScope.launch {
            pullCloudInternal(silent = silent, force = force)
        }
    }

    fun saveAndSyncCloud(next: AppSettings) {
        updateAndSaveSettings(next, showToast = false)
        viewModelScope.launch {
            pullCloudInternal(silent = false, force = true)
        }
    }

    private suspend fun pullCloudInternal(silent: Boolean, force: Boolean): Boolean {
        val cfg = _settings.value
        val url = cfg.cloudSyncUrl.trim()
        val token = cfg.cloudSyncToken.trim()
        if (url.isEmpty() || token.isEmpty()) {
            if (!silent) {
                val msg = when (cfg.language) {
                    AppLanguage.ZH_CN -> "请先填写阿里云同步地址和同步密钥"
                    AppLanguage.JA -> "同期先 URL とトークンを入力してください"
                    AppLanguage.KO -> "동기화 URL과 토큰을 먼저 입력해 주세요"
                    AppLanguage.EN -> "Please enter Cloud Sync URL and Token first"
                }
                _cloudSyncStatus.value = msg
                _toastMessage.value = msg
            }
            return false
        }
        if (_isSyncingCloud.value) return false
        _isSyncingCloud.value = true
        return try {
            val res = CloudCookieSync.pullFromCloud(
                baseUrl = url,
                token = token,
                lastVersion = if (force) "" else cfg.cloudLastVersion,
            )
            when (res) {
                is CloudPullResult.Updated -> {
                    val merged = _settings.value.copy(
                        cookiesText = res.cookiesText,
                        cloudLastVersion = res.version,
                        cloudLastSyncAt = res.updatedAt,
                    )
                    updateAndSaveSettings(merged, showToast = false)
                    _parseError.value = null
                    val msg = when (cfg.language) {
                        AppLanguage.ZH_CN -> "已从阿里云同步最新 Cookies"
                        AppLanguage.JA -> "クラウドから最新 Cookies を同期しました"
                        AppLanguage.KO -> "클라우드에서 최신 Cookies를 동기화했습니다"
                        AppLanguage.EN -> "Synced latest cookies from cloud"
                    }
                    _cloudSyncStatus.value = msg
                    if (!silent) _toastMessage.value = msg
                    true
                }
                CloudPullResult.UpToDate -> {
                    val msg = when (cfg.language) {
                        AppLanguage.ZH_CN -> "云端 Cookies 已是最新版本"
                        AppLanguage.JA -> "Cookies は最新です"
                        AppLanguage.KO -> "클라우드 Cookies가 최신 상태입니다"
                        AppLanguage.EN -> "Cloud cookies already up to date"
                    }
                    _cloudSyncStatus.value = msg
                    if (!silent) _toastMessage.value = msg
                    false
                }
                CloudPullResult.Empty -> {
                    val msg = when (cfg.language) {
                        AppLanguage.ZH_CN -> "云端尚未上传 Cookie，请先在 PC 端推送"
                        AppLanguage.JA -> "クラウドに Cookies が未登録です"
                        AppLanguage.KO -> "클라우드에 아직 업로드된 Cookie가 없습니다"
                        AppLanguage.EN -> "No cookies stored in cloud yet"
                    }
                    _cloudSyncStatus.value = msg
                    if (!silent) _toastMessage.value = msg
                    false
                }
                is CloudPullResult.Error -> {
                    Log.w("MagicDownload", "Cloud cookie sync failed: ${res.message}")
                    val msg = when (cfg.language) {
                        AppLanguage.ZH_CN -> "云同步失败：${res.message}"
                        else -> "Cloud sync failed: ${res.message}"
                    }
                    _cloudSyncStatus.value = msg
                    if (!silent) _toastMessage.value = msg
                    false
                }
            }
        } finally {
            _isSyncingCloud.value = false
        }
    }

    fun onSharedText(rawText: String?) {
        val extracted = SpeedSmoother.extractFirstHttpUrl(rawText) ?: return
        _activeTab.value = MainTab.TASKS
        _urlInput.value = extracted
        _toastMessage.value = curStrings().toastSharedDetected
        parseCurrentUrl()
    }

    fun openBatchDialog(initialUrl: String = "", initialMode: Int = 0) {
        _batchInitialUrl.value = initialUrl
        _batchInitialMode.value = initialMode
        _batchError.value = null
        _showBatchDialog.value = true
    }

    fun dismissBatchDialog() {
        _showBatchDialog.value = false
    }

    private fun isBatchOrProfileUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.contains("douyin.com/user/") ||
            lower.contains("iesdouyin.com/share/user/") ||
            lower.contains("space.bilibili.com/") ||
            lower.contains("youtube.com/playlist") ||
            lower.contains("youtube.com/@") ||
            lower.contains("/channel/")
    }

    fun parseBatchPlaylist(url: String, limit: Int = 50) {
        val clean = SpeedSmoother.extractFirstHttpUrl(url)
        if (clean == null) {
            _batchError.value = curStrings().toastInvalidUrl
            return
        }
        if (_isBatchParsing.value) return
        _isBatchParsing.value = true
        _batchError.value = null
        _batchEntries.value = emptyList()
        viewModelScope.launch {
            try {
                val (author, list) = repo.parseBatchPlaylist(clean, _settings.value, limit)
                _batchTitle.value = author
                _batchEntries.value = list
                if (list.isEmpty()) {
                    _batchError.value = "未解析到可用视频，请确认链接为公开主页或播放列表后重试"
                }
            } catch (t: Throwable) {
                Log.e("MagicDownload", "parseBatchPlaylist failed: $clean", t)
                _batchError.value = formatActionableError(t.message.orEmpty(), isParse = true)
            } finally {
                _isBatchParsing.value = false
            }
        }
    }

    fun enqueueBatchUrls(
        items: List<Pair<String, String>>,
        qualityLabel: String,
        mediaType: MediaType,
        subFolder: String,
    ) {
        if (items.isEmpty()) return
        val fmtExpr = when {
            mediaType == MediaType.AUDIO -> "bestaudio/best"
            qualityLabel == "720p" -> "bestvideo[height<=720]+bestaudio/best[height<=720]/best"
            else -> "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
        }
        val newTasks = items.map { (url, title) ->
            DownloadTask(
                id = UUID.randomUUID().toString().take(8),
                url = url,
                title = title.ifBlank { "视频" },
                thumbnail = "",
                quality = qualityLabel,
                formatId = fmtExpr,
                needsMerge = mediaType == MediaType.VIDEO,
                mediaType = mediaType,
                subtitleMode = SubtitleMode.NONE,
                embedSubs = false,
                embedMeta = false,
                clipStart = "",
                clipEnd = "",
                subFolder = subFolder.trim(),
                status = TaskStatus.QUEUED,
            )
        }
        _tasks.update { newTasks.reversed() + it }
        _showBatchDialog.value = false
        _urlInput.value = ""
        _toastMessage.value = "已加入批量队列（${newTasks.size} 个任务）"

        newTasks.forEach { task ->
            val job = viewModelScope.launch {
                batchSemaphore.withPermit {
                    runTask(task)
                }
            }
            runningJobs[task.id] = job
        }
    }

    fun parseCurrentUrl() {
        val raw = _urlInput.value.trim()
        val allUrls = SpeedSmoother.extractAllHttpUrls(raw)
        if (allUrls.size > 1) {
            openBatchDialog(initialUrl = raw, initialMode = 1)
            return
        }
        val url = SpeedSmoother.extractFirstHttpUrl(raw)
        if (url == null) {
            _toastMessage.value = curStrings().toastInvalidUrl
            return
        }
        if (isBatchOrProfileUrl(url)) {
            openBatchDialog(initialUrl = url, initialMode = 0)
            return
        }
        if (_isParsing.value) return
        _isParsing.value = true
        _parseError.value = null
        _existingVideoSubfolders.value = store.listExistingSubfolders(_settings.value, MediaType.VIDEO)
        viewModelScope.launch {
            try {
                val info = try {
                    repo.parseVideoInfo(url, _settings.value)
                } catch (firstErr: Throwable) {
                    val errText = firstErr.message.orEmpty()
                    val isAuthErr = listOf("sign in to confirm", "not a bot", "cookies are no longer valid", "login required")
                        .any { errText.contains(it, ignoreCase = true) }
                    val cfgNow = _settings.value
                    if (isAuthErr && cfgNow.cloudSyncUrl.isNotBlank() && cfgNow.cloudSyncToken.isNotBlank()) {
                        val beforeCookies = cfgNow.cookiesText
                        val pulled = pullCloudInternal(silent = true, force = true)
                        if (pulled && _settings.value.cookiesText != beforeCookies) {
                            repo.parseVideoInfo(url, _settings.value)
                        } else {
                            throw firstErr
                        }
                    } else {
                        throw firstErr
                    }
                }
                _parsedInfo.value = info
            } catch (t: Throwable) {
                Log.e("MagicDownload", "parseVideoInfo failed: $url", t)
                val msg = formatActionableError(t.message.orEmpty(), isParse = true)
                _parseError.value = msg
                _toastMessage.value = msg
            } finally {
                _isParsing.value = false
            }
        }
    }

    fun enqueueDownload(
        info: ParsedMediaInfo,
        format: FormatOption,
        subtitleMode: SubtitleMode,
        embedSubs: Boolean,
        embedMeta: Boolean,
        clipStart: String,
        clipEnd: String,
        subFolder: String,
    ) {
        val sTrim = clipStart.trim()
        val eTrim = clipEnd.trim()
        val sSec = if (sTrim.isNotEmpty()) SpeedSmoother.parseClipSeconds(sTrim) else null
        val eSec = if (eTrim.isNotEmpty()) SpeedSmoother.parseClipSeconds(eTrim) else null
        if ((sTrim.isNotEmpty() && sSec == null) ||
            (eTrim.isNotEmpty() && eSec == null) ||
            (sSec != null && eSec != null && eSec <= sSec)
        ) {
            _toastMessage.value = curStrings().toastClipInvalid
            return
        }

        val id = UUID.randomUUID().toString().take(8)
        val rangeTag = if (sTrim.isNotEmpty() || eTrim.isNotEmpty()) " · ${sTrim.ifEmpty { "0:00" }}-${eTrim.ifEmpty { "END" }}" else ""
        val task = DownloadTask(
            id = id,
            url = info.url,
            title = info.title,
            uploader = info.uploader,
            thumbnail = info.thumbnail,
            quality = format.quality + rangeTag,
            formatId = format.formatId,
            mediaType = format.mediaType,
            needsMerge = format.needsMerge,
            subtitleMode = subtitleMode,
            embedSubs = embedSubs,
            embedMeta = embedMeta,
            clipStart = sTrim,
            clipEnd = eTrim,
            subFolder = subFolder.trim(),
            status = TaskStatus.QUEUED,
        )

        _parsedInfo.value = null
        _urlInput.value = ""
        _tasks.update { listOf(task) + it }
        _toastMessage.value = curStrings().toastEnqueued

        val job = viewModelScope.launch {
            runTask(task)
        }
        runningJobs[id] = job
    }

    private suspend fun runTask(initial: DownloadTask) {
        val cfg = _settings.value
        val strings = curStrings()
        updateTask(initial.id) { it.copy(status = TaskStatus.DOWNLOADING, progress = 0f) }
        DownloadForegroundService.updateProgress(app, initial.title, strings.stDownloading, 0)

        try {
            val outFile = repo.downloadTask(initial, cfg) { pct, speedBps, eta, status ->
                updateTask(initial.id) {
                    it.copy(
                        status = status,
                        progress = pct.coerceAtLeast(it.progress),
                        speedBps = speedBps,
                        etaLabel = eta,
                    )
                }
                val spStr = if (speedBps > 0) "${SpeedSmoother.formatSize(speedBps)}/s" else ""
                val msg = listOf(strings.statusName(status), "${pct.toInt()}%", spStr).filter { s -> s.isNotEmpty() }.joinToString(" · ")
                DownloadForegroundService.updateProgress(app, initial.title, msg, pct.toInt())
            }

            updateTask(initial.id) {
                it.copy(
                    status = TaskStatus.COMPLETED,
                    progress = 100f,
                    speedBps = 0L,
                    etaLabel = "",
                    outputDir = outFile.parent ?: "",
                    filePath = outFile.absolutePath,
                    fileName = outFile.name,
                    fileSize = outFile.length(),
                )
            }
            store.saveHistory(_tasks.value)
            _toastMessage.value = strings.toastDone + outFile.name
        } catch (t: Throwable) {
            Log.e("MagicDownload", "downloadTask failed: ${initial.url}", t)
            val cur = _tasks.value.firstOrNull { it.id == initial.id }
            if (cur?.status != TaskStatus.CANCELLED) {
                updateTask(initial.id) {
                    it.copy(
                        status = TaskStatus.ERROR,
                        speedBps = 0L,
                        etaLabel = "",
                        error = formatActionableError(t.message.orEmpty(), isParse = false),
                    )
                }
            }
        } finally {
            runningJobs.remove(initial.id)
            val stillRunning = _tasks.value.any {
                it.status == TaskStatus.DOWNLOADING || it.status == TaskStatus.MERGING || it.status == TaskStatus.QUEUED
            }
            if (!stillRunning) {
                DownloadForegroundService.stop(app)
            }
        }
    }

    private fun updateTask(id: String, transform: (DownloadTask) -> DownloadTask) {
        _tasks.update { list -> list.map { if (it.id == id) transform(it) else it } }
    }

    fun cancelOrDeleteTask(task: DownloadTask) {
        if (task.status == TaskStatus.DOWNLOADING || task.status == TaskStatus.MERGING || task.status == TaskStatus.QUEUED) {
            updateTask(task.id) { it.copy(status = TaskStatus.CANCELLED, speedBps = 0L, etaLabel = "") }
            repo.cancelTask(task.id)
            runningJobs.remove(task.id)?.cancel()
        } else {
            if (task.filePath.isNotBlank()) {
                runCatching { File(task.filePath).delete() }
            }
            _tasks.update { list -> list.filterNot { it.id == task.id } }
            store.saveHistory(_tasks.value)
        }
    }

    fun openDownloadedFile(task: DownloadTask) {
        if (task.filePath.isBlank()) return
        val f = File(task.filePath)
        if (!f.exists()) return
        runCatching {
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", f)
            val mime = if (task.mediaType == MediaType.AUDIO) "audio/*" else "video/*"
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            app.startActivity(intent)
        }
    }

    fun shareDownloadedFile(task: DownloadTask) {
        if (task.filePath.isBlank()) return
        val f = File(task.filePath)
        if (!f.exists()) return
        runCatching {
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", f)
            val mime = if (task.mediaType == MediaType.AUDIO) "audio/*" else "video/*"
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(intent, task.fileName).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            app.startActivity(chooser)
        }
    }

    fun updateYtDlpEngine() {
        if (_isUpdatingEngine.value) return
        _isUpdatingEngine.value = true
        _toastMessage.value = curStrings().updatingEngine
        viewModelScope.launch {
            try {
                val ver = repo.updateYtDlp(_settings.value)
                app.refreshVersion(ver)
                _toastMessage.value = curStrings().engineUpdated + ver
            } catch (t: Throwable) {
                Log.e("MagicDownload", "updateYtDlp failed", t)
                _toastMessage.value = curStrings().engineError + ": " + (t.message ?: "")
            } finally {
                _isUpdatingEngine.value = false
            }
        }
    }

    fun checkForAppUpdate(silent: Boolean = false) {
        val cur = _appUpdateState.value
        if (cur is AppUpdateUiState.Checking || cur is AppUpdateUiState.Downloading) return
        if (!silent) {
            _appUpdateState.value = AppUpdateUiState.Checking
        }
        viewModelScope.launch {
            try {
                val proxy = repo.resolveEffectiveProxy(_settings.value)
                val info = withContext(Dispatchers.IO) {
                    AppUpdater.checkLatestRelease(BuildConfig.VERSION_NAME, proxy)
                }
                _appUpdateState.value = if (info.hasUpdate) {
                    AppUpdateUiState.Available(info)
                } else {
                    if (silent) return@launch
                    AppUpdateUiState.UpToDate(info.currentVersion)
                }
            } catch (t: Throwable) {
                Log.w("MagicDownload", "checkForAppUpdate failed: ${t.message}")
                if (!silent) {
                    val detail = (t.message ?: t.javaClass.simpleName).take(120)
                    _appUpdateState.value = AppUpdateUiState.Error("${curStrings().aboutUpdateFailed}: $detail")
                }
            }
        }
    }

    fun downloadAndInstallAppUpdate() {
        when (val cur = _appUpdateState.value) {
            is AppUpdateUiState.ReadyToInstall -> {
                if (cur.apkFile.exists()) {
                    installApkFile(cur.apkFile)
                    return
                }
            }
            is AppUpdateUiState.Available -> {
                val info = cur.info
                if (info.downloadUrl.isBlank()) {
                    _appUpdateState.value = AppUpdateUiState.Error(curStrings().aboutUpdateFailed)
                    return
                }
                _appUpdateState.value = AppUpdateUiState.Downloading(info, 0, 0L, info.assetSize)
                viewModelScope.launch {
                    try {
                        val proxy = repo.resolveEffectiveProxy(_settings.value)
                        val apkFile = withContext(Dispatchers.IO) {
                            AppUpdater.downloadApk(app, info, proxy) { pct, dl, tot ->
                                _appUpdateState.value = AppUpdateUiState.Downloading(info, pct, dl, tot)
                            }
                        }
                        _appUpdateState.value = AppUpdateUiState.ReadyToInstall(info, apkFile)
                        installApkFile(apkFile)
                    } catch (t: Throwable) {
                        Log.e("MagicDownload", "downloadAndInstallAppUpdate failed", t)
                        val detail = (t.message ?: t.javaClass.simpleName).take(140)
                        _appUpdateState.value = AppUpdateUiState.Error("${curStrings().aboutUpdateFailed}: $detail")
                    }
                }
            }
            else -> checkForAppUpdate(silent = false)
        }
    }

    private fun installApkFile(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !app.packageManager.canRequestPackageInstalls()) {
            _toastMessage.value = curStrings().aboutAllowUnknownSources
            runCatching {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${app.packageName}"),
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                app.startActivity(permIntent)
            }
            return
        }
        runCatching {
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            app.startActivity(intent)
        }.onFailure { t ->
            Log.e("MagicDownload", "installApkFile failed", t)
            _toastMessage.value = "${curStrings().aboutUpdateFailed}: ${t.message}"
        }
    }

    fun formatPathPreview(mediaType: MediaType, subFolder: String): String {
        val cfg = _settings.value
        val parts = mutableListOf("Download", "Magic Download")
        if (cfg.autoSubdir) {
            parts.add(if (mediaType == MediaType.AUDIO) cfg.audioSubdir else cfg.videoSubdir)
        }
        parts.addAll(PathSanitizer.sanitizeRelativeSubPath(subFolder))
        return parts.joinToString("/")
    }
}
