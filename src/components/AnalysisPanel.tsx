import { useEffect, useRef, useState } from 'react'
import type { PageProps } from '../types/contracts'
import type { AiAnalysis, AiSettings, QuestionAttempt, ReadingAnalysis, TopicAnalysis } from '../types/psc'
import { dateLabel, errorMessage } from './workbench'

function ReadingResult({ result }: { result: ReadingAnalysis }) {
  const hasDifferences = result.diff.some((part) => part.kind !== 'equal')
  return (
    <>
      {hasDifferences ? (
        <ul className="diff-legend" aria-label="比对标记说明">
          <li className="diff-omitted">疑似漏读</li><li className="diff-added">疑似添字</li><li className="diff-substituted">疑似错读</li>
        </ul>
      ) : <p className="field-help">转写未发现文字差异，仍可回放核对读音。</p>}
      <p className="diff-text" aria-label="朗读与原文比对">
        {result.diff.map((part, index) => {
          if (part.kind === 'equal') return <span key={index}>{part.expected}</span>
          if (part.kind === 'omitted') return <del key={index} className="diff-omitted" title="疑似漏读">{part.expected}</del>
          if (part.kind === 'added') return <ins key={index} className="diff-added" title="疑似添字">{part.actual}</ins>
          return (
            <span key={index} className="diff-substituted" title="疑似错读">
              <del>{part.expected}</del><span aria-hidden="true">→</span><ins>{part.actual}</ins>
            </span>
          )
        })}
      </p>
      <details className="transcript">
        <summary>查看转写全文</summary>
        <p>{result.transcript || '转写文本为空。'}</p>
      </details>
    </>
  )
}

function TopicResult({ result }: { result: TopicAnalysis }) {
  return (
    <>
      <dl className="vad-summary">
        <div><dt>实读汉字</dt><dd>{result.metrics.characterCount} 字</dd></div>
        <div><dt>平均语速</dt><dd>{result.metrics.charactersPerMinute === null
          ? '暂无有效发声' : `${Math.round(result.metrics.charactersPerMinute)} 字／有效发声分钟`}</dd></div>
      </dl>
      <div className="fillers">
        <h3>口头禅频次</h3>
        {result.metrics.fillers.length ? <ul className="chips">
          {result.metrics.fillers.map(({ term, count }) => <li className="tag" key={term}>{term} · {count} 次</li>)}
        </ul> : <p>本次转写未检出常见口头禅。</p>}
      </div>
      {result.feedback ? (
        <dl className="feedback-list">
          <div><dt>表达自然度</dt><dd>{result.feedback.naturalness}</dd></div>
          <div><dt>语法规范</dt><dd>{result.feedback.grammar}</dd></div>
          <div><dt>内容充实度</dt><dd>{result.feedback.content}</dd></div>
        </dl>
      ) : <p className="field-help">本次分析已保存转写和统计，暂无点评。</p>}
      <details className="transcript">
        <summary>查看转写全文</summary>
        <p>{result.transcript || '转写文本为空。'}</p>
      </details>
    </>
  )
}

type Draft = { result: AiAnalysis; notice?: string }
type AnalysisState =
  | { phase: 'idle'; notice?: string }
  | { phase: 'requesting' | 'saving' }
  | { phase: 'failed'; message: string; draft?: Draft }

