import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { AudioMeter, VadSummary, useAudioCapture, useCountdown } from './audioUI'
import { QuestionContent } from './QuestionContent'
import { QUESTION_INFO, clockTime, errorMessage, timeLabel } from './workbench'
import type { AppServices, AudioRecorder } from '../types/contracts'
import { EXAM_RULES } from '../types/psc'
import type { AttemptDetails, QuestionSnapshot, RecordingResult } from '../types/psc'

export function localId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

type CapturedTake = { details: AttemptDetails; recording: RecordingResult }
type StepState =
  | { phase: 'ready'; message?: string }
  | { phase: 'starting' | 'stopping'; recorder: AudioRecorder }
  | { phase: 'recording'; recorder: AudioRecorder; deadline: number }
  | { phase: 'interrupted'; message: string; recording: RecordingResult | null }
  | { phase: 'saving' }
  | { phase: 'save-error'; message: string; take: CapturedTake }

interface RecordingStepProps {
  question: QuestionSnapshot
  mode: 'exam' | 'practice'
  sessionId: string
  services: AppServices
  openSession: () => Promise<void>
  onSaved: () => Promise<void>
}

export function RecordingStep({ question, mode, sessionId, services, openSession, onSaved }: RecordingStepProps) {
  const { recorder, snapshot, isCurrent } = useAudioCapture(services.createAudioRecorder)
  const [step, setStep] = useState<StepState>({ phase: 'ready' })
  const state = useRef<StepState>(step)
  const mounted = useRef(false)
  const autoStarted = useRef(false)
  const [attemptId] = useState(localId)
  const [showPinyin, setShowPinyin] = useState(false)
  const duration = EXAM_RULES.durationSeconds[question.kind]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const transition = useCallback((next: StepState) => {
    state.current = next
    setStep(next)
  }, [])

  const start = useCallback(async () => {
    if (!recorder || !isCurrent(recorder) || !['ready', 'interrupted'].includes(state.current.phase)) return
    const starting = { phase: 'starting', recorder } as const
    transition(starting)
    try {
      await openSession()
      if (!isCurrent(recorder) || state.current !== starting) return
      await recorder.startRecording()
      if (!isCurrent(recorder) || state.current !== starting) return
      const current = recorder.getSnapshot()
      if (current.status !== 'recording') throw new Error(current.error?.message ?? '未能启动录音，请重试。')
      transition({ phase: 'recording', recorder, deadline: Date.now() + duration * 1000 })
    } catch (error) {
      if (!isCurrent(recorder) || state.current !== starting) return
      transition({ phase: 'ready', message: recorder.getSnapshot().error?.message ?? errorMessage(error, '无法启动录音。') })
    }
  }, [duration, isCurrent, openSession, recorder, transition])

  useEffect(() => {
    if (!recorder || autoStarted.current) return
    const pending = window.setTimeout(() => {
      autoStarted.current = true
      void start()
    }, 0)
    return () => window.clearTimeout(pending)
  }, [recorder, start])

  useEffect(() => {
    const current = state.current
    if ('recorder' in current && !isCurrent(current.recorder)) {
      transition({ phase: 'interrupted', message: '页面离开后麦克风已释放，请重录本题。', recording: null })
    }
  }, [recorder, isCurrent, transition])

  const persist = useCallback(async (take: CapturedTake) => {
    if (state.current.phase === 'saving') return
    transition({ phase: 'saving' })
    try {
      await services.db.saveAttempt(take.details, take.recording)
      if (mounted.current) await onSaved()
    } catch (error) {
      if (mounted.current) transition({ phase: 'save-error', take, message: errorMessage(error, '录音保存失败。') })
    }
  }, [onSaved, services.db, transition])

  function save(recording: RecordingResult, endReason: AttemptDetails['endReason']) {
    return persist({ details: { id: attemptId, sessionId, question, endReason }, recording })
  }

  async function finish(reason: AttemptDetails['endReason']) {
    const current = state.current
    if (current.phase !== 'recording' || !isCurrent(current.recorder)) return
    const activeRecorder = current.recorder
    const audio = activeRecorder.getSnapshot()
    const interrupted = reason === 'interrupted' || audio.status !== 'recording'
    const stopping = { phase: 'stopping', recorder: activeRecorder } as const
    transition(stopping)
    try {
      const recording = await activeRecorder.stopRecording()
      if (state.current !== stopping || !isCurrent(activeRecorder)) return
      if (interrupted || recording?.interrupted || !recording?.blob?.size) {
        transition({
          phase: 'interrupted',
          message: audio.error?.message ?? activeRecorder.getSnapshot().error?.message ?? '录音未能完整结束。你可以重录，或保留本题已采集的进度。',
          recording,
        })
        return
      }
      await save(recording, reason)
    } catch (error) {
      if (state.current !== stopping || !isCurrent(activeRecorder)) return
      transition({ phase: 'interrupted', message: errorMessage(error, '麦克风中断，请重录本题。'), recording: null })
    }
  }

  const watchInterruption = useEffectEvent(() => {
    if (step.phase === 'recording' && snapshot.status !== 'recording') void finish('interrupted')
  })
  useEffect(() => watchInterruption(), [snapshot.status, step.phase])

  const remaining = useCountdown(step.phase === 'recording' ? step.deadline : null, () => void finish('timer'))
  const passageEnd = useMemo(
    () => question.kind === 'passages' ? services.bank.getScoredPassage(question.passage).end : undefined,
    [question, services.bank],
  )
  const info = QUESTION_INFO[question.kind]
  const wordQuestion = question.kind === 'monosyllables' || question.kind === 'multisyllables'
  const speaking = question.kind === 'topics'
  const forced = speaking && mode === 'exam'
  const preparing = step.phase === 'starting' || (step.phase === 'ready' && !step.message && !autoStarted.current)
  const vad = step.phase === 'interrupted' ? step.recording?.vad : snapshot.vad
  const description = question.kind === 'monosyllables' ? `${question.items.length} 个单字`
    : question.kind === 'multisyllables' ? `${question.items.reduce((sum, item) => sum + item.pinyin.length, 0)} 个音节`
      : question.kind === 'passages' ? '按顺序朗读，留意第 400 字参考线'
        : '围绕选定话题连续说话'

  return (
    <section className="recording-step" aria-labelledby="question-heading">
      <header className="run-console">
        <div className="run-title">
          <p>{mode === 'exam' ? info.number : '专项练习'}</p>
          <h1 id="question-heading">{info.title}</h1>
          <p>{description}</p>
        </div>
        <div className="run-timer">
          <span>剩余作答时间</span>
          <strong role="timer" aria-label="剩余作答时间" data-ending={remaining !== null && remaining <= 15}>
            {step.phase === 'stopping' || step.phase === 'saving' || step.phase === 'save-error'
              ? '—' : clockTime(remaining ?? duration)}
          </strong>
        </div>
        <AudioMeter level={snapshot.level} />
      </header>

      {vad && (
        <div className="run-stats">
          <VadSummary vad={vad} speaking={speaking} />
          {speaking && step.phase === 'recording' && (
            <p className="shortfall" data-warning={EXAM_RULES.durationSeconds.topics - vad.voicedSeconds - (remaining ?? duration) > EXAM_RULES.longPauseSeconds}>
              有效发声距 180 秒还差 {timeLabel(EXAM_RULES.durationSeconds.topics - vad.voicedSeconds)}
            </p>
          )}
        </div>
      )}

      <div className="prompt-panel surface">
        {mode === 'practice' && wordQuestion && (
          <div className="prompt-toolbar">
            <button className="button button-secondary" type="button" aria-pressed={showPinyin} onClick={() => setShowPinyin(!showPinyin)}>
              {showPinyin ? '隐藏拼音' : '显示拼音'}
            </button>
          </div>
        )}
        <QuestionContent
          question={question}
          showPinyin={showPinyin}
          passageEnd={passageEnd}
          keywordsOnly={question.kind === 'topics' && question.outline.length > 0}
        />
      </div>

      <footer className="run-footer">
        {preparing && <p role="status">正在连接麦克风，请允许浏览器录音。</p>}
        {step.phase === 'ready' && !preparing && (
          <>
            {step.message && <p className="text-error" role="alert">{step.message}</p>}
            <button className="button button-primary" type="button" disabled={!recorder} onClick={() => void start()}>
              {step.message ? '重试录音' : '开始录音'}
            </button>
          </>
        )}
        {step.phase === 'recording' && (
          <>
            <p className="recording-label" role="status"><span aria-hidden="true" />{forced ? '录音中 · 180 秒结束后自动保存' : '录音中 · 倒计时结束后自动保存'}</p>
            {!forced && <button className="button button-primary" type="button" onClick={() => void finish('manual')}>
              {mode === 'exam' ? '提前进入下一题' : '结束并查看诊断'}
            </button>}
          </>
        )}
        {(step.phase === 'stopping' || step.phase === 'saving') && <p role="status">正在结束本题并保存录音…</p>}
        {step.phase === 'interrupted' && (
          <>
            <p className="text-error" role="alert">{step.message}</p>
            <div className="button-group">
              <button className="button button-secondary" type="button" disabled={!recorder} onClick={() => void start()}>重录本题</button>
              {step.recording?.blob && (
                <button className="button button-primary" type="button" onClick={() => {
                  if (step.recording && state.current === step) void save(step.recording, 'interrupted')
                }}>{mode === 'exam' && !speaking ? '保存进度并继续' : '保存进度并收卷'}</button>
              )}
            </div>
          </>
        )}
        {step.phase === 'save-error' && (
          <>
            <p className="text-error" role="alert">{step.message} 可以重试保存本题。</p>
            <button className="button button-primary" type="button" onClick={() => void persist(step.take)}>重试保存</button>
          </>
        )}
      </footer>
    </section>
  )
}
