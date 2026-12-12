import type { AudioLevel } from '../types/contracts'
import { EXAM_RULES, type VadStats } from '../types/psc'

export const METER_INTERVAL_MS = 40

const VOICE_START_RMS = 0.015
const VOICE_END_RMS = 0.01
const CLIPPING_PEAK = 0.98
const LONG_PAUSE_MS = EXAM_RULES.longPauseSeconds * 1000
const MAX_METER_GAP_MS = METER_INTERVAL_MS * 3

export function readLevel(
  analyser: AnalyserNode,
  samples: Float32Array<ArrayBuffer>,
): AudioLevel {
  analyser.getFloatTimeDomainData(samples)
  let squaredSum = 0
  let maxSample = 0
  for (const sample of samples) {
    squaredSum += sample * sample
    maxSample = Math.max(maxSample, Math.abs(sample))
  }
  const rms = Math.min(1, Math.sqrt(squaredSum / samples.length))
  const peak = Math.min(1, maxSample)
  const signal = peak >= CLIPPING_PEAK ? 'clipping' : rms < VOICE_START_RMS ? 'quiet' : 'normal'
  return { rms, peak, signal }
}

export class VoiceActivity {
  private elapsedMs = 0
  private voiceMs = 0
  private silenceMs = 0
  private pauses = 0
  private speaking = false

  update(elapsedMs: number, level: AudioLevel | null): VadStats {
    const intervalMs = Math.max(0, elapsedMs - this.elapsedMs)
    this.elapsedMs += intervalMs
    if (!level || intervalMs > MAX_METER_GAP_MS) {
      this.silenceMs = 0
      this.speaking = false
    }

    if (level) {
      const observedMs = intervalMs > MAX_METER_GAP_MS ? METER_INTERVAL_MS : intervalMs
      const threshold = this.speaking ? VOICE_END_RMS : VOICE_START_RMS
      this.speaking = level.rms >= threshold
      if (this.speaking) {
        this.voiceMs += observedMs
        this.silenceMs = 0
      } else {
        const previousSilenceMs = this.silenceMs
        this.silenceMs += observedMs
        if (previousSilenceMs <= LONG_PAUSE_MS && this.silenceMs > LONG_PAUSE_MS) {
          this.pauses += 1
        }
      }
    }

    return {
      totalSeconds: this.elapsedMs / 1000,
      voicedSeconds: Math.min(this.voiceMs, this.elapsedMs) / 1000,
      longPauseCount: this.pauses,
    }
  }
}
