package com.xfangmin.magicdownload.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Palette
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.xfangmin.magicdownload.BuildConfig
import com.xfangmin.magicdownload.EngineInitState
import com.xfangmin.magicdownload.R
import com.xfangmin.magicdownload.data.AppLanguage
import com.xfangmin.magicdownload.data.AppSettings
import com.xfangmin.magicdownload.data.AppTheme
import com.xfangmin.magicdownload.data.DownloadTask
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.data.TaskFilter
import com.xfangmin.magicdownload.data.TaskStatus
import com.xfangmin.magicdownload.engine.SpeedSmoother
import com.xfangmin.magicdownload.i18n.Strings
import com.xfangmin.magicdownload.i18n.UiStrings
import com.xfangmin.magicdownload.ui.theme.LocalMagicPalette
import com.xfangmin.magicdownload.ui.theme.paletteFor

@Composable
fun MainScreen(vm: MainViewModel) {
    val settings by vm.settings.collectAsState()
    val tasks by vm.tasks.collectAsState()
    val tab by vm.activeTab.collectAsState()
    val filter by vm.filter.collectAsState()
    val urlInput by vm.urlInput.collectAsState()
    val isParsing by vm.isParsing.collectAsState()
    val parsedInfo by vm.parsedInfo.collectAsState()
    val existingSubfolders by vm.existingVideoSubfolders.collectAsState()
    val engineState by vm.engineState.collectAsState()
    val isUpdating by vm.isUpdatingEngine.collectAsState()
    val toastMsg by vm.toastMessage.collectAsState()
    val parseError by vm.parseError.collectAsState()
    val isSyncingCloud by vm.isSyncingCloud.collectAsState()
    val cloudSyncStatus by vm.cloudSyncStatus.collectAsState()
    val appUpdateState by vm.appUpdateState.collectAsState()
    val showBatchDialog by vm.showBatchDialog.collectAsState()
    val batchInitialUrl by vm.batchInitialUrl.collectAsState()
    val batchInitialMode by vm.batchInitialMode.collectAsState()
    val isBatchParsing by vm.isBatchParsing.collectAsState()
    val batchTitle by vm.batchTitle.collectAsState()
    val batchEntries by vm.batchEntries.collectAsState()
    val batchError by vm.batchError.collectAsState()
    val hasAppUpdate = appUpdateState is AppUpdateUiState.Available || appUpdateState is AppUpdateUiState.ReadyToInstall

    val strings = remember(settings.language) { Strings.of(settings.language) }
    val pal = LocalMagicPalette.current
    val snackbarHostState = remember { SnackbarHostState() }
    var loginDialogSite by remember { mutableStateOf<CookieSite?>(null) }

    LaunchedEffect(toastMsg) {
        val m = toastMsg ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(m)
        vm.clearToast()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Brush.linearGradient(listOf(pal.bgStart, pal.bgEnd))),
    ) {
        Scaffold(
            containerColor = Color.Transparent,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                TopHeader(
                    settings = settings,
                    strings = strings,
                    engineState = engineState,
                    onPickLang = vm::setLanguageQuick,
                    onPickTheme = vm::setThemeQuick,
                )
            },
            bottomBar = {
                NavigationBar(containerColor = pal.glassCard) {
                    NavigationBarItem(
                        selected = tab == MainTab.TASKS,
                        onClick = { vm.setTab(MainTab.TASKS) },
                        icon = { Icon(Icons.Rounded.Download, null) },
                        label = { Text(strings.tabTasks, fontSize = 11.5.sp) },
                    )
                    NavigationBarItem(
                        selected = tab == MainTab.SETTINGS,
                        onClick = { vm.setTab(MainTab.SETTINGS) },
                        icon = { Icon(Icons.Rounded.Settings, null) },
                        label = { Text(strings.tabSettings, fontSize = 11.5.sp) },
                    )
                    NavigationBarItem(
                        selected = tab == MainTab.ABOUT,
                        onClick = { vm.setTab(MainTab.ABOUT) },
                        icon = {
                            BadgedBox(
                                badge = {
                                    if (hasAppUpdate) {
                                        Badge(containerColor = Color(0xFFEF4444))
                                    }
                                },
                            ) {
                                Icon(Icons.Rounded.Info, null)
                            }
                        },
                        label = { Text(strings.tabAbout, fontSize = 11.5.sp) },
                    )
                }
            },
        ) { innerPadding ->
            Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
                when (tab) {
                    MainTab.TASKS -> TasksTabContent(
                        urlInput = urlInput,
                        isParsing = isParsing,
                        parseError = parseError,
                        language = settings.language,
                        filter = filter,
                        tasks = tasks,
                        strings = strings,
                        onUrlChange = vm::setUrlInput,
                        onParseClick = vm::parseCurrentUrl,
                        onBatchClick = { vm.openBatchDialog(urlInput.trim(), if (SpeedSmoother.extractAllHttpUrls(urlInput).size > 1) 1 else 0) },
                        onDismissError = vm::clearParseError,
                        onOpenSettings = { vm.setTab(MainTab.SETTINGS) },
                        onOpenYoutubeLogin = { loginDialogSite = CookieSite.YOUTUBE },
                        onFilterChange = vm::setFilter,
                        onOpen = vm::openDownloadedFile,
                        onShare = vm::shareDownloadedFile,
                        onCancelOrDelete = vm::cancelOrDeleteTask,
                    )
                    MainTab.SETTINGS -> SettingsTabContent(
                        settings = settings,
                        strings = strings,
                        isUpdatingEngine = isUpdating,
                        isSyncingCloud = isSyncingCloud,
                        cloudSyncStatus = cloudSyncStatus,
                        onSave = { vm.updateAndSaveSettings(it, showToast = true) },
                        onSaveAndPullCloud = vm::saveAndSyncCloud,
                        onUpdateEngine = vm::updateYtDlpEngine,
                        onOpenLogin = { site -> loginDialogSite = site },
                        onImportCookiesText = vm::importCookiesFileText,
                    )
                    MainTab.ABOUT -> AboutTabContent(
                        strings = strings,
                        appUpdateState = appUpdateState,
                        onCheckUpdate = { vm.checkForAppUpdate(silent = false) },
                        onDownloadInstallUpdate = vm::downloadAndInstallAppUpdate,
                    )
                }
            }
        }
    }

    if (showBatchDialog) {
        BatchDownloadDialog(
            initialUrl = batchInitialUrl,
            initialMode = batchInitialMode,
            isParsing = isBatchParsing,
            batchTitle = batchTitle,
            entries = batchEntries,
            errorMessage = batchError,
            onDismiss = vm::dismissBatchDialog,
            onParseProfile = vm::parseBatchPlaylist,
            onEnqueueBatch = vm::enqueueBatchUrls,
        )
    }

    parsedInfo?.let { info ->
        QualitySheet(
            info = info,
            strings = strings,
            existingSubfolders = existingSubfolders,
            pathPreview = vm::formatPathPreview,
            onDismiss = vm::dismissParsedSheet,
            onSelectFormat = { fmt, subMode, embedSubs, embedMeta, clipStart, clipEnd, subFolder ->
                vm.enqueueDownload(info, fmt, subMode, embedSubs, embedMeta, clipStart, clipEnd, subFolder)
            },
        )
    }

    loginDialogSite?.let { site ->
        CookieLoginDialog(
            site = site,
            language = settings.language,
            onDismiss = { loginDialogSite = null },
            onCaptured = { capturedSite, headers ->
                loginDialogSite = null
                vm.saveCookiesFromWebLogin(capturedSite, headers)
            },
        )
    }
}

