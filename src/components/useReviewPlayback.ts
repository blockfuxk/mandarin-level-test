import { useLayoutEffect, useRef, useState } from 'react'
import type { CreatePronunciationPlayer, PronunciationPlayer } from '../types/contracts'
import type { Pronunciation, QuestionAttempt } from '../types/psc'

export interface ReviewItem {
  attemptId: string
  index: number
  item: Pronunciation
  phrase?: Pronunciation
}

export function contextOffset(item: Pronunciation) {
  if (Array.from(item.text).length !== 1) return 0
  if (item.tags.includes('third-tone-sandhi')) return 1
  if (item.tags.includes('neutral-tone')) return -1
  return 0
}

export function reviewItem(attempt: QuestionAttempt, index: number): ReviewItem | null {
  const { question } = attempt
  if (question.kind === 'topics') return null
  const item = question.kind === 'passages' ? question.passage.tokens[index] : question.items[index]
  if (!item || !('pinyin' in item)) return null
  const target: ReviewItem = { attemptId: attempt.id, index, item }
  if (question.kind !== 'passages') return target
  const offset = contextOffset(item)
  const neighbor = question.passage.tokens[index + offset]
  if (!offset || neighbor?.kind !== 'reading') return target
  const parts = offset > 0 ? [item, neighbor] : [neighbor, item]
  target.phrase = {
    text: parts.map(part => part.text).join(''),
    pinyin: parts.flatMap(part => part.pinyin),
    tags: item.tags,
  }
  return target
}

type Sample = {
  target: ReviewItem
  status: 'selected' | 'playing' | 'finished' | 'stopped' | 'failed'
  error?: string
}

const voiceHint = '请检查系统中文语音是否已安装。仍可参考拼音标错。'

export function useReviewPlayback(createPlayer?: CreatePronunciationPlayer) {
  const recording = useRef<HTMLAudioElement>(null)
  const player = useRef<PronunciationPlayer | null>(null)
  const request = useRef<Sample | null>(null)
  const [sample, setSample] = useState<Sample | null>(null)

  useLayoutEffect(() => {
    function release() {
      request.current = null
      player.current?.dispose()
      player.current = null
    }
    function hide() {
      release()
      setSample(null)
    }
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('pagehide', hide)
      release()
    }
  }, [createPlayer])

  function stop() {
    const active = request.current
    if (!active) return
    request.current = null
    player.current?.stop()
    setSample({ ...active, status: 'stopped' })
  }

  function select(target: ReviewItem | null) {
    stop()
    setSample(target && { target, status: 'selected' })
  }

  function play(target: ReviewItem, repetitions = 1) {
    recording.current?.pause()
    const active: Sample = { target, status: 'playing' }
    request.current = active
    setSample(active)

    function finish(error?: string) {
      if (request.current !== active) return
      request.current = null
      setSample({ target, status: error ? 'failed' : 'finished', error })
    }

    try {
      player.current ??= createPlayer?.() ?? null
      if (!player.current) {
        finish(`示范读音暂不可用。${voiceHint}`)
        return
      }
      player.current.play(target.phrase ?? target.item, {
        repetitions,
        onEnd: () => finish(),
        onError: (message) => finish(message.includes('系统中文语音') ? message : `${message} ${voiceHint}`),
      })
    } catch {
      finish(`示范播放失败。${voiceHint}`)
    }
  }

  return { recording, sample, play, stop, select }
}

export type ReviewPlayback = ReturnType<typeof useReviewPlayback>
