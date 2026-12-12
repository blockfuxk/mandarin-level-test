import { useCallback, useState } from 'react'
import type { FormEvent } from 'react'
import { RecordingRun } from '../components/RecordingRun'
import { PageHeading, QUESTION_INFO, QueryNotice, clockTime, errorMessage, useLocalQuery } from '../components/workbench'
import type { PracticePageProps } from '../types/contracts'
import { DIFFICULTY_TAG_LABELS, EXAM_RULES, QUESTION_ORDER } from '../types/psc'
import type { DifficultyTag, PracticeRequest, QuestionBank, QuestionKind, QuestionSnapshot, Topic, TopicQuestion } from '../types/psc'

const difficulties = Object.entries(DIFFICULTY_TAG_LABELS) as [DifficultyTag, string][]

function TopicOutline({ topic, onBack, onStart }: {
  topic: Topic
  onBack: () => void
  onStart: (question: TopicQuestion) => void
}) {
  const [enabled, setEnabled] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const outline = enabled ? input.split(/[\n,，、;；]+/u).map((keyword) => keyword.trim()).filter(Boolean) : []
    if (enabled && (outline.length < 3 || outline.length > 5)) {
      setError('请填写 3–5 个关键词，每行一个，或用逗号分开。')
      return
    }
    onStart({ kind: 'topics', topic, outline })
  }

  return (
    <form className="surface setup-panel" onSubmit={submit}>
      <h2>{topic.title}</h2>
      <label className="check-label">
        <input type="checkbox" checked={enabled} onChange={(event) => { setEnabled(event.target.checked); setError('') }} />
        <span>使用关键词提纲卡片</span>
      </label>
      {topic.exampleOutline.length > 0 && (
        <details className="example-outline">
          <summary>查看示例提纲</summary>
          <ul>{topic.exampleOutline.map((keyword, index) => <li key={index}>{keyword}</li>)}</ul>
        </details>
      )}
      {enabled && <label className="field">
        <span>提纲关键词</span>
        <textarea
          rows={5}
          value={input}
          aria-invalid={Boolean(error)}
          aria-describedby="outline-help"
          onChange={(event) => { setInput(event.target.value); setError('') }}
        />
        <small id="outline-help">填写 3–5 个关键词，每行一个，或用逗号分开。录音时只展示这些关键词。</small>
      </label>}
      {error && <p className="text-error" role="alert">{error}</p>}
      <div className="button-group">
        <button className="button button-secondary" type="button" onClick={onBack}>返回选题</button>
        <button className="button button-primary" type="submit">开始录音</button>
      </div>
    </form>
  )
}

