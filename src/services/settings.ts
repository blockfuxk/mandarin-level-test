import type { SettingsService } from '../types/contracts'
import type { AiSettings } from '../types/psc'

const STORAGE_KEY = 'psc-practice.settings.v1'

function valueOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function defaults(): AiSettings {
  return {
    baseUrl: valueOrDefault(import.meta.env.VITE_AI_BASE_URL, 'https://api.openai.com/v1'),
    apiKey: '',
    transcriptionModel: valueOrDefault(import.meta.env.VITE_AI_TRANSCRIPTION_MODEL, 'whisper-1'),
    chatModel: valueOrDefault(import.meta.env.VITE_AI_CHAT_MODEL, 'gpt-4o-mini'),
  }
}

export function normalizeAiBaseUrl(input: string): string | null {
  try {
    const url = new URL(input.trim())
    const host = url.hostname.replace(/\.$/u, '')
    const loopback = host === 'localhost' || host.endsWith('.localhost') ||
      /^127(?:\.\d+){3}$/u.test(host) || host === '[::1]'
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
    if (url.username || url.password || url.search || url.hash) return null
    return url.origin + url.pathname.replace(/\/+$/u, '')
  } catch {
    return null
  }
}

function withDefaults(saved: Partial<AiSettings> | null | undefined, fallback: AiSettings): AiSettings {
  return {
    baseUrl: valueOrDefault(saved?.baseUrl, fallback.baseUrl),
    apiKey: valueOrDefault(saved?.apiKey, ''),
    transcriptionModel: valueOrDefault(saved?.transcriptionModel, fallback.transcriptionModel),
    chatModel: valueOrDefault(saved?.chatModel, fallback.chatModel),
  }
}

export const settings: SettingsService = {
  load() {
    const fallback = defaults()
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      const saved = stored ? JSON.parse(stored)?.ai : null
      return { ai: withDefaults(saved, fallback) }
    } catch {
      return { ai: fallback }
    }
  },

  save(value) {
    const ai = withDefaults(value.ai, defaults())
    const baseUrl = normalizeAiBaseUrl(ai.baseUrl)
    if (!baseUrl) throw new Error('接口地址须使用 HTTPS 或本机 HTTP 地址，且不含账号、查询参数或片段。')
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ai: { ...ai, baseUrl } }))
    } catch {
      throw new Error('无法保存本地设置。请检查浏览器的站点存储权限和可用空间。')
    }
  },
}
