package com.munggo.antenna

import com.munggo.antenna.ui.BackgroundText
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 서랍의 뒤 탭 이름: 앞 표시를 떼고 보인다(claude-remote/bg-launch.mjs 의 stripBgMark 와 같은 사례).
 * 12-08 부터 '⚙️ '(U+2699 U+FE0F), 그 전에 연 탭은 'bg ', 변형 선택자 없이 들어온 '⚙ '도 받아 준다
 */
class BgNameTest {
    @Test
    fun stripsMark() {
        assertEquals("수능 단어 설계", BackgroundText.stripMark("⚙️ 수능 단어 설계"))
        assertEquals("수능", BackgroundText.stripMark("⚙ 수능"))
        assertEquals("옛 탭", BackgroundText.stripMark("bg 옛 탭"))
        assertEquals("bgm 듣기", BackgroundText.stripMark("bgm 듣기"))
        assertEquals("보통 탭", BackgroundText.stripMark("보통 탭"))
        assertEquals("", BackgroundText.stripMark("⚙️ "))
    }
}
