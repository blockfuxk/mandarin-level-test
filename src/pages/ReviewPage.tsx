import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { AnalysisPanel } from '../components/AnalysisPanel'
import { ExamEstimatePanel } from '../components/ExamEstimatePanel'
import { RecordingPlayer } from '../components/RecordingPlayer'
import { ReviewItemList, ReviewQuestion } from '../components/ReviewItems'
import type { ReviewGroup } from '../components/ReviewItems'
import { VadSummary } from '../components/audioUI'
import { reviewItem, useReviewPlayback } from '../components/useReviewPlayback'
import type { ReviewItem } from '../components/useReviewPlayback'
import { EmptyState, PageHeading, QUESTION_INFO, QueryNotice, dateLabel, errorMessage, timeLabel, useLocalQuery } from '../components/workbench'
import type { PageProps, ReviewPageProps } from '../types/contracts'
import { EXAM_RULES } from '../types/psc'
import type {
  AiAnalysis,
  PracticeSession,
  QuestionAttempt,
  WordQuestionKind,
  WrongAnswerEntry,
} from '../types/psc'

const endLabels = { timer: '计时结束', manual: '手动结束', interrupted: '录音中断' }

function reviewItems(attempt: QuestionAttempt, indices: number[]): ReviewItem[] {
  return indices.flatMap((index) => {
    const target = reviewItem(attempt, index)
    return target ? [target] : []
  })
}

function buildWrongAnswers(
  groups: ReviewGroup[],
  sessionId: string,
  kind: WordQuestionKind,
): WrongAnswerEntry[] {
  const entries = new Map<string, WrongAnswerEntry>()
  for (const { attempt, marked } of groups) {
    if (attempt.question.kind !== kind) continue
    for (const { item, index } of marked) {
      const key = JSON.stringify([item.text, item.pinyin])
      const source: WrongAnswerEntry['sources'][number] = {
        sessionId,
        attemptId: attempt.id,
        questionKind: kind,
        itemIndex: index,
        markedAt: attempt.endedAt,
      }
      const previous = entries.get(key)
      if (previous) {
        previous.sources.push(source)
      } else {
        entries.set(key, {
          id: `review-${attempt.id}-${index}`,
          text: item.text,
          pinyin: [...item.pinyin],
          tags: [...item.tags],
          sources: [source],
        })
      }
    }
  }
  return [...entries.values()]
}

function ReviewAttempt({ onAnalysis, ...props }: ComponentProps<typeof ReviewQuestion> & {
  onAnalysis: (analysis: AiAnalysis) => Promise<void>
}) {
  const { services, navigate, group, playback } = props
  const { attempt } = group
  const speaking = attempt.question.kind === 'topics'
  const loadRecording = useCallback(
    () => attempt.hasRecording ? services.db.getRecording(attempt.id) : Promise.resolve(null),
    [attempt.hasRecording, attempt.id, services.db],
  )
  const { result, reload } = useLocalQuery(loadRecording)
  const blob = result.status === 'ready' ? result.data : null
  const shortfall = EXAM_RULES.durationSeconds.topics - attempt.vad.voicedSeconds
  const capturedSeconds = attempt.vad.totalSeconds || Math.max(0, (attempt.endedAt - attempt.startedAt) / 1000)

  return (
    <div className="review-stack">
      <section className="surface review-panel">
        <div className="panel-heading">
          <h2>本题录音</h2><span className="tag">{endLabels[attempt.endReason]}</span>
        </div>
        {result.status === 'loading' && <QueryNotice title="正在读取录音…" />}
        {result.status === 'error' && <QueryNotice title="无法读取本地录音" error={result.message} retry={reload} />}
        {result.status === 'ready' && (blob
          ? <RecordingPlayer blob={blob} capturedSeconds={capturedSeconds} audio={playback.recording} onPlayback={playback.stop} />
          : <p className="field-help">本题没有可回放的录音。</p>)}
        <VadSummary vad={attempt.vad} />
        {speaking && shortfall > 0 && (
          <p className="shortfall" data-warning="true">有效发声缺时 {timeLabel(shortfall)}，以 180 秒为参考。</p>
        )}
      </section>

      <ReviewQuestion {...props} />
      <AnalysisPanel services={services} navigate={navigate} attempt={attempt} blob={blob} onSave={onAnalysis} />
    </div>
  )
}

