import type {
  AudioErrorCode,
  AudioLevel,
  AudioRecorder,
  AudioSnapshot,
  CreateAudioRecorder,
  MicrophonePermission,
} from '../types/contracts'
import type { RecordingResult, VadStats } from '../types/psc'
import { METER_INTERVAL_MS, readLevel, VoiceActivity } from './vad'

const RECORDER_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
const CONTEXT_RESUME_TIMEOUT_MS = 4_000
const RECORDER_STOP_TIMEOUT_MS = 5_000

type CaptureMode = 'testing' | 'recording'

interface Capture {
  mode: CaptureMode
  abort: AbortController
  stream?: MediaStream
  context?: AudioContext
  source?: MediaStreamAudioSourceNode
  analyser?: AnalyserNode
  samples?: Float32Array<ArrayBuffer>
  meter?: ReturnType<typeof setInterval>
  onTrackEnded?: () => void
}

interface Take {
  capture: Capture
  recorder: MediaRecorder
  startedAt: number
  startedClock: number
  activity: VoiceActivity
  chunks: Blob[]
  mimeType: string
  result: Promise<RecordingResult>
  resolve: (result: RecordingResult) => void
  collected: boolean
  finished: boolean
  stopped?: { endedAt: number; vad: VadStats }
  stopTimeout?: ReturnType<typeof setTimeout>
  error?: CaptureError
}

const INITIAL_SNAPSHOT: AudioSnapshot = {
  status: 'idle',
  permission: 'unknown',
  level: null,
  vad: null,
  error: null,
}

class CaptureError extends Error {
  constructor(readonly code: AudioErrorCode, message: string) {
    super(message)
  }
}

function asCaptureError(error: unknown): CaptureError {
  if (error instanceof CaptureError) return error
  const name = error instanceof Error || error instanceof DOMException ? error.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new CaptureError('permission-denied', '麦克风权限被拒绝。请在浏览器和系统设置中允许访问。')
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return new CaptureError('no-device', '找不到可用的麦克风。请连接麦克风后重试。')
    case 'NotReadableError':
    case 'TrackStartError':
      return new CaptureError('device-busy', '麦克风无法读取。请关闭占用设备的应用后重试。')
    default:
      return new CaptureError('capture-failed', '无法启用麦克风或分析音量。请重新试音。')
  }
}

function streamEnded(): CaptureError {
  return new CaptureError('stream-ended', '麦克风录音已中断。请检查设备连接和麦克风权限。')
}

function liveAudio(stream?: MediaStream): boolean {
  return stream?.getAudioTracks().some(track => track.readyState === 'live') ?? false
}

function stopTracks(stream?: MediaStream): void {
  stream?.getTracks().forEach(track => track.stop())
}

function startNativeRecorder(stream: MediaStream): MediaRecorder {
  if (typeof MediaRecorder.isTypeSupported === 'function') {
    for (const mimeType of RECORDER_MIME_TYPES) {
      try {
        if (!MediaRecorder.isTypeSupported(mimeType)) continue
        const recorder = new MediaRecorder(stream, { mimeType })
        recorder.start()
        return recorder
      } catch {
        continue
      }
    }
  }
  try {
    const recorder = new MediaRecorder(stream)
    recorder.start()
    return recorder
  } catch {
    throw new CaptureError('recorder-failed', '浏览器无法开始录音。请重新开启麦克风后重试。')
  }
}

async function resumeContext(context: AudioContext, cancelled: Promise<null>): Promise<void> {
  if (context.state === 'running') return
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () => reject(new CaptureError('capture-failed', '音频分析未能启动。请点击按钮重新试音。')),
        CONTEXT_RESUME_TIMEOUT_MS,
      )
    })
    await Promise.race([context.resume(), deadline, cancelled])
  } finally {
    clearTimeout(timeout)
  }
}

function recordingBlob(take: Take): Blob | null {
  if (take.chunks.length === 0) return null
  const [first] = take.chunks
  if (take.chunks.length === 1 && first.type) return first
  const type = take.chunks.find(chunk => chunk.type)?.type || take.mimeType || take.recorder.mimeType
  return new Blob(take.chunks, { type })
}

class BrowserAudioRecorder implements AudioRecorder {
  private snapshot = INITIAL_SNAPSHOT
  private listeners = new Set<() => void>()
  private capture: Capture | null = null
  private take: Take | null = null
  private disposed = false

  async getPermission(): Promise<MicrophonePermission> {
    if (!globalThis.isSecureContext || !globalThis.navigator?.mediaDevices?.getUserMedia) {
      return 'unsupported'
    }
    try {
      const result = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      return result.state
    } catch {
      return 'unknown'
    }
  }

