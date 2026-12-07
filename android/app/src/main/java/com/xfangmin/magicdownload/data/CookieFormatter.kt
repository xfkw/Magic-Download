package com.xfangmin.magicdownload.data

data class CookieMergeResult(
    val netscapeText: String,
    val addedCount: Int,
    val totalCount: Int,
    val hasYoutubeLogin: Boolean,
    val hasBiliLogin: Boolean,
)

object CookieFormatter {
    private val YT_AUTH_NAMES = setOf(
        "__Secure-1PSID",
        "__Secure-3PSID",
        "LOGIN_INFO",
        "SAPISID",
    )

    fun parseCookieHeader(rawHeader: String?): List<Pair<String, String>> {
        if (rawHeader.isNullOrBlank()) return emptyList()
        return rawHeader.split(';')
            .mapNotNull { part ->
                val idx = part.indexOf('=')
                if (idx <= 0) return@mapNotNull null
                val name = part.substring(0, idx).trim()
                val value = part.substring(idx + 1).trim()
                if (name.isEmpty()) null else name to value
            }
    }

    fun mergeCookieHeadersIntoNetscape(
        existingNetscape: String,
        domainHeaders: List<Pair<String, String>>,
        nowSec: Long = System.currentTimeMillis() / 1000L,
    ): CookieMergeResult {
        val map = LinkedHashMap<Pair<String, String>, String>()
        for (rawLine in existingNetscape.lineSequence()) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            val cols = line.split('\t')
            if (cols.size >= 7 && cols[0].isNotBlank() && cols[5].isNotBlank()) {
                map[cols[0].trim().lowercase() to cols[5].trim()] = cols.take(7).joinToString("\t")
            }
        }

        val expiry = (nowSec + 365L * 86400L).toString()
        var addedCount = 0
        for ((rawDomain, header) in domainHeaders) {
            val domain = rawDomain.trim().lowercase()
            if (domain.isEmpty()) continue
            for ((name, value) in parseCookieHeader(header)) {
                val key = domain to name
                if (!map.containsKey(key)) addedCount++
                map[key] = listOf(domain, "TRUE", "/", "TRUE", expiry, name, value).joinToString("\t")
            }
        }

        var hasYoutubeLogin = false
        var hasBiliLogin = false
        for ((key, _) in map) {
            val (dom, name) = key
            if ((dom.contains("youtube.com") || dom.contains("google.com")) && name in YT_AUTH_NAMES) {
                hasYoutubeLogin = true
            }
            if (dom.contains("bilibili.com") && name == "SESSDATA") {
                hasBiliLogin = true
            }
        }

        val body = if (map.isEmpty()) {
            ""
        } else {
            "# Netscape HTTP Cookie File\n" + map.values.joinToString("\n") + "\n"
        }

        return CookieMergeResult(
            netscapeText = body,
            addedCount = addedCount,
            totalCount = map.size,
            hasYoutubeLogin = hasYoutubeLogin,
            hasBiliLogin = hasBiliLogin,
        )
    }
}
