import { useMemo, useState } from 'react'
import type { PageProps } from '../types/contracts'
import { DIFFICULTY_TAG_LABELS } from '../types/psc'
import type { QuestionAttempt } from '../types/psc'
import { QuestionContent } from './QuestionContent'
import { reviewItem } from './useReviewPlayback'
import type { ReviewItem, ReviewPlayback } from './useReviewPlayback'

export interface ReviewGroup {
  attempt: QuestionAttempt
  marked: ReviewItem[]
  suspected: ReviewItem[]
  differences: number
}

function SpeakerIcon() {
  return (
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14" />
    </svg>
  )
}

interface ListenProps {
  sample: ReviewPlayback['sample']
  onListen: (target: ReviewItem) => void
  compact?: boolean
}

export function ListenButton({ target, sample, onListen, compact }: ListenProps & { target: ReviewItem }) {
  const { item, phrase } = target
  const current = sample?.target.attemptId === target.attemptId && sample.target.index === target.index
  const playing = current && sample.status === 'playing'
  const pinyin = item.pinyin.join(' ')
  return (
    <button
      className="review-listen"
      type="button"
      aria-label={`听示范，${item.text}，${pinyin}${phrase ? `，连读${phrase.text}` : ''}`}
      onClick={() => onListen(target)}
    >
      <SpeakerIcon />
      <strong>{item.text}</strong>
      <span lang="zh-Latn">{pinyin}</span>
      {phrase && <span>连读「{phrase.text}」</span>}
      {playing && <span>播放中</span>}
      {!compact && item.tags.map((tag) => <span className="tag" key={tag}>{DIFFICULTY_TAG_LABELS[tag]}</span>)}
    </button>
  )
}

export function ReviewItemList({ items, sample, onListen, onLocate, suspected, compact }: ListenProps & {
  items: ReviewItem[]
  onLocate: (target: ReviewItem) => void
  suspected?: boolean
}) {
  return (
    <ul className="review-mark-list" data-suspected={suspected || undefined}>
      {items.map((target) => {
        const { item, index, attemptId } = target
        const current = sample?.target.attemptId === attemptId && sample.target.index === index
        const playing = current && sample.status === 'playing'
        const pinyin = item.pinyin.join(' ')
        return (
          <li key={index} data-playing={playing || undefined}>
            <ListenButton target={target} sample={sample} onListen={onListen} compact={compact} />
            <button
              className="review-locate"
              type="button"
              aria-label={`定位题面中的${item.text}，${pinyin}`}
              onClick={() => onLocate(target)}
            >定位</button>
            {!compact && current && sample.error && <span className="text-error">{sample.error}</span>}
          </li>
        )
      })}
    </ul>
  )
}

const statusLabels = {
  selected: '已选中',
  playing: '播放中',
  stopped: '已停止',
  finished: '已播完',
  failed: '无法播放',
}

