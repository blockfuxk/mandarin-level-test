import { useCallback } from 'react'
import { EmptyState, PageHeading, QUESTION_INFO, QueryNotice, clockTime, dateLabel, useLocalQuery } from '../components/workbench'
import type { PageProps } from '../types/contracts'
import { EXAM_RULES, QUESTION_ORDER } from '../types/psc'
import type { PracticeSession } from '../types/psc'

const waveform = [16, 22, 12, 28, 36, 24, 48, 62, 39, 21, 44, 67, 91, 58, 35, 53, 76, 100, 71, 39, 27, 51, 70, 44, 31, 18, 32, 45, 23, 15, 21, 10, 15]
const examMinutes = QUESTION_ORDER.reduce((total, kind) => total + EXAM_RULES.durationSeconds[kind], 0) / 60
const sessionStatus = {
  completed: '已完成',
  abandoned: '已提前退出',
  'in-progress': '未收卷',
} satisfies Record<PracticeSession['status'], string>

function HistoryEstimate({ session, services }: Pick<PageProps, 'services'> & { session: PracticeSession }) {
  const load = useCallback(async () => {
    if (!services.estimateExamScore) return
    return services.estimateExamScore(session, await services.db.listAttempts(session.id))
  }, [services, session])
  const { result } = useLocalQuery(load)
  if (result.status !== 'ready' || !result.data || result.data.status !== 'scored') return null
  return <span className="history-estimate">训练估分 {result.data.total} 分 · 参考等级 {result.data.grade}</span>
}

export function HomePage({ navigate, services }: PageProps) {
  const loadSessions = useCallback(() => services.db.listSessions(), [services.db])
  const { result, reload } = useLocalQuery(loadSessions)

  return (
    <>
      <PageHeading title="练习工作台" description="完成模拟机考，或挑一项发音难点集中练习。" />
      <section className="home-hero" aria-labelledby="hero-heading">
        <div className="hero-copy">
          <p className="hero-label">四道题 · 作答 {examMinutes} 分钟</p>
          <h2 id="hero-heading">普通话水平<br className="hero-break" />测试模拟</h2>
          <p>从麦克风试音开始，按机考流程逐题作答。</p>
          <button className="button button-hero" type="button" onClick={() => navigate({ page: 'exam' })}>
            进入全真模拟 <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="hero-wave" aria-hidden="true">
          {waveform.map((height, index) => <span key={index} style={{ height: `${height}%` }} />)}
        </div>
      </section>

      <section className="work-section" aria-labelledby="practice-heading">
        <h2 id="practice-heading" className="section-title">专项练习</h2>
        <div className="shortcut-grid">
          {QUESTION_ORDER.map((kind) => (
            <button key={kind} className="shortcut-card" type="button" onClick={() => navigate({ page: 'practice', request: { kind } })}>
              <span className="kind-icon" data-kind={kind} aria-hidden="true">{QUESTION_INFO[kind].icon}</span>
              <span className="shortcut-title">{QUESTION_INFO[kind].title}</span>
              <span className="shortcut-meta">
                {kind === 'topics' ? '话题提纲' : QUESTION_INFO[kind].format} · {clockTime(EXAM_RULES.durationSeconds[kind])}
              </span>
              <span className="shortcut-arrow" aria-hidden="true">↗</span>
            </button>
          ))}
        </div>
      </section>

      <section className="work-section" aria-labelledby="records-heading">
        <h2 id="records-heading" className="section-title">练习记录</h2>
        {result.status === 'loading' && <QueryNotice title="正在读取本地练习记录…" />}
        {result.status === 'error' && <QueryNotice title="练习记录读取失败" error={result.message} retry={reload} />}
        {result.status === 'ready' && (result.data.length === 0 ? (
          <EmptyState title="还没有练习记录">录音保存后，可在这里逐题回放和标记错题。</EmptyState>
        ) : (
          <ul className="record-list surface">
            {result.data.map((session) => (
              <li key={session.id} className="record-row">
                <div>
                  <strong>{session.mode === 'exam' ? '全真模拟' : '专项练习'}</strong>
                  {session.mode === 'exam' && session.status === 'completed' && (
                    <HistoryEstimate session={session} services={services} />
                  )}
                  <p>{dateLabel(session.startedAt)}</p>
                </div>
                <span className="record-status">{sessionStatus[session.status]}</span>
                <button
                  className="button button-secondary"
                  type="button"
                  aria-label={`复盘 ${dateLabel(session.startedAt)} 的${session.mode === 'exam' ? '全真模拟' : '专项练习'}`}
                  onClick={() => navigate({ page: 'review', sessionId: session.id })}
                >查看复盘 <span aria-hidden="true">→</span></button>
              </li>
            ))}
          </ul>
        ))}
      </section>
    </>
  )
}