function ReviewedSession({ session, initialAttempts, ...props }: PageProps & {
  session: PracticeSession
  initialAttempts: QuestionAttempt[]
}) {
  const { navigate, services } = props
  const [attempts, setAttempts] = useState(initialAttempts)
  const [selectedId, setSelectedId] = useState(initialAttempts[0]?.id)
  const [pending, setPending] = useState<{ attemptId: string; index: number }[]>([])
  const [markErrors, setMarkErrors] = useState<Record<string, string>>({})
  const [reviewWrites, setReviewWrites] = useState<Record<string, { pending: boolean; error?: string }>>({})
  const [destination, setDestination] = useState<{ id: string } | null>(null)
  const locks = useRef(new Set<string>())
  const playback = useReviewPlayback(services.createPronunciationPlayer)
  const estimate = useMemo(() => session.mode === 'exam'
    ? services.estimateExamScore?.(session, attempts)
    : undefined, [attempts, session, services.estimateExamScore])
  const groups = useMemo<ReviewGroup[]>(() => attempts.map((attempt) => {
    const { analysis, question, markedItemIndices } = attempt
    const differences = analysis && analysis.kind === question.kind && analysis.kind !== 'topics'
      ? analysis.diff.filter((part) => part.kind !== 'equal').length
      : 0
    const suspected = differences && !attempt.readingReviewed ? services.getSuspectedItemIndices?.(attempt) ?? [] : []
    return {
      attempt,
      marked: reviewItems(attempt, markedItemIndices),
      suspected: reviewItems(attempt, suspected.filter((index) => !markedItemIndices.includes(index))),
      differences,
    }
  }), [attempts, services.getSuspectedItemIndices])
  const selected = groups.find(({ attempt }) => attempt.id === selectedId)
  const resultGroups = groups.filter(({ marked, differences }) => marked.length || differences)
  const totalMarked = groups.reduce((total, group) => total + group.marked.length, 0)
  const totalSuspected = groups.reduce((total, group) => total + group.suspected.length, 0)
  const reviewedCount = groups.filter(({ attempt }) => attempt.question.kind !== 'topics' && attempt.readingReviewed).length
  const retrySingles = useMemo(
    () => buildWrongAnswers(groups, session.id, 'monosyllables'),
    [groups, session.id],
  )
  const retryMultis = useMemo(
    () => buildWrongAnswers(groups, session.id, 'multisyllables'),
    [groups, session.id],
  )

  useLayoutEffect(() => {
    if (!destination) return
    const element = document.getElementById(destination.id)
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [destination])

  function updateAttempt(id: string, update: (attempt: QuestionAttempt) => QuestionAttempt) {
    setAttempts((current) => current.map((attempt) => attempt.id === id ? update(attempt) : attempt))
  }

  function chooseQuestion(attemptId: string) {
    if (attemptId === selectedId) return
    playback.select(null)
    playback.recording.current?.pause()
    setSelectedId(attemptId)
  }

  function locate(target: ReviewItem) {
    chooseQuestion(target.attemptId)
    playback.select(target)
    setDestination({ id: `review-item-${target.index}` })
  }

  function listen(target: ReviewItem) {
    chooseQuestion(target.attemptId)
    playback.play(target)
  }

  function showAnalysis(attemptId: string) {
    chooseQuestion(attemptId)
    setDestination({ id: 'review-analysis' })
  }

  function retry(kind: WordQuestionKind, wrongAnswers: WrongAnswerEntry[]) {
    navigate({ page: 'practice', request: { kind, wrongAnswers } })
  }

  async function setReviewed(attempt: QuestionAttempt, reviewed: boolean) {
    const { id, question } = attempt
    const key = `${id}:review`
    if (question.kind === 'topics' || !services.db.setReadingReviewed || locks.current.has(key)) return
    locks.current.add(key)
    setReviewWrites((current) => ({ ...current, [id]: { pending: true } }))
    try {
      await services.db.setReadingReviewed(id, reviewed)
      updateAttempt(id, (current) => ({ ...current, readingReviewed: reviewed }))
      setReviewWrites((current) => ({ ...current, [id]: { pending: false } }))
    } catch (error) {
      const message = errorMessage(error, '请重试。')
      setReviewWrites((current) => ({ ...current, [id]: { pending: false, error: `核对状态未保存。${message}` } }))
    } finally {
      locks.current.delete(key)
    }
  }

  async function toggle(attempt: QuestionAttempt, index: number) {
    const key = `${attempt.id}:${index}`
    if (locks.current.has(key)) return
    locks.current.add(key)
    const marked = !attempt.markedItemIndices.includes(index)
    const operation = { attemptId: attempt.id, index }

    function updateMark(next: boolean) {
      updateAttempt(attempt.id, (current) => ({
        ...current,
        markedItemIndices: next
          ? Array.from(new Set([...current.markedItemIndices, index]))
          : current.markedItemIndices.filter((value) => value !== index),
      }))
    }

    setPending((current) => [...current, operation])
    setMarkErrors((current) => ({ ...current, [attempt.id]: '' }))
    updateMark(marked)
    try {
      await services.db.setMarked(attempt.id, index, marked)
    } catch (error) {
      updateMark(!marked)
      setMarkErrors((current) => ({ ...current, [attempt.id]: errorMessage(error, '错题本写入失败，请重试。') }))
    } finally {
      locks.current.delete(key)
      setPending((current) => current.filter((item) => item !== operation))
    }
  }

  async function saveAnalysis(attemptId: string, analysis: AiAnalysis) {
    await services.db.saveAnalysis(attemptId, analysis)
    updateAttempt(attemptId, (current) => current.analysis && current.analysis.createdAt > analysis.createdAt
      ? current
      : { ...current, analysis })
  }

  return (
    <>
      <PageHeading
        title="逐题复盘"
        description={`${session.mode === 'exam' ? '全真模拟' : '专项练习'} · ${dateLabel(session.startedAt)}`}
        action={<button className="button button-secondary" type="button" onClick={() => navigate({ page: 'home' })}>返回工作台</button>}
      />
      {session.mode === 'exam' && (
        <ExamEstimatePanel estimate={estimate} reviewedCount={services.db.setReadingReviewed ? reviewedCount : undefined} />
      )}
      {attempts.some((attempt) => attempt.question.kind !== 'topics') && (
      <section className="surface review-summary" aria-labelledby="review-diagnosis-heading">
        <div className="review-summary-head">
          <h2 id="review-diagnosis-heading">错项诊断</h2>
          <div className="chips" aria-live="polite">
            <span className="tag">已保存 {attempts.length} 题</span>
            <span className="tag" data-marked={totalMarked > 0 || undefined}>已标错 {totalMarked} 项</span>
            {totalSuspected > 0 && <span className="tag diff-substituted">AI 待核对 {totalSuspected} 项</span>}
          </div>
        </div>
        <p className="field-help">{totalMarked || totalSuspected
          ? '点字词听示范，点「定位」回到原文。只有手动标错的字词会加入错题本。'
          : '尚无已确认错项。回放录音后，点题面字词听示范，再选「标为错题」。'}</p>
        {resultGroups.map(({ attempt, marked, suspected, differences }) => (
          <section className="review-result-group" key={attempt.id}>
            <div className="review-result-head">
              <h3>{QUESTION_INFO[attempt.question.kind].title}</h3>
              {differences > 0 && (
                <button className="text-button" type="button" onClick={() => showAnalysis(attempt.id)}>
                  AI 转写差异 · {differences} 处 →
                </button>
              )}
            </div>
            {!!marked.length && (
              <div className="review-item-row">
                <strong>已标错</strong>
                <ReviewItemList items={marked} sample={playback.sample} onListen={listen} onLocate={locate} />
              </div>
            )}
            {!!suspected.length && (
              <div className="review-item-row" data-suspected="true">
                <strong>AI 待核对</strong>
                <ReviewItemList items={suspected} sample={playback.sample} onListen={listen} onLocate={locate} suspected />
              </div>
            )}
          </section>
        ))}
        {(retrySingles.length > 0 || retryMultis.length > 0) && (
          <div className="review-retry">
            <div className="button-group">
              {retrySingles.length > 0 && (
                <button className="button button-secondary" type="button" onClick={() => retry('monosyllables', retrySingles)}>
                  重练本轮错词 · 单音节 {retrySingles.length} 项
                </button>
              )}
              {retryMultis.length > 0 && (
                <button className="button button-primary" type="button" onClick={() => retry('multisyllables', retryMultis)}>
                  重练本轮错词 · 多音节 {retryMultis.length} 项
                </button>
              )}
            </div>
          </div>
        )}
      </section>
      )}
      {selected ? (
        <>
          <nav className="review-nav" aria-label="复盘题目">
            {attempts.map((attempt) => (
              <button
                key={attempt.id}
                className="kind-option"
                type="button"
                aria-current={selectedId === attempt.id ? 'step' : undefined}
                onClick={() => chooseQuestion(attempt.id)}
              >
                <span className="kind-icon" data-kind={attempt.question.kind} aria-hidden="true">{QUESTION_INFO[attempt.question.kind].icon}</span>
                <strong>{QUESTION_INFO[attempt.question.kind].title}</strong>
                {attempt.question.kind !== 'topics' && attempt.readingReviewed && (
                  <span className="text-success" aria-label="已核对" title="已核对">✓</span>
                )}
              </button>
            ))}
          </nav>
          <ReviewAttempt
            {...props}
            key={selectedId}
            group={selected}
            playback={playback}
            pending={new Set(pending.filter((item) => item.attemptId === selectedId).map((item) => item.index))}
            markError={markErrors[selectedId]}
            reviewWrite={reviewWrites[selectedId]}
            onReview={(reviewed) => void setReviewed(selected.attempt, reviewed)}
            onMark={(index) => void toggle(selected.attempt, index)}
            onLocate={locate}
            onAnalysis={(analysis) => saveAnalysis(selectedId, analysis)}
          />
        </>
      ) : <EmptyState title="这次练习还没有保存题目">完成一题并保存录音后，即可在此复盘。</EmptyState>}
    </>
  )
}

function ReviewSession({ sessionId, ...props }: ReviewPageProps) {
  const { services, navigate } = props
  const loadSession = useCallback(async () => {
    const [session, attempts] = await Promise.all([services.db.getSession(sessionId), services.db.listAttempts(sessionId)])
    return { session, attempts }
  }, [services.db, sessionId])
  const { result, reload } = useLocalQuery(loadSession)

  if (result.status === 'ready' && result.data.session) {
    return <ReviewedSession {...props} session={result.data.session} initialAttempts={result.data.attempts} />
  }
  return (
    <>
      <PageHeading title="逐题复盘" action={<button className="button button-secondary" type="button" onClick={() => navigate({ page: 'home' })}>返回工作台</button>} />
      {result.status === 'loading' && <QueryNotice title="正在读取练习记录…" />}
      {result.status === 'error' && <QueryNotice title="无法读取练习记录" error={result.message} retry={reload} />}
      {result.status === 'ready' && <EmptyState title="找不到这次练习记录">可返回工作台选择当前浏览器保存的记录。</EmptyState>}
    </>
  )
}

export function ReviewPage(props: ReviewPageProps) {
  return <ReviewSession key={props.sessionId} {...props} />
}
