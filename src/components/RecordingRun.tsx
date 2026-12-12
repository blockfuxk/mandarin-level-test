import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useCountdown } from './audioUI'
import { RecordingStep, localId } from './RecordingStep'
import { StageProgress, clockTime } from './workbench'
import type { PageProps, PracticeDatabase } from '../types/contracts'
import { EXAM_RULES } from '../types/psc'
import type { ExamQuestions, PracticeSession, QuestionSnapshot, TopicPrompt, TopicQuestion } from '../types/psc'

type RunPlan = { mode: 'exam'; questions: ExamQuestions } | { mode: 'practice'; question: QuestionSnapshot }

function useSessionStore(db: PracticeDatabase, mode: PracticeSession['mode']) {
  const [session] = useState<PracticeSession>(() => ({
    id: localId(), mode, status: 'in-progress', startedAt: Date.now(), finishedAt: null,
  }))
  const lifecycle = useRef({
    opening: null as Promise<void> | null,
    closing: null as Promise<void> | null,
    completed: false,
    leaving: false,
  })

  const open = useCallback(() => {
    const current = lifecycle.current
    if (!current.opening) {
      const opening = Promise.resolve().then(() => db.saveSession(session))
      current.opening = opening
      void opening.catch(() => {
        if (current.opening === opening) current.opening = null
      })
    }
    return current.opening
  }, [db, session])

  const complete = useCallback(async () => {
    const current = lifecycle.current
    if (current.completed) return
    const closing = Promise.resolve()
      .then(() => db.saveSession({ ...session, status: 'completed', finishedAt: Date.now() }))
      .then(() => { current.completed = true })
    current.closing = closing
    try {
      await closing
    } finally {
      current.closing = null
    }
  }, [db, session])

  useEffect(() => {
    const abandon = () => {
      const current = lifecycle.current
      if (!current.opening || current.completed || current.leaving) return
      current.leaving = true
      const finishedAt = Date.now()
      void current.opening.then(async () => {
        if (current.closing) await current.closing.catch(() => {})
        if (!current.completed) await db.saveSession({ ...session, status: 'abandoned', finishedAt })
      }).catch(() => {})
    }
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) abandon()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      abandon()
    }
  }, [db, session])

  return { sessionId: session.id, open, complete }
}

function ChooseTopic({ prompt, onSelect }: { prompt: TopicPrompt; onSelect: (topic: TopicQuestion) => void }) {
  const [selected, setSelected] = useState('')

  return (
    <form className="surface topic-choice" onSubmit={(event) => {
      event.preventDefault()
      const topic = prompt.choices.find((choice) => choice.id === selected)
      if (topic) onSelect({ kind: 'topics', topic, alternativeTopic: prompt.choices.find((choice) => choice.id !== selected), outline: [] })
    }}>
      <p className="step-kicker">第四题</p>
      <h1>命题说话</h1>
      <p>请选择一个话题。确认后有 10 秒审题，随后自动录音 180 秒。</p>
      <fieldset className="topic-options">
        <legend>选择说话话题</legend>
        {prompt.choices.map((choice) => (
          <label key={choice.id} className="topic-option">
            <input type="radio" name="exam-topic" value={choice.id} checked={selected === choice.id} onChange={() => setSelected(choice.id)} />
            <span>{choice.title}</span>
          </label>
        ))}
      </fieldset>
      <button className="button button-primary" type="submit" disabled={!selected}>确认话题并开始审题</button>
    </form>
  )
}

export function RecordingRun({ plan, services, navigate }: PageProps & { plan: RunPlan }) {
  const [index, setIndex] = useState(0)
  const [topic, setTopic] = useState<TopicQuestion | null>(null)
  const [preparing, setPreparing] = useState<number | null>(null)
  const topicSelected = useRef(false)
  const active = useRef(false)
  const { sessionId, open, complete } = useSessionStore(services.db, plan.mode)
  const entry = plan.mode === 'exam' ? plan.questions[index] : plan.question
  const choices = 'choices' in entry ? entry : null
  const question = 'choices' in entry ? topic : entry
  const hasNext = plan.mode === 'exam' && index < plan.questions.length - 1
  const remaining = useCountdown(preparing, () => setPreparing(null))

  useLayoutEffect(() => {
    if (plan.mode === 'exam') window.scrollTo(0, 0)
  }, [index, plan.mode, topic])

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const onSaved = useCallback(async () => {
    if (hasNext) {
      setIndex((previous) => previous + 1)
    } else {
      await complete()
      if (active.current) navigate({ page: 'review', sessionId })
    }
  }, [complete, hasNext, navigate, sessionId])

  function selectTopic(next: TopicQuestion) {
    if (topicSelected.current) return
    topicSelected.current = true
    setTopic(next)
    setPreparing(Date.now() + EXAM_RULES.topicPreparationSeconds * 1000)
  }

  return (
    <>
      {plan.mode === 'exam' && <StageProgress step={index + 1} />}
      {choices && !topic && <ChooseTopic prompt={choices} onSelect={selectTopic} />}
      {topic && remaining !== null && (
        <section className="surface topic-choice" aria-labelledby="topic-preparation">
          <p className="step-kicker">第四题 · 审题</p>
          <h1 id="topic-preparation">{topic.topic.title}</h1>
          <p role="status">请组织思路，审题结束后自动开始录音。</p>
          <strong className="prep-timer" role="timer" aria-label="剩余审题时间">{clockTime(remaining)}</strong>
        </section>
      )}
      {question && remaining === null && (
        <RecordingStep
          key={index}
          question={question}
          mode={plan.mode}
          sessionId={sessionId}
          services={services}
          openSession={open}
          onSaved={onSaved}
        />
      )}
    </>
  )
}
