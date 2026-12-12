import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import type { AudioLevel, AudioRecorder, AudioSnapshot, CreateAudioRecorder } from '../types/contracts'
import type { VadStats } from '../types/psc'
import { timeLabel } from './workbench'

const idle: AudioSnapshot = { status: 'idle', permission: 'unknown', level: null, vad: null, error: null }

export function useAudioCapture(createRecorder: CreateAudioRecorder) {
  const current = useRef<AudioRecorder | null>(null)
  const [recorder, setRecorder] = useState<AudioRecorder | null>(null)

  useEffect(() => {
    function open() {
      if (current.current) return
      const instance = createRecorder()
      current.current = instance
      setRecorder(instance)
    }
    function release() {
      const instance = current.current
      current.current = null
      instance?.dispose()
    }
    function hide() {
      release()
      setRecorder(null)
    }
    open()
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', open)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', open)
      release()
    }
  }, [createRecorder])

  const isCurrent = useCallback((instance: AudioRecorder) => current.current === instance, [])
  const subscribe = useCallback((listener: () => void) => recorder?.subscribe(listener) ?? (() => {}), [recorder])
  const read = useCallback(() => recorder?.getSnapshot() ?? idle, [recorder])
  const snapshot = useSyncExternalStore(subscribe, read, () => idle)
  return { recorder, snapshot, isCurrent }
}

function secondsUntil(deadline: number) {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
}

export function useCountdown(deadline: number | null, onElapsed: () => void) {
  const [clock, setClock] = useState<{ deadline: number; seconds: number } | null>(null)
  const expire = useEffectEvent(onElapsed)

  useEffect(() => {
    if (deadline === null) return
    let fired = false
    let lastSeconds: number | null = null
    const tick = () => {
      if (fired) return
      const seconds = secondsUntil(deadline)
      if (lastSeconds !== seconds) {
        lastSeconds = seconds
        setClock({ deadline, seconds })
      }
      if (seconds === 0) {
        fired = true
        expire()
      }
    }
    tick()
    const interval = window.setInterval(tick, 150)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pageshow', tick)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('pageshow', tick)
    }
  }, [deadline])

  if (deadline === null) return null
  return clock?.deadline === deadline ? clock.seconds : secondsUntil(deadline)
}

const signalLabels = { quiet: '音量偏低', normal: '音量正常', clipping: '爆音，请稍微远离麦克风' }

function levelPercentage(value: number) {
  return Math.min(100, Math.max(0, Math.round(100 + 35 * Math.log10(Math.max(0.001, value)))))
}

export function AudioMeter({ level }: { level: AudioLevel | null }) {
  const rms = level ? levelPercentage(level.rms) : 0
  const peak = level ? levelPercentage(level.peak) : 0
  const label = level ? signalLabels[level.signal] : '麦克风未采样'

  return (
    <div className="audio-meter" data-signal={level?.signal}>
      <div className="meter-label"><span>实时电平</span><span>{label}</span></div>
      <div
        className="meter-track"
        role="meter"
        aria-label="实时麦克风电平"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={rms}
        aria-valuetext={label}
      >
        <span className="meter-fill" style={{ width: `${rms}%` }} />
        {peak > 0 && <span className="meter-peak" style={{ left: `${peak}%` }} />}
      </div>
    </div>
  )
}

export function VadSummary({ vad, speaking }: { vad: VadStats; speaking?: boolean }) {
  return (
    <dl className="vad-summary">
      <div><dt>{speaking ? '已说时长' : '总时长'}</dt><dd>{timeLabel(vad.totalSeconds)}</dd></div>
      <div><dt>有效发声时长</dt><dd>{timeLabel(vad.voicedSeconds)}</dd></div>
      <div><dt>超过 3 秒的停顿</dt><dd>{vad.longPauseCount} 次</dd></div>
    </dl>
  )
}
