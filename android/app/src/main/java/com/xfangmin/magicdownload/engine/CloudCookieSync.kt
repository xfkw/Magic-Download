package com.xfangmin.magicdownload.engine

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

data class CloudEnvelope(
    val iv: String,
    val data: String,
)

sealed class CloudPullResult {
    data object UpToDate : CloudPullResult()
    data object Empty : CloudPullResult()
    data class Updated(val cookiesText: String, val version: String, val updatedAt: Long) : CloudPullResult()
    data class Error(val message: String) : CloudPullResult()
}

object CloudCookieSync {
    private const val KEY_PREFIX = "magic-download-cookie-sync:"
    private const val BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    internal fun encodeBase64(input: ByteArray): String {
        val sb = StringBuilder(((input.size + 2) / 3) * 4)
        var i = 0
        while (i < input.size) {
            val b0 = input[i].toInt() and 0xFF
            val hasB1 = i + 1 < input.size
            val hasB2 = i + 2 < input.size
            val b1 = if (hasB1) input[i + 1].toInt() and 0xFF else 0
            val b2 = if (hasB2) input[i + 2].toInt() and 0xFF else 0

            sb.append(BASE64_CHARS[(b0 ushr 2) and 0x3F])
            sb.append(BASE64_CHARS[((b0 shl 4) or (b1 ushr 4)) and 0x3F])
            sb.append(if (hasB1) BASE64_CHARS[((b1 shl 2) or (b2 ushr 6)) and 0x3F] else '=')
            sb.append(if (hasB2) BASE64_CHARS[b2 and 0x3F] else '=')
            i += 3
        }
        return sb.toString()
    }

    internal fun decodeBase64(raw: String): ByteArray {
        val cleaned = raw.trim().filterNot { it.isWhitespace() }
        require(cleaned.length % 4 == 0) { "Invalid Base64 length" }
        val out = ByteArrayOutputStream((cleaned.length / 4) * 3)
        var i = 0
        while (i < cleaned.length) {
            val c0 = decodeChar(cleaned[i])
            val c1 = decodeChar(cleaned[i + 1])
            val ch2 = cleaned[i + 2]
            val ch3 = cleaned[i + 3]
            val c2 = if (ch2 == '=') 0 else decodeChar(ch2)
            val c3 = if (ch3 == '=') 0 else decodeChar(ch3)

            out.write((c0 shl 2) or (c1 ushr 4))
            if (ch2 != '=') out.write(((c1 shl 4) or (c2 ushr 2)) and 0xFF)
            if (ch3 != '=') out.write(((c2 shl 6) or c3) and 0xFF)
            i += 4
        }
        return out.toByteArray()
    }

    private fun decodeChar(ch: Char): Int {
        val idx = BASE64_CHARS.indexOf(ch)
        require(idx >= 0) { "Invalid Base64 char: $ch" }
        return idx
    }

    internal fun deriveKey(token: String): ByteArray =
        MessageDigest.getInstance("SHA-256")
            .digest((KEY_PREFIX + token).toByteArray(Charsets.UTF_8))

    fun encryptPayload(
        plainText: String,
        token: String,
        customIv: ByteArray? = null,
    ): CloudEnvelope {
        val iv = customIv ?: ByteArray(12).also { SecureRandom().nextBytes(it) }
        require(iv.size == 12) { "IV must be 12 bytes" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val keySpec = SecretKeySpec(deriveKey(token), "AES")
        cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(128, iv))
        val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        return CloudEnvelope(
            iv = encodeBase64(iv),
            data = encodeBase64(encrypted),
        )
    }

    fun decryptPayload(
        ivBase64: String,
        dataBase64: String,
        token: String,
    ): String {
        val iv = decodeBase64(ivBase64)
        val encrypted = decodeBase64(dataBase64)
        require(iv.size == 12 && encrypted.size >= 17) { "Malformed encrypted cookie payload" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val keySpec = SecretKeySpec(deriveKey(token), "AES")
        cipher.init(Cipher.DECRYPT_MODE, keySpec, GCMParameterSpec(128, iv))
        val plain = cipher.doFinal(encrypted)
        return String(plain, Charsets.UTF_8)
    }

    fun normalizeBaseUrl(raw: String): String {
        val s = raw.trim().trimEnd('/')
        if (s.endsWith("/api/cookies")) return s.removeSuffix("/api/cookies")
        return s
    }

    suspend fun pullFromCloud(
        baseUrl: String,
        token: String,
        lastVersion: String,
    ): CloudPullResult = withContext(Dispatchers.IO) {
        val cleanUrl = normalizeBaseUrl(baseUrl)
        val cleanToken = token.trim()
        if (cleanUrl.isEmpty() || cleanToken.isEmpty()) {
            return@withContext CloudPullResult.Error("Cloud sync URL or token is empty")
        }
        var conn: HttpURLConnection? = null
        try {
            val endpoint = URL("$cleanUrl/api/cookies")
            conn = (endpoint.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 10000
                setRequestProperty("X-Sync-Token", cleanToken)
                setRequestProperty("Accept", "application/json")
                if (lastVersion.isNotBlank()) {
                    setRequestProperty("If-None-Match", "\"$lastVersion\"")
                }
            }
            val code = conn.responseCode
            when (code) {
                304 -> CloudPullResult.UpToDate
                404 -> CloudPullResult.Empty
                200 -> {
                    val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val obj = JSONObject(body)
                    val version = obj.optString("version", "")
                    val updatedAt = obj.optLong("updatedAt", System.currentTimeMillis())
                    val iv = obj.optString("iv", "")
                    val data = obj.optString("data", "")
                    if (iv.isBlank() || data.isBlank()) {
                        return@withContext CloudPullResult.Error("Invalid cloud response payload")
                    }
                    val cookiesText = decryptPayload(iv, data, cleanToken)
                    CloudPullResult.Updated(
                        cookiesText = cookiesText,
                        version = version,
                        updatedAt = updatedAt,
                    )
                }
                401 -> CloudPullResult.Error("Unauthorized: check Sync Token")
                else -> {
                    val errText = runCatching {
                        conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                    }.getOrDefault("")
                    CloudPullResult.Error("HTTP $code ${errText.take(120)}".trim())
                }
            }
        } catch (t: Throwable) {
            CloudPullResult.Error(t.message ?: t.javaClass.simpleName)
        } finally {
            conn?.disconnect()
        }
    }
}