export function AnalysisPanel({ attempt, blob, navigate, services, onSave }: PageProps & {
  attempt: QuestionAttempt
  blob: Blob | null
  onSave: (analysis: AiAnalysis) => Promise<void>
}) {
  const [state, setState] = useState<AnalysisState>({ phase: 'idle' })
  const active = useRef<AbortController | null>(null)
  const [configuration] = useState<AiSettings | null>(() => {
    try {
      const settings = services.settings.load().ai
      return services.ai.isConfigured(settings) ? settings : null
    } catch {
      return null
    }
  })

  useEffect(() => {
    function abortRequest() {
      active.current?.abort()
      active.current = null
    }
    function hide() {
      active.current?.abort()
    }
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('pagehide', hide)
      abortRequest()
    }
  }, [])

  async function persist(controller: AbortController, draft: Draft) {
    if (active.current !== controller) return
    setState({ phase: 'saving' })
    try {
      await onSave(draft.result)
      if (active.current === controller) setState({ phase: 'idle', notice: draft.notice })
    } catch (error) {
      if (active.current === controller) setState({ phase: 'failed', message: errorMessage(error, '辅助分析保存失败。'), draft })
    }
  }

  async function analyze() {
    if (active.current || !configuration || !blob) return
    const question = attempt.question
    const controller = new AbortController()
    active.current = controller
    setState({ phase: 'requesting' })
    try {
      const transcript = await services.ai.transcribe(blob, configuration, controller.signal)
      controller.signal.throwIfAborted()
      if (active.current !== controller) return
      if (question.kind !== 'topics') {
        const reference = question.kind === 'passages'
          ? services.bank.getScoredPassage(question.passage).text
          : question.items.map((item) => item.text).join('')
        const diff = services.ai.diffPassage(reference, transcript)
        await persist(controller, { result: { kind: question.kind, createdAt: Date.now(), transcript, diff } })
      } else {
        const metrics = services.ai.measureSpeech(transcript, attempt.vad)
        let feedback: TopicAnalysis['feedback'] = null
        let notice: string | undefined
        try {
          feedback = await services.ai.reviewTopic({ topic: question.topic.title, transcript, metrics }, configuration, controller.signal)
        } catch {
          controller.signal.throwIfAborted()
          if (active.current !== controller) return
          notice = '点评请求失败，转写和统计已保存。'
        }
        controller.signal.throwIfAborted()
        await persist(controller, { result: { kind: 'topics', createdAt: Date.now(), transcript, metrics, feedback }, notice })
      }
    } catch (error) {
      if (active.current === controller) {
        setState(controller.signal.aborted
          ? { phase: 'idle', notice: '已取消分析。' }
          : { phase: 'failed', message: errorMessage(error, '辅助分析请求失败。') })
      }
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  async function retrySave(draft: Draft) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    try {
      await persist(controller, draft)
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  function cancel() {
    active.current?.abort()
    active.current = null
    setState({ phase: 'idle', notice: '已取消分析。' })
  }

  return (
    <section className="surface review-panel" id="review-analysis" tabIndex={-1}>
      <div className="panel-heading">
        <div>
          <h2>AI 辅助分析</h2>
          {attempt.analysis && <p>上次分析于 {dateLabel(attempt.analysis.createdAt)}</p>}
        </div>
        {!configuration ? (
          <button className="button button-secondary" type="button" onClick={() => navigate({ page: 'settings' })}>前往设置</button>
        ) : state.phase === 'requesting' ? (
          <button className="button button-secondary" type="button" onClick={cancel}>取消分析</button>
        ) : state.phase === 'failed' && state.draft ? (
          <button className="button button-primary" type="button" onClick={() => { if (state.draft) void retrySave(state.draft) }}>重试保存结果</button>
        ) : (
          <button className="button button-secondary" type="button" disabled={!blob || state.phase === 'saving'} onClick={() => void analyze()}>
            {attempt.analysis ? '重新分析' : '开始辅助分析'}
          </button>
        )}
      </div>
      <div className="field-help">
        {!configuration && <p>可在设置中配置转写接口。离线时仍可回放录音。</p>}
        {configuration && blob && <p>只有主动发起分析，才会将本题录音发送到已配置的接口。</p>}
        {!attempt.hasRecording && !attempt.analysis && <p>本题没有可供分析的录音。</p>}
        {attempt.question.kind !== 'topics' && (
          <p>
            转写仅比对文字，无法判断声调或前后鼻音。
            {attempt.readingReviewed ? '本题已人工核对，转写差异仅供查阅。' : '待核对的字词需手动标错才会加入错题本。'}
          </p>
        )}
      </div>
      {state.phase === 'requesting' && <p className="wait-state" role="status">正在转写和分析录音…</p>}
      {state.phase === 'saving' && <p className="wait-state" role="status">正在保存分析结果…</p>}
      {state.phase === 'failed' && <p className="text-error" role="alert">{state.message}</p>}
      {state.phase === 'idle' && state.notice && <p className="field-help" role="status">{state.notice}</p>}
      {attempt.analysis && attempt.analysis.kind !== 'topics' && <ReadingResult result={attempt.analysis} />}
      {attempt.analysis?.kind === 'topics' && <TopicResult result={attempt.analysis} />}
    </section>
  )
}
