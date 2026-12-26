package com.xfangmin.magicdownload.engine

import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.roundToLong

class SpeedSmoother(
    private val alpha: Double = 0.30,
    private val zeroHoldMs: Long = 2500L,
    private val etaAlpha: Double = 0.35,
) {
    private var smoothedBps = 0.0
    private var lastPositiveAt = 0L
    private var smoothedEtaSec = 0.0

    fun record(rawBps: Long, nowMs: Long = System.currentTimeMillis()): Long {
        val bps = max(0L, rawBps).toDouble()
        if (bps > 0.0) {
            smoothedBps = if (smoothedBps <= 0.0) bps else (alpha * bps + (1.0 - alpha) * smoothedBps)
            lastPositiveAt = nowMs
        } else if (smoothedBps > 0.0) {
            if (lastPositiveAt > 0L && (nowMs - lastPositiveAt) < zeroHoldMs) {
                smoothedBps *= 0.85
                if (smoothedBps < 1024.0) smoothedBps = 0.0
            } else {
                smoothedBps = 0.0
            }
        }
        return smoothedBps.roundToLong()
    }

    fun smoothEta(rawEtaSeconds: Long): String {
        if (rawEtaSeconds <= 0L || rawEtaSeconds > 86400L * 7L) {
            if (smoothedBps <= 0.0) smoothedEtaSec = 0.0
            return ""
        }
        smoothedEtaSec = if (smoothedEtaSec <= 0.0) {
            rawEtaSeconds.toDouble()
        } else {
            etaAlpha * rawEtaSeconds + (1.0 - etaAlpha) * smoothedEtaSec
        }
        return formatEtaSeconds(max(1, smoothedEtaSec.roundToInt()))
    }

    fun reset() {
        smoothedBps = 0.0
        lastPositiveAt = 0L
        smoothedEtaSec = 0.0
    }

    companion object {
        private val HTTP_URL_REGEX = Regex("""https?://[^\s<>"'\]）】]+""", RegexOption.IGNORE_CASE)
        private val PROGRESS_SPEED_REGEX = Regex("""at\s+([\d.]+)\s*([KMG])?i?B/s""", RegexOption.IGNORE_CASE)
        private val CLIP_TIME_REGEX = Regex("""^\d{1,3}(:\d{1,2}){0,2}$""")

        fun extractFirstHttpUrl(rawText: String?): String? {
            if (rawText.isNullOrBlank()) return null
            val match = HTTP_URL_REGEX.find(rawText.trim()) ?: return null
            return match.value.trimEnd('.', ',', ';', ')', ']', '】')
        }

        fun parseLineSpeedBps(line: String?): Long {
            if (line.isNullOrBlank()) return 0L
            val m = PROGRESS_SPEED_REGEX.find(line) ?: return 0L
            val value = m.groupValues[1].toDoubleOrNull() ?: return 0L
            val mult = when (m.groupValues[2].uppercase()) {
                "G" -> 1024.0 * 1024.0 * 1024.0
                "M" -> 1024.0 * 1024.0
                "K" -> 1024.0
                else -> 1.0
            }
            return (value * mult).roundToLong()
        }

        fun parseClipSeconds(raw: String?): Int? {
            val s = raw?.trim().orEmpty()
            if (s.isEmpty() || !CLIP_TIME_REGEX.matches(s)) return null
            val parts = s.split(':').mapNotNull { it.toIntOrNull() }
            if (parts.isEmpty()) return null
            return when (parts.size) {
                1 -> parts[0]
                2 -> if (parts[1] >= 60) null else parts[0] * 60 + parts[1]
                3 -> if (parts[1] >= 60 || parts[2] >= 60) null else parts[0] * 3600 + parts[1] * 60 + parts[2]
                else -> null
            }
        }

        fun formatEtaSeconds(seconds: Int): String {
            if (seconds <= 0) return ""
            val h = seconds / 3600
            val m = (seconds % 3600) / 60
            val s = seconds % 60
            return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
        }

        fun formatSize(bytes: Long): String {
            if (bytes <= 0L) return ""
            val units = arrayOf("B", "KB", "MB", "GB")
            var v = bytes.toDouble()
            var idx = 0
            while (v >= 1024.0 && idx < units.lastIndex) {
                v /= 1024.0
                idx++
            }
            return "%.1f %s".format(v, units[idx])
        }

        fun extractErrorSummary(rawStderr: String?): String {
            val raw = rawStderr?.trim().orEmpty()
            if (raw.isEmpty()) return ""
            val lines = raw.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
            val errorLines = lines.filter { it.startsWith("ERROR:", ignoreCase = true) }
            if (errorLines.isNotEmpty()) {
                return errorLines.take(2)
                    .joinToString(" | ") { it.removePrefix("ERROR:").removePrefix("error:").trim() }
            }
            val nonWarnLines = lines.filterNot {
                it.startsWith("WARNING:", ignoreCase = true) ||
                    it.startsWith("Deprecated Feature:", ignoreCase = true)
            }
            if (nonWarnLines.isNotEmpty()) {
                return nonWarnLines.take(2).joinToString(" | ")
            }
            return raw
        }

        fun extractAllHttpUrls(raw: String?): List<String> {
            val s = raw.orEmpty()
            if (s.isBlank()) return emptyList()
            val matches = Regex("""https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+""", RegexOption.IGNORE_CASE).findAll(s)
            val seen = linkedSetOf<String>()
            for (m in matches) {
                val clean = m.value.trimEnd(')', ']', '.', ',', ';', '!', '?', '，', '。', '！', '？', '、', '》', '」', '』', '】', '"', '\'')
                if (clean.startsWith("http://", true) || clean.startsWith("https://", true)) {
                    seen.add(clean)
                }
            }
            return seen.toList()
        }
    }
}
