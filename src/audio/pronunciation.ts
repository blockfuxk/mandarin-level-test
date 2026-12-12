import type { CreatePronunciationPlayer, PronunciationPlaybackOptions } from '../types/contracts'
import type { Pronunciation } from '../types/psc'

const HOMOPHONES: Record<string, Record<string, string>> = {
  只: { zhī: '支', zhǐ: '纸' },
  应: { yīng: '鹰', yìng: '映' },
  盛: { shèng: '胜', chéng: '成' },
  行: { xíng: '形', háng: '航' },
  长: { cháng: '常', zhǎng: '掌' },
  缝: { fèng: '凤', féng: '逢' },
  分: { fēn: '芬', fèn: '奋' },
  量: { liàng: '亮', liáng: '粮' },
  扇: { shàn: '善', shān: '山' },
  场: { chǎng: '厂', cháng: '常' },
  还: { hái: '孩', huán: '环' },
  曾: { céng: '层', zēng: '增' },
  似: { sì: '四', shì: '是' },
  正: { zhèng: '证', zhēng: '争' },
  乘: { chéng: '成', shèng: '胜' },
  称: { chēng: '撑', chèn: '趁', chèng: '秤' },
  兴: { xīng: '星', xìng: '幸' },
  劲: { jìn: '进', jìng: '静' },
  单: { dān: '丹', shàn: '善', chán: '蝉' },
  担: { dān: '丹', dàn: '旦' },
  笼: { lóng: '龙', lǒng: '拢' },
  绿: { lǜ: '律', lù: '鹿' },
  都: { dōu: '兜', dū: '督' },
  没: { méi: '梅', mò: '末' },
  剥: { bāo: '包', bō: '波' },
  和: { hé: '河', hè: '贺', huó: '活', huò: '货', hú: '湖' },
  重: { zhòng: '众', chóng: '虫' },
}

const MANDARIN_LOCALES = ['zh-cn', 'cmn-hans-cn', 'cmn-hans', 'zh-hans-cn', 'zh-hans', 'cmn-cn', 'cmn']
const NO_VOICE = '未找到本机普通话音色，请在系统中文语音设置中安装普通话音色。仍可参考题库拼音。'
const PLAYBACK_FAILED = '系统中文语音播放失败，请重试或参考题库拼音。'

function selectVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  const local = voices.filter(voice => voice.localService === true &&
    !/粤|粵|广东话|廣東話|cantonese|\byue\b|在线|在線|联网|云端|雲端|online|remote|cloud|network|https?:\/\//i
      .test(`${voice.name} ${voice.voiceURI}`))
  for (const locale of MANDARIN_LOCALES) {
    const match = local.find(voice => voice.lang.toLowerCase().replaceAll('_', '-') === locale)
    if (match) return match
  }
}

function spokenText(item: Pronunciation): string {
  const text = item.text.trim()
  if (!/\p{Script=Han}/u.test(text)) return ''
  if (!Object.hasOwn(HOMOPHONES, text)) return text
  const readings = HOMOPHONES[text]
  const syllable = item.pinyin[0]?.trim().toLowerCase().normalize('NFC')
  return item.pinyin.length === 1 && Object.hasOwn(readings, syllable) ? readings[syllable] : ''
}

export const createPronunciationPlayer: CreatePronunciationPlayer = () => {
  let disposed = false
  let cancelCurrent: (() => void) | undefined

  function stop() {
    cancelCurrent?.()
  }

  function play(item: Pronunciation, options: PronunciationPlaybackOptions = {}) {
    if (disposed) return
    stop()
    const { repetitions = 1, onEnd, onError } = options
    if (!Number.isSafeInteger(repetitions) || repetitions < 1) {
      onError?.('播放次数必须是正整数。')
      return
    }
    const text = spokenText(item)
    if (!text) {
      onError?.('系统中文语音无法确认该字词的读音，请以题库拼音为准。')
      return
    }
    const synth = globalThis.speechSynthesis
    if (!synth || typeof SpeechSynthesisUtterance !== 'function') {
      onError?.('当前浏览器无法使用系统中文语音，请参考题库拼音。')
      return
    }

    let remaining = repetitions
    let active: SpeechSynthesisUtterance | undefined
    let timer: ReturnType<typeof setTimeout>

    function detach() {
      clearTimeout(timer)
      if (active) {
        active.onend = null
        active.onerror = null
        active = undefined
      }
    }

    function cancel() {
      if (cancelCurrent !== cancel) return
      cancelCurrent = undefined
      synth.removeEventListener?.('voiceschanged', loadVoice)
      globalThis.removeEventListener?.('pagehide', cancel)
      const speaking = Boolean(active)
      detach()
      if (speaking) {
        try {
          synth.cancel()
        } catch {
          return
        }
      }
    }

    function finish(error?: string) {
      if (cancelCurrent !== cancel) return
      cancel()
      if (error) onError?.(error)
      else onEnd?.()
    }

    function speak(voice: SpeechSynthesisVoice) {
      try {
        const utterance = new SpeechSynthesisUtterance(text)
        active = utterance
        utterance.voice = voice
        utterance.lang = voice.lang
        utterance.rate = 0.9
        utterance.onend = () => {
          if (active !== utterance) return
          detach()
          if (--remaining > 0) speak(voice)
          else finish()
        }
        utterance.onerror = event => {
          if (active !== utterance) return
          detach()
          if (event?.error === 'not-allowed') finish('浏览器未允许播放系统中文语音，请点击字词重试。')
          else if (event?.error === 'voice-unavailable' || event?.error === 'language-unavailable') finish(NO_VOICE)
          else finish(PLAYBACK_FAILED)
        }
        timer = setTimeout(() => {
          if (active === utterance) finish('系统中文语音播放超时，请重试或参考题库拼音。')
        }, Math.max(8000, text.length * 700))
        synth.speak(utterance)
      } catch {
        finish(PLAYBACK_FAILED)
      }
    }

    function loadVoice() {
      if (cancelCurrent !== cancel || active) return
      try {
        const voice = selectVoice(synth.getVoices())
        if (!voice) return
        clearTimeout(timer)
        synth.removeEventListener?.('voiceschanged', loadVoice)
        speak(voice)
      } catch {
        finish(PLAYBACK_FAILED)
      }
    }

    cancelCurrent = cancel
    globalThis.addEventListener?.('pagehide', cancel)
    timer = setTimeout(() => {
      loadVoice()
      if (!active) finish(NO_VOICE)
    }, 2000)
    synth.addEventListener?.('voiceschanged', loadVoice)
    loadVoice()
  }

  return {
    play,
    stop,
    dispose() {
      disposed = true
      stop()
    },
  }
}