export function ReviewQuestion({ group, playback, pending, markError, reviewWrite, onReview, onMark, onLocate, services, navigate }: PageProps & {
  group: ReviewGroup
  playback: ReviewPlayback
  pending: ReadonlySet<number>
  markError?: string
  reviewWrite?: { pending: boolean; error?: string }
  onReview: (reviewed: boolean) => void
  onMark: (index: number) => void
  onLocate: (target: ReviewItem) => void
}) {
  const [mode, setMode] = useState<'listen' | 'mark'>('listen')
  const [showPinyin, setShowPinyin] = useState(false)
  const { attempt, marked, suspected } = group
  const { question } = attempt
  const reviewed = attempt.readingReviewed === true
  const { sample, select, play, stop } = playback
  const target = sample?.target
  const isMarked = target && attempt.markedItemIndices.includes(target.index)
  const playing = sample?.status === 'playing'
  const passageEnd = useMemo(
    () => question.kind === 'passages' ? services.bank.getScoredPassage(question.passage).end : undefined,
    [question, services.bank],
  )

  if (question.kind === 'topics') {
    return (
      <section className="surface review-panel">
        <h2>说话话题</h2>
        <QuestionContent question={question} />
      </section>
    )
  }

  return (
    <section className="surface review-panel review-question" id="review-question">
      <div className="panel-heading">
        <div>
          <h2>题面与标错</h2>
          <p>示范采用系统中文语音，多音字以题库拼音为准。</p>
        </div>
        <div className="button-group">
          {question.kind !== 'passages' && (
            <button className="button button-secondary" type="button" aria-pressed={showPinyin} onClick={() => setShowPinyin(!showPinyin)}>
              {showPinyin ? '隐藏拼音' : '显示拼音'}
            </button>
          )}
          <button className="button button-secondary" type="button" onClick={() => navigate({ page: 'wrong-book' })}>查看错题本</button>
        </div>
      </div>
      <div className="review-confirm" data-reviewed={reviewed || undefined}>
        <label className="check-label">
          <input
            type="checkbox"
            checked={reviewed}
            disabled={!services.db.setReadingReviewed || reviewWrite?.pending}
            aria-describedby="review-confirm-hint"
            onChange={(event) => onReview(event.target.checked)}
          />
          我已核对本题
        </label>
        <span id="review-confirm-hint" role="status">
          {!services.db.setReadingReviewed ? '当前暂时无法保存核对状态。'
            : reviewWrite?.pending ? '正在保存…'
            : reviewed ? '已按手动标错核对，转写仅供查阅。取消勾选可撤回。'
            : '请先回放并标出错项。勾选后，未标错的字词按读对计，无需 AI。'}
        </span>
        {reviewWrite?.error && <p className="text-error" role="alert">{reviewWrite.error}</p>}
      </div>
      {marked.length > 0 && (
        <div className="review-item-row">
          <strong>本题错项 · {marked.length}</strong>
          <ReviewItemList items={marked} sample={sample} onListen={play} onLocate={onLocate} compact />
        </div>
      )}
      {suspected.length > 0 && (
        <p className="review-suspect-note">AI 待核对 · {suspected.length} 项，黄色虚线标出转写差异。请对照录音确认。</p>
      )}
      <div className="review-toolbar">
        <div className="review-mode" role="group" aria-label="点击题面字词的操作">
          <button type="button" aria-pressed={mode === 'listen'} onClick={() => setMode('listen')}><SpeakerIcon />听示范</button>
          <button type="button" aria-pressed={mode === 'mark'} onClick={() => { stop(); setMode('mark') }}>标错</button>
        </div>
        <div className="review-sample" role="status" aria-atomic="true">
          {sample ? (
            <>
              <strong>{sample.target.item.text}</strong>
              <span lang="zh-Latn">{sample.target.item.pinyin.join(' ')}</span>
              {sample.target.phrase && <span>连读「{sample.target.phrase.text}」</span>}
              <small>{statusLabels[sample.status]}</small>
            </>
          ) : <span>{mode === 'mark' ? '点字词标错，再点撤销' : '点字词听示范，再点重听'}</span>}
        </div>
        <div className="review-actions">
          <button className="button button-secondary" type="button" disabled={!target} onClick={() => target && play(target)}>再听</button>
          <button
            className="button button-secondary"
            type="button"
            disabled={!target}
            onClick={() => playing ? stop() : target && play(target, 3)}
          >{playing ? '停止' : '连读 3 遍'}</button>
          <button
            className="button button-primary"
            type="button"
            disabled={!target || pending.has(target.index)}
            onClick={() => target && onMark(target.index)}
          >{isMarked ? '撤销标错' : '标为错题'}</button>
        </div>
        {sample?.error && <p className="text-error" role="alert">{sample.error}</p>}
        {markError && <p className="text-error" role="alert">{markError}</p>}
      </div>
      <QuestionContent
        question={question}
        showPinyin={showPinyin}
        passageEnd={passageEnd}
        marking={{
          mode,
          selected: target?.index,
          marked: attempt.markedItemIndices,
          suspected: new Set(suspected.map((entry) => entry.index)),
          pending,
          activate(index) {
            const next = reviewItem(attempt, index)
            if (!next) return
            if (mode === 'listen') play(next)
            else {
              select(next)
              onMark(index)
            }
          },
        }}
      />
    </section>
  )
}