@Composable
private fun TopHeader(
    settings: AppSettings,
    strings: UiStrings,
    engineState: EngineInitState,
    onPickLang: (AppLanguage) -> Unit,
    onPickTheme: (AppTheme) -> Unit,
) {
    val pal = LocalMagicPalette.current
    var showLangMenu by remember { mutableStateOf(false) }
    var showThemeMenu by remember { mutableStateOf(false) }

    Surface(
        color = pal.glassCard,
        border = BorderStroke(1.dp, pal.glassBorder),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Image(
                painter = painterResource(R.drawable.app_logo),
                contentDescription = null,
                modifier = Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)),
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(strings.appName, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = pal.textPrimary)
                    Surface(shape = RoundedCornerShape(999.dp), color = pal.accent.copy(alpha = 0.16f)) {
                        Text(
                            "v${BuildConfig.VERSION_NAME}",
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = pal.accent,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
                val engTxt = when (engineState) {
                    EngineInitState.Loading -> strings.engineLoading
                    is EngineInitState.Ready -> if (engineState.ytDlpVersion.isNotBlank()) "${strings.engineReady} · ${engineState.ytDlpVersion}" else strings.engineReady
                    is EngineInitState.Error -> "${strings.engineError}: ${engineState.message}"
                }
                Text(engTxt, fontSize = 11.sp, color = pal.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            Box {
                IconButton(onClick = { showLangMenu = true }) {
                    Icon(Icons.Rounded.Language, null, tint = pal.textPrimary)
                }
                DropdownMenu(expanded = showLangMenu, onDismissRequest = { showLangMenu = false }) {
                    AppLanguage.entries.forEach { lang ->
                        DropdownMenuItem(
                            text = { Text(lang.displayName, fontWeight = if (settings.language == lang) FontWeight.Bold else FontWeight.Normal) },
                            onClick = { showLangMenu = false; onPickLang(lang) },
                        )
                    }
                }
            }

            Box {
                IconButton(onClick = { showThemeMenu = true }) {
                    Icon(Icons.Rounded.Palette, null, tint = pal.accent)
                }
                DropdownMenu(expanded = showThemeMenu, onDismissRequest = { showThemeMenu = false }) {
                    AppTheme.entries.forEach { theme ->
                        DropdownMenuItem(
                            text = { Text(strings.themeName(theme), fontWeight = if (settings.theme == theme) FontWeight.Bold else FontWeight.Normal) },
                            onClick = { showThemeMenu = false; onPickTheme(theme) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TasksTabContent(
    urlInput: String,
    isParsing: Boolean,
    parseError: String?,
    language: AppLanguage,
    filter: TaskFilter,
    tasks: List<DownloadTask>,
    strings: UiStrings,
    onUrlChange: (String) -> Unit,
    onParseClick: () -> Unit,
    onBatchClick: () -> Unit,
    onDismissError: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenYoutubeLogin: () -> Unit,
    onFilterChange: (TaskFilter) -> Unit,
    onOpen: (DownloadTask) -> Unit,
    onShare: (DownloadTask) -> Unit,
    onCancelOrDelete: (DownloadTask) -> Unit,
) {
    val pal = LocalMagicPalette.current
    val clipboard = LocalClipboardManager.current

    val filtered = remember(tasks, filter) {
        tasks.filter { t ->
            when (filter) {
                TaskFilter.ALL -> true
                TaskFilter.ACTIVE -> t.status in listOf(TaskStatus.QUEUED, TaskStatus.DOWNLOADING, TaskStatus.MERGING)
                TaskFilter.COMPLETED -> t.status == TaskStatus.COMPLETED
                TaskFilter.VIDEO -> t.mediaType == MediaType.VIDEO
                TaskFilter.AUDIO -> t.mediaType == MediaType.AUDIO
            }
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = pal.glassCard,
            border = BorderStroke(1.dp, pal.glassBorder),
        ) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = onUrlChange,
                    placeholder = { Text(strings.urlHint, fontSize = 12.5.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    trailingIcon = {
                        if (urlInput.isNotEmpty()) {
                            IconButton(onClick = { onUrlChange("") }) {
                                Icon(Icons.Rounded.Close, strings.clear, modifier = Modifier.size(18.dp))
                            }
                        }
                    },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            val txt = clipboard.getText()?.text?.trim().orEmpty()
                            if (txt.isNotEmpty()) onUrlChange(SpeedSmoother.extractFirstHttpUrl(txt) ?: txt)
                        },
                    ) {
                        Icon(Icons.Rounded.ContentPaste, null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text(strings.paste, fontSize = 13.sp)
                    }
                    OutlinedButton(onClick = onBatchClick) {
                        Text("批量", fontSize = 13.sp)
                    }
                    Button(
                        onClick = onParseClick,
                        enabled = !isParsing,
                        modifier = Modifier.weight(1f),
                    ) {
                        if (isParsing) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                            Spacer(Modifier.width(8.dp))
                            Text(strings.parsingBtn, fontSize = 13.5.sp)
                        } else {
                            Icon(Icons.Rounded.Download, null, modifier = Modifier.size(17.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(strings.parseBtn, fontSize = 13.5.sp)
                        }
                    }
                }
            }
        }

        if (!parseError.isNullOrBlank()) {
            val isYtOrCookieErr = parseError.contains("YouTube", ignoreCase = true) ||
                parseError.contains("Cookies", ignoreCase = true)
            val ytLoginLabel = when (language) {
                AppLanguage.ZH_CN -> "登录 YouTube"
                AppLanguage.JA -> "YouTubeログイン"
                AppLanguage.KO -> "YouTube 로그인"
                AppLanguage.EN -> "YouTube Sign-In"
            }
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = Color(0xFFFF453A).copy(alpha = 0.12f),
                border = BorderStroke(1.dp, Color(0xFFFF453A).copy(alpha = 0.45f)),
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = parseError,
                            fontSize = 12.sp,
                            color = if (pal.isDark) Color(0xFFFF9B94) else Color(0xFFB3261E),
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(onClick = onDismissError, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Rounded.Close, strings.clear, modifier = Modifier.size(16.dp), tint = pal.textMuted)
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (isYtOrCookieErr) {
                            OutlinedButton(
                                onClick = onOpenYoutubeLogin,
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                modifier = Modifier.height(32.dp),
                            ) {
                                Text(ytLoginLabel, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        TextButton(
                            onClick = onOpenSettings,
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(32.dp),
                        ) {
                            Text(strings.tabSettings, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TaskFilter.entries.forEach { f ->
                FilterChip(
                    selected = filter == f,
                    onClick = { onFilterChange(f) },
                    label = { Text(strings.filterName(f), fontSize = 12.sp) },
                )
            }
        }

        if (filtered.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                    Text(strings.emptyTitle, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = pal.textPrimary)
                    Spacer(Modifier.height(6.dp))
                    Text(strings.emptySub, fontSize = 12.5.sp, color = pal.textMuted)
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                items(filtered, key = { it.id }) { task ->
                    TaskCard(
                        task = task,
                        strings = strings,
                        onOpen = { onOpen(task) },
                        onShare = { onShare(task) },
                        onCancelOrDelete = { onCancelOrDelete(task) },
                    )
                }
            }
        }
    }
}

@Composable
private fun TaskCard(
    task: DownloadTask,
    strings: UiStrings,
    onOpen: () -> Unit,
    onShare: () -> Unit,
    onCancelOrDelete: () -> Unit,
) {
    val pal = LocalMagicPalette.current
    val isLive = task.status in listOf(TaskStatus.QUEUED, TaskStatus.DOWNLOADING, TaskStatus.MERGING)

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = pal.glassCard,
        border = BorderStroke(1.dp, pal.glassBorder),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (task.thumbnail.isNotBlank()) {
                    AsyncImage(
                        model = task.thumbnail,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.size(width = 72.dp, height = 46.dp).clip(RoundedCornerShape(8.dp)),
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        task.fileName.ifBlank { task.title },
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.5.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val meta = buildList {
                        if (task.quality.isNotBlank()) add(task.quality)
                        if (task.subFolder.isNotBlank()) add(task.subFolder)
                        if (task.fileSize > 0L) add(SpeedSmoother.formatSize(task.fileSize))
                    }.joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(meta, fontSize = 11.5.sp, color = pal.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }

            if (isLive) {
                LinearProgressIndicator(
                    progress = { (task.progress / 100f).coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(999.dp)),
                    color = pal.accent,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                val statusText = buildString {
                    append(strings.statusName(task.status))
                    if (isLive) append(" ${task.progress.toInt()}%")
                    if (task.status == TaskStatus.DOWNLOADING && task.speedBps > 0L) {
                        append(" · ${SpeedSmoother.formatSize(task.speedBps)}/s")
                    }
                    if (task.status == TaskStatus.DOWNLOADING && task.etaLabel.isNotBlank()) {
                        append(" · ${task.etaLabel}")
                    }
                }
                Text(
                    statusText,
                    fontSize = 12.sp,
                    color = when (task.status) {
                        TaskStatus.COMPLETED -> pal.accentSuccess
                        TaskStatus.ERROR -> Color(0xFFFF453A)
                        TaskStatus.DOWNLOADING, TaskStatus.MERGING -> pal.accent
                        else -> pal.textMuted
                    },
                    modifier = Modifier.weight(1f),
                )
                Row {
                    if (task.status == TaskStatus.COMPLETED) {
                        IconButton(onClick = onOpen, modifier = Modifier.size(34.dp)) {
                            Icon(Icons.Rounded.PlayArrow, strings.actionOpen, tint = pal.accent)
                        }
                        IconButton(onClick = onShare, modifier = Modifier.size(34.dp)) {
                            Icon(Icons.Rounded.Share, strings.actionShare, tint = pal.textMuted)
                        }
                    }
                    IconButton(onClick = onCancelOrDelete, modifier = Modifier.size(34.dp)) {
                        Icon(
                            if (isLive) Icons.Rounded.Close else Icons.Rounded.DeleteOutline,
                            if (isLive) strings.actionCancel else strings.actionDelete,
                            tint = pal.textMuted,
                        )
                    }
                }
            }
            if (task.status == TaskStatus.ERROR && task.error.isNotBlank()) {
                Text(task.error, fontSize = 11.sp, color = Color(0xFFFF453A), maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun SettingsTabContent(
    settings: AppSettings,
    strings: UiStrings,
    isUpdatingEngine: Boolean,
    isSyncingCloud: Boolean,
    cloudSyncStatus: String,
    onSave: (AppSettings) -> Unit,
    onSaveAndPullCloud: (AppSettings) -> Unit,
    onUpdateEngine: () -> Unit,
    onOpenLogin: (CookieSite) -> Unit,
    onImportCookiesText: (String) -> Unit,
) {
    val pal = LocalMagicPalette.current
    val ctx = LocalContext.current
    val cookieFilePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            val content = runCatching {
                ctx.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }.orEmpty()
            }.getOrDefault("")
            onImportCookiesText(content)
        }
    }
    var autoSubdir by remember(settings) { mutableStateOf(settings.autoSubdir) }
    var videoSubdir by remember(settings) { mutableStateOf(settings.videoSubdir) }
    var audioSubdir by remember(settings) { mutableStateOf(settings.audioSubdir) }
    var useAria2 by remember(settings) { mutableStateOf(settings.useAria2) }
    var proxyUrl by remember(settings) { mutableStateOf(settings.proxyUrl) }
    var cookiesText by remember(settings) { mutableStateOf(settings.cookiesText) }
    var cloudSyncUrl by remember(settings) { mutableStateOf(settings.cloudSyncUrl) }
    var cloudSyncToken by remember(settings) { mutableStateOf(settings.cloudSyncToken) }
    var cloudAutoSync by remember(settings) { mutableStateOf(settings.cloudAutoSync) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Appearance & 6 Palettes
        GlassSectionCard(title = strings.settingsAppearance) {
            Text(strings.themeLabel, fontSize = 12.sp, color = pal.textMuted)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AppTheme.entries.forEach { tChoice ->
                    val swatch = paletteFor(tChoice, pal.isDark).accent
                    FilterChip(
                        selected = settings.theme == tChoice,
                        onClick = { onSave(settings.copy(theme = tChoice)) },
                        leadingIcon = { Box(modifier = Modifier.size(10.dp).clip(CircleShape).background(swatch)) },
                        label = { Text(strings.themeName(tChoice), fontSize = 12.sp) },
                    )
                }
            }

            Text(strings.languageLabel, fontSize = 12.sp, color = pal.textMuted)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AppLanguage.entries.forEach { lang ->
                    FilterChip(
                        selected = settings.language == lang,
                        onClick = { onSave(settings.copy(language = lang)) },
                        label = { Text(lang.displayName, fontSize = 12.sp) },
                    )
                }
            }
        }

        // 3-Level Directories
        GlassSectionCard(title = strings.settingsDirs) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(strings.autoSubdirLabel, fontSize = 13.sp, modifier = Modifier.weight(1f))
                Switch(checked = autoSubdir, onCheckedChange = { autoSubdir = it })
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = videoSubdir,
                    onValueChange = { videoSubdir = it },
                    enabled = autoSubdir,
                    label = { Text(strings.videoSubdirLabel, fontSize = 11.5.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = audioSubdir,
                    onValueChange = { audioSubdir = it },
                    enabled = autoSubdir,
                    label = { Text(strings.audioSubdirLabel, fontSize = 11.5.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
            Text(strings.baseDirHint, fontSize = 11.5.sp, color = pal.textMuted)
        }

        // Engine, Proxy, Cookies
        GlassSectionCard(title = strings.settingsNetwork) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(strings.useAria2Label, fontSize = 13.sp, modifier = Modifier.weight(1f))
                Switch(checked = useAria2, onCheckedChange = { useAria2 = it })
            }
            OutlinedTextField(
                value = proxyUrl,
                onValueChange = { proxyUrl = it },
                label = { Text(strings.proxyLabel, fontSize = 12.sp) },
                placeholder = { Text(strings.proxyHint, fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            val importBtnLabel = when (settings.language) {
                AppLanguage.ZH_CN -> "导入文件"
                AppLanguage.JA -> "ファイル取込"
                AppLanguage.KO -> "파일 가져오기"
                AppLanguage.EN -> "Import .txt"
            }
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = { onOpenLogin(CookieSite.YOUTUBE) },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(CookieSite.YOUTUBE.titleFor(settings.language), fontSize = 12.sp)
                }
                OutlinedButton(
                    onClick = { onOpenLogin(CookieSite.BILIBILI) },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(CookieSite.BILIBILI.titleFor(settings.language), fontSize = 12.sp)
                }
                OutlinedButton(
                    onClick = { cookieFilePicker.launch(arrayOf("text/*", "*/*")) },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(importBtnLabel, fontSize = 12.sp)
                }
            }
            OutlinedTextField(
                value = cookiesText,
                onValueChange = { cookiesText = it },
                label = { Text(strings.cookiesLabel, fontSize = 12.sp) },
                placeholder = { Text(strings.cookiesHint, fontSize = 12.sp) },
                minLines = 3,
                maxLines = 5,
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = {
                    onSave(
                        settings.copy(
                            autoSubdir = autoSubdir,
                            videoSubdir = videoSubdir,
                            audioSubdir = audioSubdir,
                            useAria2 = useAria2,
                            proxyUrl = proxyUrl,
                            cookiesText = cookiesText,
                            cloudSyncUrl = cloudSyncUrl,
                            cloudSyncToken = cloudSyncToken,
                            cloudAutoSync = cloudAutoSync,
                        )
                    )
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(strings.saveSettingsBtn)
            }
            OutlinedButton(
                onClick = onUpdateEngine,
                enabled = !isUpdatingEngine,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(if (isUpdatingEngine) strings.updatingEngine else strings.updateEngineBtn)
            }
        }

        val cloudCardTitle = when (settings.language) {
            AppLanguage.ZH_CN -> "云端 Cookie 自动同步（阿里云）"
            AppLanguage.JA -> "クラウド Cookie 自動同期"
            AppLanguage.KO -> "클라우드 Cookie 자동 동기화"
            AppLanguage.EN -> "Cloud Cookie Auto-Sync"
        }
        val cloudAutoLabel = when (settings.language) {
            AppLanguage.ZH_CN -> "启动 App 自动同步云端 Cookies"
            AppLanguage.JA -> "起動時にクラウド Cookies を自動同期"
            AppLanguage.KO -> "앱 시작 시 클라우드 Cookies 자동 동기화"
            AppLanguage.EN -> "Auto-pull cloud cookies on startup"
        }
        val cloudUrlLabel = when (settings.language) {
            AppLanguage.ZH_CN -> "阿里云同步地址"
            AppLanguage.JA -> "同期サーバー URL"
            AppLanguage.KO -> "동기화 서버 URL"
            AppLanguage.EN -> "Cloud Sync URL"
        }
        val cloudTokenLabel = when (settings.language) {
            AppLanguage.ZH_CN -> "同步密钥 (Token)"
            AppLanguage.JA -> "同期トークン"
            AppLanguage.KO -> "동기화 토큰"
            AppLanguage.EN -> "Sync Token"
        }
        val cloudPullBtnLabel = when (settings.language) {
            AppLanguage.ZH_CN -> if (isSyncingCloud) "正在同步..." else "保存并立即拉取"
            AppLanguage.JA -> if (isSyncingCloud) "同期中..." else "保存して今すぐ同期"
            AppLanguage.KO -> if (isSyncingCloud) "동기화 중..." else "저장 후 즉시 동기화"
            AppLanguage.EN -> if (isSyncingCloud) "Syncing..." else "Save & Pull Now"
        }
        GlassSectionCard(title = cloudCardTitle) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(cloudAutoLabel, fontSize = 13.sp, modifier = Modifier.weight(1f))
                Switch(checked = cloudAutoSync, onCheckedChange = { cloudAutoSync = it })
            }
            OutlinedTextField(
                value = cloudSyncUrl,
                onValueChange = { cloudSyncUrl = it },
                label = { Text(cloudUrlLabel, fontSize = 12.sp) },
                placeholder = { Text("https://sync.example.com 或 http://IP:8787", fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = cloudSyncToken,
                onValueChange = { cloudSyncToken = it },
                label = { Text(cloudTokenLabel, fontSize = 12.sp) },
                placeholder = { Text("X-Sync-Token", fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            if (cloudSyncStatus.isNotBlank()) {
                Text(cloudSyncStatus, fontSize = 11.5.sp, color = pal.accent)
            }
            Button(
                onClick = {
                    onSaveAndPullCloud(
                        settings.copy(
                            autoSubdir = autoSubdir,
                            videoSubdir = videoSubdir,
                            audioSubdir = audioSubdir,
                            useAria2 = useAria2,
                            proxyUrl = proxyUrl,
                            cookiesText = cookiesText,
                            cloudSyncUrl = cloudSyncUrl,
                            cloudSyncToken = cloudSyncToken,
                            cloudAutoSync = cloudAutoSync,
                        )
                    )
                },
                enabled = !isSyncingCloud,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(cloudPullBtnLabel)
            }
        }
    }
}

@Composable
private fun AboutTabContent(
    strings: UiStrings,
    appUpdateState: AppUpdateUiState,
    onCheckUpdate: () -> Unit,
    onDownloadInstallUpdate: () -> Unit,
) {
    val pal = LocalMagicPalette.current
    val ctx = LocalContext.current
    val openUrl: (String) -> Unit = { url ->
        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Surface(shape = RoundedCornerShape(16.dp), color = pal.glassCard, border = BorderStroke(1.dp, pal.glassBorder)) {
            Row(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Image(painter = painterResource(R.drawable.app_logo), contentDescription = null, modifier = Modifier.size(54.dp).clip(RoundedCornerShape(12.dp)))
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Magic Download", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        Surface(shape = RoundedCornerShape(999.dp), color = pal.accent.copy(alpha = 0.16f)) {
                            Text("v${BuildConfig.VERSION_NAME}", color = pal.accent, fontSize = 11.5.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                        }
                    }
                    Text(strings.appTagline, fontSize = 12.5.sp, color = pal.textMuted)
                }
            }
        }

        Text(strings.aboutIntro, fontSize = 12.5.sp, color = pal.textMuted, lineHeight = 18.sp)

        GlassSectionCard(title = strings.aboutAuthorCard) {
            Text("叮咚哥 · ${strings.aboutAuthorRole}", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            Text(strings.aboutAuthorBio, fontSize = 12.5.sp, color = pal.textMuted)
            Row(
                modifier = Modifier.fillMaxWidth().clickable { openUrl("https://github.com/xfkw") }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("${strings.aboutAuthorHome}: https://github.com/xfkw", fontSize = 12.5.sp, color = pal.accent)
                Icon(Icons.Rounded.OpenInNew, null, tint = pal.accent, modifier = Modifier.size(16.dp))
            }
        }

        GlassSectionCard(title = strings.aboutProjectCard) {
            Text("https://github.com/xfkw/Magic-Download", fontSize = 12.5.sp, color = pal.accent, modifier = Modifier.clickable { openUrl("https://github.com/xfkw/Magic-Download") })
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { openUrl("https://github.com/xfkw/Magic-Download") }, modifier = Modifier.weight(1f)) {
                    Text(strings.aboutVisitRepo, fontSize = 12.5.sp)
                }
                OutlinedButton(onClick = { openUrl("https://github.com/xfkw/Magic-Download/issues") }, modifier = Modifier.weight(1f)) {
                    Text(strings.aboutReportIssue, fontSize = 12.5.sp)
                }
            }
        }

        GlassSectionCard(title = strings.aboutVersionCard) {
            Text("${strings.aboutPlatformLabel}: Android · v${BuildConfig.VERSION_NAME}", fontSize = 13.sp)
            Text("${strings.aboutLangLabel}: 简体中文 / English / 日本語 / 한국어", fontSize = 12.5.sp, color = pal.textMuted)
            Text("${strings.aboutChannelLabel}: GitHub Releases", fontSize = 12.5.sp, color = pal.textMuted)
            when (appUpdateState) {
                is AppUpdateUiState.Checking -> {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        Text(strings.aboutCheckingUpdate, fontSize = 12.5.sp, color = pal.accent)
                    }
                }
                is AppUpdateUiState.UpToDate -> {
                    Text("${strings.aboutUpToDate} (${appUpdateState.currentVersion})", fontSize = 12.5.sp, color = Color(0xFF22C55E), fontWeight = FontWeight.Medium)
                }
                is AppUpdateUiState.Available -> {
                    Text(
                        "${strings.aboutUpdateFound}: ${appUpdateState.info.latestVersion} (${appUpdateState.info.currentVersion} → ${appUpdateState.info.latestVersion})",
                        fontSize = 12.5.sp,
                        color = pal.accent,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Button(onClick = onDownloadInstallUpdate, modifier = Modifier.fillMaxWidth()) {
                        Text("${strings.aboutDownloadInstall} (${appUpdateState.info.latestVersion})")
                    }
                }
                is AppUpdateUiState.Downloading -> {
                    val dlMb = String.format("%.1f", appUpdateState.downloadedBytes / (1024f * 1024f))
                    val totMb = if (appUpdateState.totalBytes > 0L) " / ${String.format("%.1f", appUpdateState.totalBytes / (1024f * 1024f))} MB" else " MB"
                    Text("${strings.aboutDownloadingUpdate} ${appUpdateState.percent}% · $dlMb$totMb", fontSize = 12.5.sp, color = pal.accent)
                    LinearProgressIndicator(
                        progress = { (appUpdateState.percent / 100f).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(999.dp)),
                    )
                }
                is AppUpdateUiState.ReadyToInstall -> {
                    Text("${strings.aboutTapToInstall} (${appUpdateState.info.latestVersion})", fontSize = 12.5.sp, color = Color(0xFF22C55E), fontWeight = FontWeight.SemiBold)
                    Button(onClick = onDownloadInstallUpdate, modifier = Modifier.fillMaxWidth()) {
                        Text(strings.aboutTapToInstall)
                    }
                }
                is AppUpdateUiState.Error -> {
                    Text(appUpdateState.message, fontSize = 12.sp, color = Color(0xFFEF4444))
                }
                AppUpdateUiState.Idle -> Unit
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = onCheckUpdate,
                    enabled = appUpdateState !is AppUpdateUiState.Checking && appUpdateState !is AppUpdateUiState.Downloading,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(strings.aboutCheckUpdate, fontSize = 12.5.sp)
                }
                OutlinedButton(onClick = { openUrl("https://github.com/xfkw/Magic-Download/releases") }, modifier = Modifier.weight(1f)) {
                    Text(strings.aboutReleasesLink, fontSize = 12.5.sp)
                }
            }
        }

        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("© 2026 Magic Download. All Rights Reserved.", fontSize = 11.5.sp, color = pal.textMuted)
            Text("Developed by 叮咚哥", fontSize = 11.5.sp, color = pal.textMuted, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun GlassSectionCard(
    title: String,
    content: @Composable () -> Unit,
) {
    val pal = LocalMagicPalette.current
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = pal.glassCard,
        border = BorderStroke(1.dp, pal.glassBorder),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, fontWeight = FontWeight.Bold, fontSize = 13.5.sp, color = pal.accent)
            content()
        }
    }
}
