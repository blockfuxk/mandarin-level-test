import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { clockTime } from './workbench'

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2]

function seekDuration(media: HTMLAudioElement, capturedSeconds: number) {
  if (Number.isFinite(media.duration) && media.duration > 0) return media.duration
  const ranges = media.seekable
  const end = ranges.length > 0 ? ranges.end(ranges.length - 1) : 0
  return Math.max(capturedSeconds, Number.isFinite(end) ? end : 0)
}

export function RecordingPlayer({ blob, capturedSeconds, audio, onPlayback }: {
  blob: Blob
  capturedSeconds: number
  audio: RefObject<HTMLAudioElement | null>
  onPlayback: () => void
}) {
  const playRequest = useRef(0)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(capturedSeconds)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [error, setError] = useState('')
  const positionLabel = clockTime(Math.round(position))
  const durationLabel = clockTime(Math.round(duration))

  useLayoutEffect(() => {
    const media = audio.current
    if (!media) return
    let url: string | null = null
    const attach = () => {
      if (url) return
      url = URL.createObjectURL(blob)
      media.src = url
      media.playbackRate = media.defaultPlaybackRate
      setPlaying(false)
      setReady(false)
      setPosition(0)
      setError('')
    }
    const release = () => {
      if (!url) return
      playRequest.current++
      media.pause()
      media.removeAttribute('src')
      media.load()
      URL.revokeObjectURL(url)
      url = null
    }
    attach()
    window.addEventListener('pagehide', release)
    window.addEventListener('pageshow', attach)
    return () => {
      window.removeEventListener('pagehide', release)
      window.removeEventListener('pageshow', attach)
      release()
    }
  }, [blob])

  function sync(media: HTMLAudioElement) {
    if (!media.hasAttribute('src')) return
    setPosition(media.currentTime)
    setDuration(seekDuration(media, capturedSeconds))
    setReady(media.readyState >= HTMLMediaElement.HAVE_METADATA)
  }

  async function togglePlayback() {
    const media = audio.current
    if (!media?.hasAttribute('src')) return
    const request = ++playRequest.current
    setError('')
    if (!media.paused) {
      media.pause()
      return
    }
    onPlayback()
    try {
      await media.play()
    } catch (reason) {
      if (audio.current === media && request === playRequest.current && !(reason instanceof DOMException && reason.name === 'AbortError')) {
        setError('浏览器无法播放这段录音。')
      }
    }
  }

  function seek(value: number) {
    const media = audio.current
    if (!media || !ready) return
    try {
      setError('')
      media.currentTime = Math.max(0, Math.min(duration, value))
      setPosition(media.currentTime)
    } catch {
      setError('这段录音暂时无法拖动，请先播放后再尝试。')
    }
  }

  return (
    <div className="recording-player">
      <audio
        ref={audio}
        preload="auto"
        onLoadedMetadata={(event) => sync(event.currentTarget)}
        onDurationChange={(event) => sync(event.currentTarget)}
        onProgress={(event) => sync(event.currentTarget)}
        onTimeUpdate={(event) => sync(event.currentTarget)}
        onSeeked={(event) => sync(event.currentTarget)}
        onPlay={(event) => {
          if (event.currentTarget.paused) return
          onPlayback()
          setPlaying(true)
        }}
        onPause={(event) => { if (event.currentTarget.paused) setPlaying(false) }}
        onEnded={() => setPlaying(false)}
        onError={() => {
          if (!audio.current?.error) return
          setPlaying(false)
          setError('浏览器无法解码这段录音。')
        }}
      />
      <button type="button" className="button button-primary" onClick={() => void togglePlayback()}>
        {playing ? '暂停录音' : '播放录音'}
      </button>
      <div className="player-progress">
        <input
          type="range"
          aria-label="播放进度"
          aria-valuetext={`${positionLabel}，总长 ${durationLabel}`}
          min={0}
          max={duration}
          step="any"
          value={Math.min(duration, position)}
          disabled={!ready || duration <= 0}
          onChange={(event) => seek(event.target.valueAsNumber)}
        />
        <span aria-hidden="true">{positionLabel} / {durationLabel}</span>
      </div>
      <label className="speed-control">
        <span>倍速</span>
        <select value={speed} onChange={(event) => {
          const rate = Number(event.target.value)
          if (audio.current) {
            audio.current.defaultPlaybackRate = rate
            audio.current.playbackRate = rate
          }
          setSpeed(rate)
        }}>
          {speeds.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
        </select>
      </label>
      {error && <p className="text-error player-error" role="alert">{error}</p>}
    </div>
  )
}
