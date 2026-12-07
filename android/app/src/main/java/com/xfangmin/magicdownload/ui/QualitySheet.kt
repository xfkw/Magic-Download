package com.xfangmin.magicdownload.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.xfangmin.magicdownload.data.FormatOption
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.data.ParsedMediaInfo
import com.xfangmin.magicdownload.data.PathSanitizer
import com.xfangmin.magicdownload.data.SubtitleMode
import com.xfangmin.magicdownload.i18n.UiStrings
import com.xfangmin.magicdownload.ui.theme.LocalMagicPalette

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QualitySheet(
    info: ParsedMediaInfo,
    strings: UiStrings,
    existingSubfolders: List<String>,
    pathPreview: (MediaType, String) -> String,
    onDismiss: () -> Unit,
    onSelectFormat: (
        format: FormatOption,
        subMode: SubtitleMode,
        embedSubs: Boolean,
        embedMeta: Boolean,
        clipStart: String,
        clipEnd: String,
        subFolder: String,
    ) -> Unit,
) {
    val pal = LocalMagicPalette.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var subFolder by remember(info.url) { mutableStateOf("") }
    var subMode by remember(info.url) { mutableStateOf(SubtitleMode.NONE) }
    var embedSubs by remember(info.url) { mutableStateOf(true) }
    var embedMeta by remember(info.url) { mutableStateOf(false) }
    var clipStart by remember(info.url) { mutableStateOf("") }
    var clipEnd by remember(info.url) { mutableStateOf("") }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = pal.surfaceSoft,
        contentColor = pal.textPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 640.dp)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(strings.qualityTitle, fontWeight = FontWeight.Bold, fontSize = 17.sp)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (info.thumbnail.isNotBlank()) {
                    AsyncImage(
                        model = info.thumbnail,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(width = 96.dp, height = 58.dp)
                            .clip(RoundedCornerShape(10.dp)),
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        info.title,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val meta = listOf(info.uploader, info.durationLabel).filter { it.isNotBlank() }.joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(meta, fontSize = 12.sp, color = pal.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }

            // Level-3 Subfolder picker
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = subFolder,
                    onValueChange = { subFolder = it },
                    label = { Text(strings.subfolderLabel, fontSize = 12.sp) },
                    placeholder = { Text(strings.subfolderHint, fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                val cleanCreator = PathSanitizer.sanitizeFolderName(info.uploader)
                if (cleanCreator.isNotEmpty()) {
                    OutlinedButton(onClick = { subFolder = cleanCreator }) {
                        Text(strings.useCreatorBtn, fontSize = 12.sp)
                    }
                }
            }

            if (existingSubfolders.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    existingSubfolders.take(12).forEach { folder ->
                        FilterChip(
                            selected = subFolder == folder,
                            onClick = { subFolder = if (subFolder == folder) "" else folder },
                            label = { Text(folder, fontSize = 11.sp) },
                        )
                    }
                }
            }

            Text(
                strings.savePathPreview + pathPreview(MediaType.VIDEO, subFolder),
                fontSize = 11.5.sp,
                color = pal.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )

            // Subtitles & Clip Range
            Text(strings.subtitlesLabel, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp, color = pal.textMuted)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                SubtitleMode.entries.forEach { mode ->
                    FilterChip(
                        selected = subMode == mode,
                        onClick = { subMode = mode },
                        label = { Text(strings.subtitleName(mode), fontSize = 11.5.sp) },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = clipStart,
                    onValueChange = { clipStart = it },
                    label = { Text(strings.clipStartHint, fontSize = 11.5.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = clipEnd,
                    onValueChange = { clipEnd = it },
                    label = { Text(strings.clipEndHint, fontSize = 11.5.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { embedSubs = !embedSubs }) {
                    Checkbox(checked = embedSubs, onCheckedChange = { embedSubs = it })
                    Text(strings.embedSubs, fontSize = 12.sp)
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { embedMeta = !embedMeta }) {
                    Checkbox(checked = embedMeta, onCheckedChange = { embedMeta = it })
                    Text(strings.embedMeta, fontSize = 12.sp)
                }
            }

            HorizontalDivider(color = pal.glassBorder)
            Text(strings.videoFormatsLabel, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = pal.textMuted)

            info.videoFormats.forEach { fmt ->
                FormatRowCard(
                    option = fmt,
                    badge = if (fmt.needsMerge) strings.tagMerge else strings.tagDirect,
                    onClick = { onSelectFormat(fmt, subMode, embedSubs, embedMeta, clipStart, clipEnd, subFolder) },
                )
            }

            Text(strings.audioFormatsLabel, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = pal.textMuted)
            info.audioFormats.forEach { fmt ->
                FormatRowCard(
                    option = fmt,
                    badge = strings.tagMp3,
                    onClick = { onSelectFormat(fmt, subMode, embedSubs, embedMeta, clipStart, clipEnd, subFolder) },
                )
            }

            Spacer(Modifier.height(18.dp))
        }
    }
}

@Composable
private fun FormatRowCard(
    option: FormatOption,
    badge: String,
    onClick: () -> Unit,
) {
    val pal = LocalMagicPalette.current
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = pal.glassCard,
        border = BorderStroke(1.dp, pal.glassBorder),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                Text("${option.quality} · ${option.ext.uppercase()}", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                if (option.filesizeLabel.isNotBlank()) {
                    Text(option.filesizeLabel, fontSize = 11.5.sp, color = pal.textMuted)
                }
            }
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = pal.accent.copy(alpha = 0.16f),
            ) {
                Text(
                    badge,
                    color = pal.accent,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        }
    }
}