function PracticeSetup({ bank, request, services, navigate }: PracticePageProps & { bank: QuestionBank }) {
  const [kind, setKind] = useState<QuestionKind>(request?.kind ?? 'monosyllables')
  const wordRequest = request?.kind === 'monosyllables' || request?.kind === 'multisyllables' ? request : undefined
  const [tags, setTags] = useState<DifficultyTag[]>(() => [...(wordRequest?.tags ?? [])])
  const [fromWrongBook, setFromWrongBook] = useState(Boolean(wordRequest?.wrongAnswers))
  const [passageId, setPassageId] = useState(request?.kind === 'passages' ? request.passageId ?? '' : '')
  const [topicId, setTopicId] = useState(request?.kind === 'topics' ? request.topicId ?? '' : '')
  const [topic, setTopic] = useState<Topic | null>(null)
  const [question, setQuestion] = useState<QuestionSnapshot | null>(null)
  const [problem, setProblem] = useState('')
  const wordKind = kind === 'monosyllables' || kind === 'multisyllables'
  const wrongAnswers = fromWrongBook && wordRequest?.kind === kind ? wordRequest.wrongAnswers : undefined

  function chooseKind(next: QuestionKind) {
    if (next === kind) return
    setKind(next)
    setTags([])
    setFromWrongBook(false)
    setProblem('')
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const selection: PracticeRequest = kind === 'passages' ? { kind, passageId: passageId || undefined }
      : kind === 'topics' ? { kind, topicId: topicId || undefined }
        : { kind, tags, wrongAnswers }
    try {
      const next = services.bank.createPractice(bank, selection)
      if (!next) {
        setProblem('没有符合当前条件的题目。请调整筛选或选择其他题型。')
        return
      }
      setProblem('')
      if (next.kind === 'topics') setTopic(next.choices[0])
      else setQuestion(next)
    } catch (error) {
      setProblem(errorMessage(error, '无法创建专项练习。'))
    }
  }

  if (question) {
    return (
      <>
        <div className="practice-run-nav">
          <button className="text-button" type="button" onClick={() => setQuestion(null)}>← 返回练习设置</button>
        </div>
        <RecordingRun plan={{ mode: 'practice', question }} services={services} navigate={navigate} />
      </>
    )
  }

  return (
    <>
      <PageHeading title="专项练习" description="选择题型和训练内容，录音后逐题复盘。" />
      {topic ? (
        <TopicOutline topic={topic} onBack={() => setTopic(null)} onStart={setQuestion} />
      ) : (
        <>
          <div className="kind-picker" role="group" aria-label="练习题型">
            {QUESTION_ORDER.map((entry) => (
              <button key={entry} className="kind-option" type="button" aria-pressed={kind === entry} onClick={() => chooseKind(entry)}>
                <span className="kind-icon" data-kind={entry} aria-hidden="true">{QUESTION_INFO[entry].icon}</span>
                <strong>{QUESTION_INFO[entry].title}</strong>
              </button>
            ))}
          </div>
          <form className="surface setup-panel" onSubmit={prepare}>
            <div className="setup-title">
              <h2>{QUESTION_INFO[kind].title}</h2>
              <span>限时 {clockTime(EXAM_RULES.durationSeconds[kind])}</span>
            </div>
            {wrongAnswers && <div className="notice notice-info">
              <p>练习来源为错题本，共 {wrongAnswers.length} 项。</p>
              <button className="text-button" type="button" onClick={() => { setFromWrongBook(false); setProblem('') }}>使用完整题库</button>
            </div>}
            {wordKind && (
              <fieldset className="difficulty-picker">
                <legend>发音难点</legend>
                <div className="chips">
                  <button className="chip" type="button" aria-pressed={tags.length === 0} onClick={() => { setTags([]); setProblem('') }}>全部</button>
                  {difficulties.map(([tag, label]) => (
                    <button key={tag} className="chip" type="button" aria-pressed={tags.includes(tag)} onClick={() => {
                      setTags((selected) => selected.includes(tag) ? selected.filter((item) => item !== tag) : [...selected, tag])
                      setProblem('')
                    }}>{label}</button>
                  ))}
                </div>
                <p className="field-help">可多选，包含任一选中标签即可。开练后可随时切换拼音。</p>
              </fieldset>
            )}
            {kind === 'passages' && (
              <label className="field">
                <span>选择短文</span>
                <select value={passageId} onChange={(event) => { setPassageId(event.target.value); setProblem('') }}>
                  <option value="">随机抽取短文</option>
                  {bank.passages.map((passage) => <option key={passage.id} value={passage.id}>{passage.title}</option>)}
                </select>
              </label>
            )}
            {kind === 'topics' && (
              <label className="field">
                <span>选择话题</span>
                <select value={topicId} onChange={(event) => { setTopicId(event.target.value); setProblem('') }}>
                  <option value="">随机抽取话题</option>
                  {bank.topics.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
                </select>
              </label>
            )}
            {problem && <p className="text-error" role="alert">{problem}</p>}
            <div className="button-group">
              <button className="button button-primary" type="submit">{kind === 'topics' ? '准备话题' : '开始练习'}</button>
            </div>
          </form>
        </>
      )}
    </>
  )
}

export function PracticePage(props: PracticePageProps) {
  const loadBank = useCallback(() => props.services.bank.load(), [props.services.bank])
  const { result, reload } = useLocalQuery(loadBank)
  if (result.status === 'ready') return <PracticeSetup key={JSON.stringify(props.request) ?? ''} {...props} bank={result.data} />

  return (
    <>
      <PageHeading title="专项练习" />
      {result.status === 'loading' ? <QueryNotice title="正在加载题库…" /> : <QueryNotice title="题库读取失败" error={result.message} retry={reload} />}
    </>
  )
}
