package com.munggo.antenna.ui.cards

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.munggo.antenna.model.TodoItem
import com.munggo.antenna.tr
import com.munggo.antenna.ui.Typo
import com.munggo.antenna.ui.colors
import com.munggo.antenna.ui.minus

/** 입력창 위 할 일 칸: 접히면 '할 일 2/5 · 지금: …' 한 줄, 누르면 목록 */
@Composable
fun TodoPanel(todos: List<TodoItem>, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val done = todos.count { it.status == "completed" }
    val current = todos.firstOrNull { it.status == "in_progress" }
    val textSize = Typo.row - 1.sp

    val headSize = Typo.row - 2.sp
    // 바깥 바탕 없이(입력창 시트 안에 바로 놓임)
    Column(modifier.fillMaxWidth().padding(4.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { open = !open }
                .testTag("todoPanel"),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                tr("할 일 $done/${todos.size}", "To-dos $done/${todos.size}"),
                fontSize = headSize, fontWeight = FontWeight.SemiBold, color = colors.text, maxLines = 1, softWrap = false,
            )
            // 한 칸에 하나: 끝남 초록 · 하는 중 클레이 · 남음 옅게
            Row(Modifier.width(minOf(20.dp * todos.size, 110.dp)), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                todos.forEach { t ->
                    val fill = when (t.status) {
                        "completed" -> colors.green
                        "in_progress" -> colors.accent
                        else -> colors.surfaceHigh
                    }
                    Box(Modifier.weight(1f).height(4.dp).clip(CircleShape).background(fill))
                }
            }
            if (current != null) {
                Text(
                    current.activeForm ?: current.content,
                    fontSize = headSize, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
            } else {
                Spacer(Modifier.weight(1f))
            }
            Icon(
                if (open) Icons.Outlined.KeyboardArrowDown else Icons.Outlined.KeyboardArrowUp,
                contentDescription = null, tint = colors.muted, modifier = Modifier.size(16.dp),
            )
        }

        // 접기·펴기는 아이폰과 같은 0.18초
        AnimatedVisibility(
            visible = open,
            enter = expandVertically(tween(180)) + fadeIn(tween(180)),
            exit = shrinkVertically(tween(180)) + fadeOut(tween(180)),
        ) {
            Column(Modifier.padding(top = 8.dp, start = 2.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                todos.forEach { t -> TodoRow(t, textSize) }
            }
        }
    }
}

@Composable
private fun TodoRow(t: TodoItem, textSize: TextUnit) {
    val completed = t.status == "completed"
    val inProgress = t.status == "in_progress"
    val iconColor = when {
        completed -> colors.green
        inProgress -> colors.accent
        else -> colors.muted
    }
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // 아이콘을 글 첫 줄 가운데에 맞춘다
        Box(Modifier.padding(top = 2.dp).size(16.dp), contentAlignment = Alignment.Center) {
            when {
                completed -> Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = iconColor, modifier = Modifier.size(16.dp))
                inProgress -> DashedCircle(iconColor)
                else -> Icon(Icons.Outlined.RadioButtonUnchecked, contentDescription = null, tint = iconColor, modifier = Modifier.size(16.dp))
            }
        }
        Text(
            t.content,
            fontSize = textSize,
            fontWeight = if (inProgress) FontWeight.SemiBold else FontWeight.Normal,
            color = if (completed) colors.muted else colors.text,
            textDecoration = if (completed) TextDecoration.LineThrough else null,
            modifier = Modifier.weight(1f),
        )
    }
}

/** 하고 있는 일 표시(아이폰의 점선 원). 머티리얼 아이콘에 없어 직접 그린다 */
@Composable
private fun DashedCircle(color: Color) {
    Canvas(Modifier.size(13.dp)) {
        val w = 1.5.dp.toPx()
        val r = (size.minDimension - w) / 2
        val dash = (2 * Math.PI * r / 16).toFloat()
        drawCircle(
            color = color,
            radius = r,
            style = Stroke(width = w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(dash, dash))),
        )
    }
}
