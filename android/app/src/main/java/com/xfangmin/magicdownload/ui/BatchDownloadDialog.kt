package com.xfangmin.magicdownload.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xfangmin.magicdownload.data.BatchEntry
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.engine.SpeedSmoother
import com.xfangmin.magicdownload.ui.theme.LocalMagicPalette

@Composable
fun BatchDownloadDialog(
    initialUrl: String,
    initialMode: Int,
    isParsing: Boolean,
    batchTitle: String,
    entries: List<BatchEntry>,
    errorMessage: String?,
    onDismiss: () -> Unit,
    onParseProfile: (url: String, limit: Int) -> Unit,
    onEnqueueBatch: (items: List<Pair<String, String>>, qualityLabel: String, mediaType: MediaType, subFolder: String) -> Unit,
) {
    val pal = LocalMagicPalette.current
    val clipboard = LocalClipboardManager.current

    var mode by remember { mutableIntStateOf(initialMode) } // 0 = 主页/列表, 1 = 多链接队列
    var profileUrl by remember { mutableStateOf(if (initialMode == 0) initialUrl else "") }
    var multiText by remember { mutableStateOf(if (initialMode == 1) initialUrl else "") }
    var selectedQuality by remember { mutableStateOf("1080p") }
    var subFolder by remember { mutableStateOf("") }

    val pickedIds = remember { mutableStateListOf<String>() }
    LaunchedEffect(entries) {
        pickedIds.clear()
        pickedIds.addAll(entries.map { it.id })
    }
    LaunchedEffect(batchTitle) {
        if (batchTitle.isNotBlank() && subFolder.isBlank()) {
            subFolder = batchTitle.take(40)
        }
    }

    val extractedUrls = remember(multiText) { SpeedSmoother.extractAllHttpUrls(multiText) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.94f).heightIn(max = 680.dp),
            shape = RoundedCornerShape(18.dp),
            color = pal.glassCard,
            border = BorderStroke(1.dp, pal.glassBorder),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text("批量下载", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    IconButton(onClick = onDismiss, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Rounded.Close, contentDescription = "关闭", modifier = Modifier.size(18.dp))
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = mode == 0, onClick = { mode = 0 }, label = { Text("主页 / 列表", fontSize = 12.5.sp) })
                    FilterChip(selected = mode == 1, onClick = { mode = 1 }, label = { Text("多行链接队列", fontSize = 12.5.sp) })
                }

                if (mode == 0) {
                    OutlinedTextField(
                        value = profileUrl,
                        onValueChange = { profileUrl = it },
                        placeholder = { Text("抖音主页 / B站空间 / YouTube 列表链接", fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        trailingIcon = {
                            if (profileUrl.isNotEmpty()) {
                                IconButton(onClick = { profileUrl = "" }) {
                                    Icon(Icons.Rounded.Close, "清空", modifier = Modifier.size(18.dp))
                                }
                            }
                        },
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        OutlinedButton(onClick = {
                            val txt = clipboard.getText()?.text?.trim().orEmpty()
                            if (txt.isNotEmpty()) profileUrl = SpeedSmoother.extractFirstHttpUrl(txt) ?: txt
                        }) {
                            Icon(Icons.Rounded.ContentPaste, null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("粘贴", fontSize = 12.5.sp)
                        }
                        Button(
                            onClick = { onParseProfile(profileUrl.trim(), 50) },
                            enabled = !isParsing && profileUrl.isNotBlank(),
                            modifier = Modifier.weight(1f),
                        ) {
                            if (isParsing) {
                                CircularProgressIndicator(modifier = Modifier.size(15.dp), strokeWidth = 2.dp, color = Color.White)
                                Spacer(Modifier.width(6.dp))
                                Text("解析中…", fontSize = 12.5.sp)
                            } else {
                                Text("解析列表", fontSize = 12.5.sp)
                            }
                        }
                    }

                    if (!errorMessage.isNullOrBlank()) {
                        Text(errorMessage, color = Color(0xFFEF4444), fontSize = 12.sp)
                    }

                    if (entries.isNotEmpty()) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            TextButton(onClick = {
                                pickedIds.clear()
                                pickedIds.addAll(entries.map { it.id })
                            }) { Text("全选", fontSize = 12.sp) }
                            TextButton(onClick = { pickedIds.clear() }) { Text("全不选", fontSize = 12.sp) }
                            Spacer(Modifier.weight(1f))
                            Text("已选 ${pickedIds.size} / ${entries.size}", fontSize = 12.sp, color = pal.textMuted)
                        }
                        LazyColumn(
                            modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            items(entries, key = { it.id }) { item ->
                                val checked = pickedIds.contains(item.id)
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = pal.surfaceSoft,
                                    onClick = {
                                        if (checked) pickedIds.remove(item.id) else pickedIds.add(item.id)
                                    },
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Checkbox(
                                            checked = checked,
                                            onCheckedChange = { v ->
                                                if (v && !pickedIds.contains(item.id)) pickedIds.add(item.id)
                                                else if (!v) pickedIds.remove(item.id)
                                            },
                                        )
                                        Text(
                                            text = item.title,
                                            fontSize = 12.5.sp,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedButton(onClick = {
                            val txt = clipboard.getText()?.text?.trim().orEmpty()
                            if (txt.isNotEmpty()) multiText = if (multiText.isBlank()) txt else "$multiText\n$txt"
                        }) {
                            Icon(Icons.Rounded.ContentPaste, null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("粘贴", fontSize = 12.5.sp)
                        }
                        OutlinedButton(onClick = { multiText = "" }) {
                            Text("清空", fontSize = 12.5.sp)
                        }
                        Spacer(Modifier.weight(1f))
                        Text("已识别 ${extractedUrls.size} 条", fontSize = 12.sp, color = pal.textMuted)
                    }
                    OutlinedTextField(
                        value = multiText,
                        onValueChange = { multiText = it },
                        placeholder = { Text("每行粘贴一个链接，支持混合分享文案，自动提取去重", fontSize = 12.sp) },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp, max = 220.dp),
                    )
                }

                // Quality chips + optional subfolder
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    listOf("1080p", "720p", "音频").forEach { q ->
                        FilterChip(
                            selected = selectedQuality == q,
                            onClick = { selectedQuality = q },
                            label = { Text(q, fontSize = 12.sp) },
                        )
                    }
                }
                OutlinedTextField(
                    value = subFolder,
                    onValueChange = { subFolder = it },
                    label = { Text("子目录（可选）", fontSize = 11.5.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                val countToStart = if (mode == 0) pickedIds.size else extractedUrls.size
                Button(
                    onClick = {
                        val mType = if (selectedQuality == "音频") MediaType.AUDIO else MediaType.VIDEO
                        val qLbl = if (selectedQuality == "音频") "最佳音质" else selectedQuality
                        val items = if (mode == 0) {
                            entries.filter { pickedIds.contains(it.id) }.map { it.url to it.title }
                        } else {
                            extractedUrls.mapIndexed { idx, u -> u to "批量任务 ${idx + 1}" }
                        }
                        onEnqueueBatch(items, qLbl, mType, subFolder.trim())
                    },
                    enabled = countToStart > 0 && !isParsing,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("开始批量下载 ($countToStart)", fontSize = 13.5.sp)
                }
            }
        }
    }
}
