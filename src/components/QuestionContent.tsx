import { memo } from 'react'
import type { ReactNode } from 'react'
import type { ScoredPassage } from '../types/contracts'
import type { Pronunciation, QuestionSnapshot } from '../types/psc'

interface MarkingControls {
  mode: 'listen' | 'mark'
  selected?: number
  marked: readonly number[]
  suspected: ReadonlySet<number>
  pending: ReadonlySet<number>
  activate: (index: number) => void
}

interface QuestionContentProps {
  question: QuestionSnapshot
  showPinyin?: boolean
  marking?: MarkingControls
  passageEnd?: ScoredPassage['end']
  keywordsOnly?: boolean
}

function PronouncedItem({ item, index, children, marking, showPinyin, inline }: {
  item: Pronunciation
  index: number
  children?: ReactNode
  marking?: MarkingControls
  showPinyin?: boolean
  inline?: boolean
}) {
  const marked = marking?.marked.includes(index) ?? false
  const suspected = !marked && marking?.suspected.has(index)
  const editing = marking?.mode === 'mark'
  const status = marked ? '已标错' : suspected ? 'AI 待核对' : ''
  const action = editing ? (marked ? '撤销标错' : '标为错题') : '听示范'
  const pinyin = item.pinyin.join(' ')
  const text = children ?? item.text
  const reveal = showPinyin || marked
  const content = reveal ? <ruby>{text}<rt lang="zh-Latn">{pinyin}</rt></ruby> : text
  const className = inline ? 'passage-token' : 'word-cell'

  return marking ? (
    <button
      className={className}
      type="button"
      id={`review-item-${index}`}
      data-marked={marked || undefined}
      data-suspected={suspected || undefined}
      aria-current={marking.selected === index || undefined}
      aria-pressed={editing ? marked : undefined}
      aria-label={[item.text, pinyin, status, action].filter(Boolean).join('，')}
      disabled={editing && marking.pending.has(index)}
      onClick={() => marking.activate(index)}
    >{content}</button>
  ) : <span className={className}>{content}</span>
}

function PassageLimit() {
  return <span className="passage-limit" title="朗读第 400 字参考线">400 字</span>
}

export const QuestionContent = memo(function QuestionContent({
  question, showPinyin, marking, passageEnd, keywordsOnly,
}: QuestionContentProps) {
  if (question.kind === 'monosyllables' || question.kind === 'multisyllables') {
    const single = question.kind === 'monosyllables'
    return (
      <div className="word-scroll" role="region" aria-label={single ? '单音节字词题面' : '多音节词语题面'} tabIndex={single ? 0 : undefined}>
        <div className={`word-grid ${single ? 'word-grid-single' : 'word-grid-multi'}`} data-pinyin={showPinyin || undefined}>
          {question.items.map((item, index) => (
            <PronouncedItem key={item.id} item={item} index={index} marking={marking} showPinyin={showPinyin} />
          ))}
        </div>
      </div>
    )
  }

  if (question.kind === 'passages') {
    return (
      <article className="passage">
        <h2>{question.passage.title}</h2>
        <div className="passage-text">
          {question.passage.tokens.map((token, index) => {
            const offset = passageEnd?.tokenIndex === index ? passageEnd.characterOffset : null
            const characters = offset === null ? null : Array.from(token.text)
            const inside = characters && offset !== null && offset < characters.length
            const content = inside
              ? <>{characters.slice(0, offset).join('')}<PassageLimit />{characters.slice(offset).join('')}</>
              : token.text

            return (
              <span key={index}>
                {token.kind === 'reading'
                  ? <PronouncedItem item={token} index={index} marking={marking} inline>{content}</PronouncedItem>
                  : content}
                {offset !== null && !inside && <PassageLimit />}
              </span>
            )
          })}
        </div>
      </article>
    )
  }

  return (
    <div className="topic-prompt">
      {!keywordsOnly && <h2>{question.topic.title}</h2>}
      {question.outline.length > 0 && (
        <ul className="outline-cards" aria-label="提纲关键词">
          {question.outline.map((keyword, index) => <li key={index}>{keyword}</li>)}
        </ul>
      )}
    </div>
  )
})
