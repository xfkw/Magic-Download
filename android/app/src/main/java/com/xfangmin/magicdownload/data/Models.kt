package com.xfangmin.magicdownload.data

import com.xfangmin.magicdownload.BuildConfig

enum class AppTheme(val id: String) {
    GLACIER("light"),
    ALABASTER("alabaster"),
    SAPPHIRE("sapphire"),
    AURORA("aurora"),
    OBSIDIAN("dark"),
    SYSTEM("system");

    companion object {
        fun fromId(id: String?): AppTheme = entries.firstOrNull { it.id == id } ?: OBSIDIAN
    }
}

enum class AppLanguage(val code: String, val displayName: String) {
    ZH_CN("zh-CN", "简体中文"),
    EN("en", "English"),
    JA("ja", "日本語"),
    KO("ko", "한국어");

    companion object {
        fun fromCode(code: String?): AppLanguage = entries.firstOrNull { it.code == code } ?: ZH_CN
    }
}

enum class SubtitleMode(val id: String) {
    NONE("none"),
    ZH("zh"),
    EN("en"),
    BILINGUAL("bilingual"),
    ALL("all")
}

enum class TaskFilter {
    ALL, ACTIVE, COMPLETED, VIDEO, AUDIO
}

enum class TaskStatus {
    QUEUED, DOWNLOADING, MERGING, COMPLETED, ERROR, CANCELLED
}

enum class MediaType {
    VIDEO, AUDIO
}

data class AppSettings(
    val theme: AppTheme = AppTheme.OBSIDIAN,
    val language: AppLanguage = AppLanguage.ZH_CN,
    val autoSubdir: Boolean = true,
    val videoSubdir: String = "视频",
    val audioSubdir: String = "音频",
    val fileSubdir: String = "文件",
    val useAria2: Boolean = true,
    val proxyUrl: String = "",
    val cookiesText: String = "",
    val cloudSyncUrl: String = BuildConfig.DEFAULT_CLOUD_SYNC_URL,
    val cloudSyncToken: String = BuildConfig.DEFAULT_CLOUD_SYNC_TOKEN,
    val cloudAutoSync: Boolean = true,
    val cloudLastVersion: String = "",
    val cloudLastSyncAt: Long = 0L,
)

data class FormatOption(
    val formatId: String,
    val quality: String,
    val height: Int = 0,
    val ext: String = "mp4",
    val filesizeBytes: Long = 0L,
    val filesizeLabel: String = "",
    val needsMerge: Boolean = false,
    val mediaType: MediaType = MediaType.VIDEO,
)

data class ParsedMediaInfo(
    val id: String,
    val url: String,
    val title: String,
    val uploader: String,
    val thumbnail: String,
    val durationSec: Long,
    val durationLabel: String,
    val videoFormats: List<FormatOption>,
    val audioFormats: List<FormatOption>,
)

data class BatchEntry(
    val id: String,
    val title: String,
    val url: String,
    val author: String = "",
    val durationSec: Long = 0L,
    val thumbnail: String = "",
)

data class DownloadTask(
    val id: String,
    val url: String,
    val title: String,
    val uploader: String = "",
    val thumbnail: String = "",
    val quality: String = "",
    val formatId: String = "bestvideo+bestaudio/best",
    val mediaType: MediaType = MediaType.VIDEO,
    val needsMerge: Boolean = true,
    val subtitleMode: SubtitleMode = SubtitleMode.NONE,
    val embedSubs: Boolean = true,
    val embedMeta: Boolean = false,
    val clipStart: String = "",
    val clipEnd: String = "",
    val subFolder: String = "",
    val status: TaskStatus = TaskStatus.QUEUED,
    val progress: Float = 0f,
    val speedBps: Long = 0L,
    val etaLabel: String = "",
    val outputDir: String = "",
    val filePath: String = "",
    val fileName: String = "",
    val fileSize: Long = 0L,
    val error: String = "",
    val createdAt: Long = System.currentTimeMillis(),
)
