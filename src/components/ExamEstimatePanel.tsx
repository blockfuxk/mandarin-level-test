import { EXAM_MAX_SCORES } from '../types/psc'
import type { ExamEstimate } from '../types/psc'
import { QUESTION_INFO } from './workbench'

export function ExamEstimatePanel({ estimate, reviewedCount }: { estimate?: ExamEstimate; reviewedCount?: number }) {
  if (!estimate || estimate.status === 'unavailable') {
    return (
      <section className="surface exam-estimate" aria-labelledby="estimate-title">
        <h2 id="estimate-title">本场暂无法估分</h2>
        <p className="field-help">{estimate?.reason ?? '本地估分服务尚未就绪，可继续逐题复盘。'}</p>
      </section>
    )
  }

  return (
    <section className="surface exam-estimate" aria-labelledby="estimate-title">
      <div className="estimate-content">
        <div className="estimate-main" aria-live="polite" aria-atomic="true">
          <div>
            <h2 id="estimate-title">模拟总分</h2>
            <p><strong>{estimate.total}</strong> / 100</p>
          </div>
          <div>
            <p>参考等级</p>
            <strong>{estimate.grade}</strong>
            <span>置信度 · {estimate.confidence === 'medium' ? '中等' : '低'}</span>
          </div>
        </div>
        <dl className="estimate-sections" aria-label="四题分项分">
          {estimate.sections.map(({ kind, score }) => (
            <div key={kind}>
              <dt>{QUESTION_INFO[kind].title}</dt>
              <dd>
                <strong>{score}</strong> / {EXAM_MAX_SCORES[kind]}
                <progress aria-hidden="true" value={score} max={EXAM_MAX_SCORES[kind]} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="estimate-notes">
        <div className="field-help">
          {reviewedCount !== undefined && (
            <p className="estimate-reviewed">
              <strong>已核对 {reviewedCount} / 3 题</strong>
              {reviewedCount < 3 ? '回听并标出错项后，逐题勾选「我已核对本题」即可更新估分，无需 AI。' : '前三题已按手动标错估分，可逐题撤回核对。'}
            </p>
          )}
          {reviewedCount !== 3 && <p>前三题中，未核对且无转写的题目仅按发声和停顿估算未标错部分，估分偏保守。</p>}
          <p>第四题只计有效发声时长和长停顿。系统未做声学发音评测，估分和参考等级仅供练习。</p>
        </div>
        <details className="transcript">
          <summary>查看四题估分依据</summary>
          <dl className="feedback-list">
            {estimate.sections.map(({ kind, explanation }) => (
              <div key={kind}>
                <dt>{QUESTION_INFO[kind].number} · {QUESTION_INFO[kind].title}</dt>
                <dd>{explanation}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </section>
  )
}
