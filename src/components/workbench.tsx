import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { QUESTION_ORDER } from '../types/psc'
import type { QuestionKind } from '../types/psc'

export const QUESTION_INFO = {
  monosyllables: { title: '读单音节字词', short: '单音节', number: '第一题', icon: '字', format: '100 个单字' },
  multisyllables: { title: '读多音节词语', short: '多音节', number: '第二题', icon: '词', format: '100 个音节' },
  passages: { title: '朗读短文', short: '朗读', number: '第三题', icon: '读', format: '400 字参考线' },
  topics: { title: '命题说话', short: '说话', number: '第四题', icon: '说', format: '话题二选一' },
} satisfies Record<QuestionKind, Record<string, string>>

export function clockTime(seconds: number) {
  const whole = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0))
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
}

export function timeLabel(seconds: number) {
  return `${Math.max(0, seconds).toFixed(1)} 秒`
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export function dateLabel(timestamp: number) {
  return dateFormat.format(timestamp)
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

type QueryResult<Value> =
  | { status: 'loading' }
  | { status: 'ready'; data: Value }
  | { status: 'error'; message: string }

export function useLocalQuery<Value>(load: () => Promise<Value>) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<QueryResult<Value>>({ status: 'loading' })
  const reload = useCallback(() => setRevision((previous) => previous + 1), [])

  useEffect(() => {
    let active = true
    setResult({ status: 'loading' })
    queueMicrotask(async () => {
      if (!active) return
      try {
        const data = await load()
        if (active) setResult({ status: 'ready', data })
      } catch (error) {
        if (active) setResult({ status: 'error', message: errorMessage(error, '无法读取本地数据。') })
      }
    })
    return () => {
      active = false
    }
  }, [load, revision])

  return { result, reload }
}

export function PageHeading({ title, description, action }: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </header>
  )
}

export function EmptyState({ title, children, action }: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function QueryNotice({ error, title, retry }: { error?: string; title: string; retry?: () => void }) {
  if (!error) return <p className="wait-state" role="status">{title}</p>
  return (
    <div className="notice notice-error" role="alert">
      <div><strong>{title}</strong><p>{error}</p></div>
      {retry && <button className="button button-secondary" type="button" onClick={retry}>重试</button>}
    </div>
  )
}

export function StageProgress({ step }: { step: number }) {
  const labels = ['麦克风试音', ...QUESTION_ORDER.map((kind) => QUESTION_INFO[kind].short)]
  return (
    <ol className="stage-progress" aria-label="考试进度">
      {labels.map((label, index) => (
        <li key={label} aria-current={index === step ? 'step' : undefined} data-complete={index < step}>
          <span aria-hidden="true" />
          {label}
        </li>
      ))}
    </ol>
  )
}
