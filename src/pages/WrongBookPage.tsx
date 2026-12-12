import { useCallback, useState } from 'react'
import { ListenButton } from '../components/ReviewItems'
import { contextOffset, reviewItem, useReviewPlayback } from '../components/useReviewPlayback'
import type { ReviewItem } from '../components/useReviewPlayback'
import { EmptyState, PageHeading, QueryNotice, useLocalQuery } from '../components/workbench'
import type { PageProps, PracticeDatabase } from '../types/contracts'
import { DIFFICULTY_TAG_LABELS } from '../types/psc'
import type { QuestionAttempt, WordQuestionKind, WrongAnswerEntry } from '../types/psc'

async function loadWrongBook(db: PracticeDatabase) {
  const entries = await db.listWrongAnswers()
  const sessions = new Map<string, Promise<QuestionAttempt[]>>()
  const targets = new Map<string, ReviewItem>()
  await Promise.all(entries.map(async (entry) => {
    if (!contextOffset(entry)) return
    const source = entry.sources.find(item => item.questionKind === 'passages')
    if (!source) return
    const { sessionId, attemptId, itemIndex } = source
    let attempts = sessions.get(sessionId)
    if (!attempts) {
      attempts = db.listAttempts(sessionId).catch(() => [])
      sessions.set(sessionId, attempts)
    }
    const attempt = (await attempts).find(item => item.id === attemptId)
    const target = attempt && reviewItem(attempt, itemIndex)
    if (target?.phrase) targets.set(entry.id, target)
  }))
  return { entries, targets }
}

export function WrongBookPage({ services, navigate }: PageProps) {
  const loadEntries = useCallback(() => loadWrongBook(services.db), [services.db])
  const { result, reload } = useLocalQuery(loadEntries)
  const { play, sample, select } = useReviewPlayback(services.createPronunciationPlayer)
  const [filter, setFilter] = useState<'all' | WordQuestionKind>('all')
  const entries = result.status === 'ready' ? result.data.entries : []
  const singles = entries.filter((entry) => entry.pinyin.length === 1)
  const multis = entries.filter((entry) => entry.pinyin.length > 1)
  const shown = filter === 'monosyllables' ? singles : filter === 'multisyllables' ? multis : entries

  function practice(kind: WordQuestionKind, wrongAnswers: WrongAnswerEntry[]) {
    navigate({ page: 'practice', request: { kind, wrongAnswers } })
  }

  function changeFilter(next: typeof filter) {
    select(null)
    setFilter(next)
  }

  return (
    <>
      <PageHeading title="我的错题本" description="手动标错的字词按读音汇总。点字词听本机普通话示范，点「重练」开始练习。" />
      {result.status === 'loading' && <QueryNotice title="正在读取错题本…" />}
      {result.status === 'error' && <QueryNotice title="错题本读取失败" error={result.message} retry={reload} />}
      {result.status === 'ready' && !entries.length && (
        <EmptyState title="错题本还是空的" action={<button className="button button-primary" type="button" onClick={() => navigate({ page: 'home' })}>前往练习工作台</button>}>
          在前三题复盘中，点字词听示范，再选「标为错题」。也可切换到「标错」模式连续标记。
        </EmptyState>
      )}
      {result.status === 'ready' && entries.length > 0 && (
        <>
          <div className="list-toolbar">
            <div className="chips" role="group" aria-label="筛选错题">
              <button className="chip" type="button" aria-pressed={filter === 'all'} onClick={() => changeFilter('all')}>全部 · {entries.length}</button>
              <button className="chip" type="button" aria-pressed={filter === 'monosyllables'} onClick={() => changeFilter('monosyllables')}>单音节 · {singles.length}</button>
              <button className="chip" type="button" aria-pressed={filter === 'multisyllables'} onClick={() => changeFilter('multisyllables')}>多音节 · {multis.length}</button>
            </div>
            <div className="button-group">
              <button className="button button-secondary" type="button" disabled={!singles.length} onClick={() => practice('monosyllables', singles)}>重练单音节</button>
              <button className="button button-primary" type="button" disabled={!multis.length} onClick={() => practice('multisyllables', multis)}>重练多音节</button>
            </div>
          </div>
          {shown.length === 0 ? <EmptyState title="这个分类还没有错题" /> : (
            <ul className="record-list surface">
              {shown.map((entry) => {
                const source = entry.sources[0]
                const target = result.data.targets.get(entry.id) ?? {
                  attemptId: source.attemptId, index: source.itemIndex, item: entry,
                }
                const current = sample?.target.attemptId === target.attemptId && sample.target.index === target.index
                return (
                  <li className="wrong-row" key={entry.id}>
                    <div className="wrong-pronunciation">
                      <ListenButton target={target} sample={sample} onListen={play} compact />
                      {current && sample.error && <p className="text-error" role="alert">{sample.error}</p>}
                    </div>
                    <div className="wrong-meta">
                      <span>标记 {entry.sources.length} 次</span>
                      <div className="chips">{entry.tags.map((tag) => <span className="tag" key={tag}>{DIFFICULTY_TAG_LABELS[tag]}</span>)}</div>
                    </div>
                    <button className="button button-secondary" type="button" aria-label={`重练 ${entry.text} ${entry.pinyin.join(' ')}`} onClick={() => practice(entry.pinyin.length === 1 ? 'monosyllables' : 'multisyllables', [entry])}>
                      重练
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </>
  )
}
