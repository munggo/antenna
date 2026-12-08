package com.munggo.antenna.ui.usage

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.munggo.antenna.model.UsageLimit
import com.munggo.antenna.tr
import com.munggo.antenna.ui.LocalSession
import com.munggo.antenna.ui.Typo
import com.munggo.antenna.ui.colors
import com.munggo.antenna.ui.minus
import kotlin.math.roundToInt

private data class UsageCell(val label: String, val color: Color, val percent: Double?, val note: String?, val model: UsageLimit?)

/**
 * 서랍 아래 작은 카드: 계정마다 한 줄(이름 · 이번 주 사용률 막대 · %), 그 아래 모델별 한도와 초기화 때(회사는 'N시간 전 기준').
 * 누르면 사용량 화면(onOpen). 모델별 주간 한도(예: Fable)가 있는 계정은 막대 아래에 'Fable 74%' 가 붙는다.
 * 사용량은 LocalSession 에서 읽는다(서랍을 열 때 따로 요청하지 않음. 아이폰 앱과 같다)
 */
@Composable
fun DrawerUsageCard(onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val usage = LocalSession.current.usage
    val p = colors
    val now = rememberUsageNow()
    val accounts = usage?.accounts
    val cells = if (!accounts.isNullOrEmpty()) {
        accounts.map {
            UsageCell(it.label, it.color(p), it.weekLimit?.percent, it.staleText(now) ?: resetShortText(it.weekLimit?.resetsAt), it.modelWeekLimit)
        }
    } else {
        listOf(UsageCell(tr("이번 주", "This week"), p.accent, usage?.weekLimit?.percent, resetShortText(usage?.weekLimit?.resetsAt), usage?.modelWeekLimit))
    }
    // 계정 이름 칸 폭: 가장 긴 이름에 맞춰 막대가 줄마다 같은 곳에서 시작(영어 'Personal' 이 잘리지 않게)
    val labelStyle = LocalTextStyle.current.merge(TextStyle(fontSize = Typo.caption))
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val labels = cells.map { it.label }
    val labelW = remember(labels, labelStyle, density) {
        val px = labels.maxOfOrNull { measurer.measure(it, labelStyle, maxLines = 1, softWrap = false).size.width } ?: 0
        with(density) { px.toDp() + 1.dp }.coerceIn(28.dp, 140.dp)
    }
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(p.surface).border(1.dp, p.border, shape).clickable(onClick = onOpen)
            .padding(12.dp).testTag("usageMiniCard"),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Text(tr("이번 주 사용량", "This week's usage"), fontSize = Typo.caption, fontWeight = FontWeight.SemiBold, color = p.text)
        for (c in cells) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(c.label, style = labelStyle, color = p.text, maxLines = 1, softWrap = false, modifier = Modifier.width(labelW))
                    MiniBar(c.percent, c.color, Modifier.weight(1f))
                    val hot = (c.percent ?: 0.0) >= 90
                    Text(
                        c.percent?.let { "${it.roundToInt()}%" } ?: "–", fontSize = Typo.caption, fontWeight = FontWeight.SemiBold,
                        color = if (hot) p.red else p.text, textAlign = TextAlign.End, maxLines = 1,
                        style = LocalTextStyle.current.copy(fontFeatureSettings = "tnum"),
                        modifier = Modifier.widthIn(min = 34.dp),
                    )
                }
                val m = c.model
                if (m != null || c.note != null) {
                    Text(
                        buildAnnotatedString {
                            if (m != null) withStyle(SpanStyle(color = if (m.percent >= 90) p.red else modelColor(p))) {
                                append("${m.weekModel ?: ""} ${m.percent.roundToInt()}%")
                            }
                            if (m != null && c.note != null) withStyle(SpanStyle(color = p.muted)) { append(" · ") }
                            c.note?.let { n -> withStyle(SpanStyle(color = p.muted)) { append(n) } }
                        },
                        fontSize = Typo.caption - 1.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = labelW + 10.dp),
                    )
                }
            }
        }
    }
}

/** 서랍 사용량 카드의 가는 막대(높이 6). 90% 넘으면 빨강 */
@Composable
private fun MiniBar(percent: Double?, color: Color, modifier: Modifier = Modifier) {
    val p = colors
    val v = (percent ?: 0.0).coerceIn(0.0, 100.0)
    Box(modifier.height(6.dp).clip(CircleShape).background(p.surfaceHigh)) {
        if (v > 0) Box(Modifier.fillMaxHeight().fillMaxWidth((v / 100).toFloat()).clip(CircleShape).background(if (v >= 90) p.red else color))
    }
}