  getSnapshot(): AudioSnapshot {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    if (!this.disposed) this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  startTest(): Promise<void> {
    return this.startCapture('testing')
  }

  stopTest(): void {
    const capture = this.capture
    if (capture?.mode === 'testing') {
      this.releaseCapture(capture)
      this.publish({ status: 'idle', level: null, vad: null, error: null })
    }
  }

  startRecording(): Promise<void> {
    return this.startCapture('recording')
  }

  stopRecording(): Promise<RecordingResult | null> {
    const take = this.take
    if (take) {
      this.stopTake(take)
      if (!take.collected) {
        take.collected = true
        void take.result.then(() => {
          if (this.take === take) this.take = null
        })
      }
      return take.result
    }
    if (this.capture?.mode === 'recording') {
      this.releaseCapture(this.capture)
      this.publish({ status: 'idle', level: null, vad: null, error: null })
    }
    return Promise.resolve(null)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.listeners.clear()
    if (this.take) this.stopTake(this.take)
    if (this.capture) this.releaseCapture(this.capture)
    this.take = null
    this.snapshot = INITIAL_SNAPSHOT
  }

  private publish(update: Partial<AudioSnapshot>): void {
    if (this.disposed) return
    this.snapshot = { ...this.snapshot, ...update }
    for (const listener of this.listeners) listener()
  }

  private async startCapture(mode: CaptureMode): Promise<void> {
    if (this.disposed) throw new CaptureError('capture-failed', '本次麦克风会话已结束。')
    if (this.snapshot.status === mode) return
    if (this.take && !this.take.finished) {
      throw new CaptureError('recorder-failed', '上一段录音正在保存，请稍后重试。')
    }
    if (this.capture?.mode === mode) {
      throw new CaptureError('capture-failed', '正在等待麦克风，请先处理浏览器的权限提示。')
    }
    if (this.capture) this.releaseCapture(this.capture)
    this.take = null

    const capture: Capture = { mode, abort: new AbortController() }
    this.capture = capture
    const { signal } = capture.abort
    const cancelled = new Promise<null>(resolve => {
      signal.addEventListener('abort', () => resolve(null), { once: true })
    })

    try {
      this.publish({ status: 'requesting', level: null, vad: null, error: null })
      if (signal.aborted) return
      if (!globalThis.isSecureContext) {
        throw new CaptureError('insecure-context', '录音需要 HTTPS 或 localhost。请从本地开发地址打开。')
      }
      const devices = navigator.mediaDevices
      const AudioContextConstructor = globalThis.AudioContext ??
        (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!devices?.getUserMedia || !AudioContextConstructor ||
          (mode === 'recording' && typeof MediaRecorder !== 'function')) {
        throw new CaptureError('unsupported', '当前浏览器不支持麦克风录音或音量分析。')
      }

      window.addEventListener('pagehide', this.onPageHide)
      const stream = await Promise.race([
        devices.getUserMedia({ audio: true }).then(acquired => {
          if (signal.aborted) {
            stopTracks(acquired)
            return null
          }
          capture.stream = acquired
          return acquired
        }),
        cancelled,
      ])
      if (!stream || signal.aborted) return
      if (!liveAudio(stream)) {
        throw new CaptureError('no-device', '没有获取到可用的麦克风轨道。请检查设备后重试。')
      }

      const onTrackEnded = () => this.checkStream(capture)
      capture.onTrackEnded = onTrackEnded
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', onTrackEnded))
      const context = new AudioContextConstructor()
      capture.context = context
      capture.source = context.createMediaStreamSource(stream)
      capture.analyser = context.createAnalyser()
      capture.analyser.fftSize = 2048
      capture.samples = new Float32Array(capture.analyser.fftSize)
      capture.source.connect(capture.analyser)
      await resumeContext(context, cancelled)
      if (signal.aborted) return
      if (!liveAudio(stream)) throw streamEnded()
      if (context.state !== 'running') {
        throw new CaptureError('capture-failed', '无法启动音量分析。请点击按钮重新开启麦克风。')
      }

      const take = mode === 'recording' ? this.startTake(capture, stream) : null
      capture.meter = setInterval(() => this.updateMeter(capture, take), METER_INTERVAL_MS)
      this.publish({
        status: mode,
        permission: 'granted',
        vad: take?.activity.update(0, null) ?? null,
      })
    } catch (cause) {
      if (signal.aborted) return
      const error = asCaptureError(cause)
      this.failCapture(capture, error)
      throw error
    }
  }

  private readCaptureLevel(capture: Capture): AudioLevel | null {
    if (capture.context?.state !== 'running' || !capture.analyser || !capture.samples) return null
    return readLevel(capture.analyser, capture.samples)
  }

  private updateMeter(capture: Capture, take: Take | null): void {
    if (!this.checkStream(capture)) return
    let level: AudioLevel | null
    try {
      level = this.readCaptureLevel(capture)
    } catch {
      this.failCapture(capture, new CaptureError('capture-failed', '音量分析中断，请重新开启麦克风。'))
      return
    }
    const vad = take?.activity.update(performance.now() - take.startedClock, level) ?? null
    this.publish({ level, vad })
  }

  private checkStream(capture: Capture): boolean {
    if (this.capture !== capture) return false
    if (liveAudio(capture.stream)) return true
    this.failCapture(capture, streamEnded())
    return false
  }

  private failCapture(capture: Capture, error: CaptureError): void {
    if (this.take?.capture === capture) {
      this.stopTake(this.take, error)
      return
    }
    const permission = error.code === 'permission-denied' ? 'denied'
      : error.code === 'unsupported' || error.code === 'insecure-context' ? 'unsupported'
        : capture.stream ? 'granted' : this.snapshot.permission
    this.releaseCapture(capture)
    this.publish({ status: 'error', permission, level: null, vad: null, error })
  }

  private readonly onPageHide = (): void => {
    if (this.take && !this.take.stopped) this.stopTake(this.take, streamEnded())
    if (this.capture) {
      this.releaseCapture(this.capture)
      this.publish({ status: 'idle', level: null, vad: null, error: null })
    }
  }

  private releaseCapture(capture: Capture): void {
    if (capture.abort.signal.aborted) return
    capture.abort.abort()
    if (this.capture === capture) this.capture = null
    globalThis.window?.removeEventListener('pagehide', this.onPageHide)
    clearInterval(capture.meter)
    const { stream, source, context, onTrackEnded } = capture
    if (onTrackEnded) {
      stream?.getAudioTracks().forEach(track => track.removeEventListener('ended', onTrackEnded))
    }
    stopTracks(stream)
    source?.disconnect()
    if (context && context.state !== 'closed') void context.close().catch(() => {})
    capture.stream = undefined
    capture.source = undefined
    capture.context = undefined
    capture.analyser = undefined
    capture.samples = undefined
    capture.onTrackEnded = undefined
  }

  private startTake(capture: Capture, stream: MediaStream): Take {
    const recorder = startNativeRecorder(stream)
    let resolve!: Take['resolve']
    const result = new Promise<RecordingResult>(fulfill => { resolve = fulfill })
    const take: Take = {
      capture,
      recorder,
      result,
      resolve,
      startedAt: Date.now(),
      startedClock: performance.now(),
      activity: new VoiceActivity(),
      chunks: [],
      mimeType: recorder.mimeType,
      collected: false,
      finished: false,
    }
    recorder.ondataavailable = ({ data }) => {
      if (data.size > 0) take.chunks.push(data)
    }
    recorder.onerror = () => {
      const lostDevice = !capture.abort.signal.aborted && !liveAudio(capture.stream)
      const error = lostDevice ? streamEnded()
        : new CaptureError('recorder-failed', '浏览器录音中断，已尝试保留可用的录音。')
      this.stopTake(take, error)
    }
    recorder.onstop = () => this.finishTake(take)
    this.take = take
    return take
  }

  private stopTake(take: Take, error?: CaptureError): void {
    if (take.finished) return
    take.error ??= error
    if (take.stopped) return

    let level = this.snapshot.level
    try {
      level = this.readCaptureLevel(take.capture)
    } catch {
      level = null
    }
    take.stopped = {
      endedAt: Math.max(Date.now(), take.startedAt),
      vad: take.activity.update(performance.now() - take.startedClock, level),
    }
    take.mimeType = take.recorder.mimeType || take.mimeType
    take.stopTimeout = setTimeout(() => {
      take.error ??= new CaptureError('recorder-failed', '等待浏览器保存录音超时。')
      this.finishTake(take)
    }, RECORDER_STOP_TIMEOUT_MS)
    try {
      if (take.recorder.state !== 'inactive') take.recorder.stop()
    } catch {
      take.error ??= new CaptureError('recorder-failed', '无法正常结束录音，已尝试保留可用的录音。')
    } finally {
      this.releaseCapture(take.capture)
    }
    if (!take.finished) this.publish({ status: 'stopping', level: null, vad: take.stopped.vad })
  }

  private finishTake(take: Take): void {
    if (take.finished) return
    if (!take.stopped) this.stopTake(take, streamEnded())
    const stopped = take.stopped!
    take.finished = true
    clearTimeout(take.stopTimeout)
    take.recorder.ondataavailable = null
    take.recorder.onerror = null
    take.recorder.onstop = null
    const blob = recordingBlob(take)
    take.chunks.length = 0
    if (!blob) take.error ??= new CaptureError('recorder-failed', '没有生成可播放的录音。请重新录制本题。')
    take.resolve({ ...stopped, blob, startedAt: take.startedAt, interrupted: Boolean(take.error) })
    this.publish({
      status: take.error ? 'error' : 'idle',
      level: null,
      vad: stopped.vad,
      error: take.error ?? null,
    })
  }
}

export const createAudioRecorder: CreateAudioRecorder = () => new BrowserAudioRecorder()
