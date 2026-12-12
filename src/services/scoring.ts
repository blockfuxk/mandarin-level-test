import type { EstimateExamScore, GetSuspectedItemIndices } from '../types/contracts'
import {
  EXAM_GRADE_THRESHOLDS,
  EXAM_MAX_SCORES,
  EXAM_RULES,
  QUESTION_ORDER,
  type ExamSectionScore,
  type QuestionAttempt,
  type QuestionKind,
  type ReadingAnalysis,
  type VadStats,
} from '../types/psc'

const hanCharacter = /^(?:(?=\p{Script=Han}$)\p{Lo}|〇)$/u
const readingVoiceTarget = 0.2
const activityCeiling = 0.75
const pauseWeight = 0.03

function normalizedCharacters(text: string) {
  return Array.from(text.normalize('NFC').replace(/[\s\p{P}]+/gu, ''))
}

interface ReadingUnit {
  itemIndex: number
  weight: number
}

interface ReferenceCharacter {
  text: string
  unit: ReadingUnit | null
}

function syllableUnits(itemIndex: number, characters: string[], pinyin: string[]) {
  const units: ReadingUnit[] = []
  for (const syllable of pinyin) {
    const unit = { itemIndex, weight: 1 }
    units.push(unit)
    const suffix = characters[units.length]
    if ((suffix === '儿' || suffix === '兒') && syllable.endsWith('r') && !/^[eēéěè]r$/u.test(syllable)) {
      units.push(unit)
    }
  }
  if (units.length === characters.length) return units
  return Array<ReadingUnit>(characters.length).fill({ itemIndex, weight: pinyin.length })
}

function readingReference({ question }: QuestionAttempt): ReferenceCharacter[] | null {
  if (question.kind === 'topics') return null
  const reference: ReferenceCharacter[] = []
  if (question.kind !== 'passages') {
    if (!Array.isArray(question.items)) return null
    for (const [itemIndex, item] of question.items.entries()) {
      if (typeof item?.text !== 'string') return null
      const characters = normalizedCharacters(item.text)
      const units = question.kind === 'multisyllables' && item.pinyin?.length
        ? syllableUnits(itemIndex, characters, item.pinyin)
        : Array<ReadingUnit>(characters.length).fill({ itemIndex, weight: 1 })
      characters.forEach((text, index) => reference.push({ text, unit: units[index] }))
    }
    return reference
  }

  if (!Array.isArray(question.passage?.tokens)) return null
  let hanCount = 0
  for (const [itemIndex, token] of question.passage.tokens.entries()) {
    if (typeof token?.text !== 'string') return null
    if (token.kind === 'separator') {
      for (const text of normalizedCharacters(token.text)) reference.push({ text, unit: null })
      continue
    }
    let prefix = ''
    for (const character of token.text) {
      prefix += character
      if (hanCharacter.test(character)) hanCount += 1
      if (hanCount === EXAM_RULES.passageCharacterCount) break
    }
    for (const text of normalizedCharacters(prefix)) {
      reference.push({ text, unit: { itemIndex, weight: Number(hanCharacter.test(text)) } })
    }
    if (hanCount === EXAM_RULES.passageCharacterCount) break
  }
  return reference
}

function alignedDifferences(reference: ReferenceCharacter[], analysis: ReadingAnalysis) {
  if (typeof analysis.transcript !== 'string' || !Array.isArray(analysis.diff)) return null
  const transcript = normalizedCharacters(analysis.transcript)
  if (!transcript.length) return null
  const differences = new Set<ReadingUnit>()
  let sourceOffset = 0
  let transcriptOffset = 0
  for (const segment of analysis.diff) {
    if (typeof segment?.expected !== 'string' || typeof segment.actual !== 'string') return null
    const expected = normalizedCharacters(segment.expected)
    const actual = normalizedCharacters(segment.actual)
    switch (segment.kind) {
      case 'equal':
      case 'substituted':
        if (!expected.length || expected.length !== actual.length ||
            expected.some((character, index) => (character === actual[index]) !== (segment.kind === 'equal'))) {
          return null
        }
        break
      case 'omitted':
        if (!expected.length || actual.length) return null
        break
      case 'added':
        if (expected.length || !actual.length) return null
        break
      default:
        return null
    }
    for (const character of actual) {
      if (transcript[transcriptOffset] !== character) return null
      transcriptOffset += 1
    }
    for (const character of expected) {
      const source = reference[sourceOffset]
      if (source?.text !== character) return null
      if (segment.kind !== 'equal' && source.unit) differences.add(source.unit)
      sourceOffset += 1
    }
  }
  if (sourceOffset !== reference.length || transcriptOffset !== transcript.length) return null
  return differences
}

function readingEvidence(attempt: QuestionAttempt) {
  const reference = readingReference(attempt)
  if (!reference) return null
  const { analysis } = attempt
  const reviewed = attempt.readingReviewed === true
  const marks = new Set(attempt.markedItemIndices)
  const differences = !reviewed && analysis && analysis.kind !== 'topics' && analysis.kind === attempt.question.kind
    ? alignedDifferences(reference, analysis) : null
  const suspected = new Set<number>()
  let count = 0
  let marked = 0
  let differing = 0
  let pending = 0
  const distinctUnits = new Set(reference.map(character => character.unit))
  for (const unit of distinctUnits) {
    if (!unit) continue
    count += unit.weight
    const changed = differences?.has(unit)
    if (changed) differing += unit.weight
    if (marks.has(unit.itemIndex)) {
      marked += unit.weight
    } else if (changed) {
      pending += unit.weight
      suspected.add(unit.itemIndex)
    }
  }
  if (!count) return null
  return {
    count,
    marked,
    pending,
    suspected: [...suspected],
    supported: reviewed || differences ? count - marked - pending : 0,
    reviewed,
    aligned: differences !== null,
    coverage: reviewed ? 1 : differences ? (count - differing) / count : 0,
  }
}

export const getSuspectedItemIndices: GetSuspectedItemIndices = attempt =>
  attempt.readingReviewed === true || !attempt.analysis ? [] : readingEvidence(attempt)?.suspected ?? []

function validActivity(vad: VadStats) {
  return vad && Number.isFinite(vad.totalSeconds) && vad.totalSeconds > 0 &&
    Number.isFinite(vad.voicedSeconds) && vad.voicedSeconds > 0 && vad.voicedSeconds <= vad.totalSeconds &&
    Number.isSafeInteger(vad.longPauseCount) && vad.longPauseCount >= 0
}

function activityCredit(ratio: number, target: number) {
  return (1 + target) * ratio / (ratio + target)
}

function sectionScore(kind: QuestionKind, credit: number, pauses: number) {
  const maximum = EXAM_MAX_SCORES[kind]
  const raw = maximum * credit / (1 + pauseWeight * pauses)
  const bounded = Math.max(0, Math.min(maximum, raw))
  return Math.round((bounded + Number.EPSILON * maximum) * 10) / 10
}

export const estimateExamScore: EstimateExamScore = (session, attempts) => {
  if (session.mode !== 'exam') return { status: 'unavailable', reason: '专项练习不评定模拟等级。' }
  if (session.status !== 'completed') return { status: 'unavailable', reason: '本次模拟尚未完整交卷。' }
  if (attempts.length !== QUESTION_ORDER.length ||
      attempts.some(attempt => attempt?.sessionId !== session.id) ||
      new Set(attempts.map(attempt => attempt.id)).size !== QUESTION_ORDER.length) {
    return { status: 'unavailable', reason: '需要同一场模拟中四道题各一份独立的作答记录。' }
  }

  const sections: ExamSectionScore[] = []
  let confidence: 'low' | 'medium' = 'medium'
  for (const [index, kind] of QUESTION_ORDER.entries()) {
    const attempt = attempts.find(entry => entry.question?.kind === kind)
    const label = `第 ${index + 1} 题`
    if (!attempt) return { status: 'unavailable', reason: `${label}缺少作答记录。` }
    if (attempt.endReason !== 'timer' && attempt.endReason !== 'manual') {
      return { status: 'unavailable', reason: `${label}录音中断或未正常结束。` }
    }
    if (attempt.hasRecording !== true) return { status: 'unavailable', reason: `${label}缺少录音。` }
    if (!validActivity(attempt.vad)) {
      return { status: 'unavailable', reason: `${label}未检测到有效发声，或发声统计异常。` }
    }

    const { voicedSeconds, longPauseCount } = attempt.vad
    const limit = EXAM_RULES.durationSeconds[kind]
    const ratio = Math.min(1, voicedSeconds / limit)
    const activity = `有效发声 ${voicedSeconds.toFixed(1)} 秒，限时 ${limit} 秒，长停顿 ${longPauseCount} 次。`
    if (kind === 'topics') {
      const credit = activityCredit(ratio, 0.5)
      sections.push({
        kind,
        score: sectionScore(kind, credit, longPauseCount),
        explanation: `${activity}只计有效发声时长和长停顿，满分 ${EXAM_MAX_SCORES.topics} 分。未评发音、语法、自然度及内容。`,
      })
      continue
    }

    const evidence = readingEvidence(attempt)
    if (!evidence) return { status: 'unavailable', reason: `${label}缺少可复核的题面。` }
    if (evidence.coverage < 0.8 || ratio < readingVoiceTarget) confidence = 'low'
    const activityOnly = activityCeiling * activityCredit(ratio, readingVoiceTarget)
    const supportedCredit = Math.min(1, ratio / readingVoiceTarget)
    const unverified = evidence.count - evidence.marked - evidence.supported
    const credit = (evidence.supported * supportedCredit + unverified * activityOnly) / evidence.count
    const unit = kind === 'multisyllables' ? '个音节' : '字'
    const marking = evidence.marked ? `手标覆盖 ${evidence.marked} ${unit}，这部分不计分。` : '未手动标错。'
    const detail = evidence.reviewed
      ? '已人工核对，仅按当前手标判错，忽略转写差异。'
      : evidence.aligned
        ? `转写相符 ${evidence.supported} ${unit}，待核 ${evidence.pending} ${unit}仅计发声。`
        : `尚未核对且无可对齐转写，未标部分仅计发声，最高计 ${activityCeiling * 100}%。`
    sections.push({
      kind,
      score: sectionScore(kind, credit, longPauseCount),
      explanation: `${activity}共 ${evidence.count} ${unit}，${marking}${detail}未评声母、韵母和声调。`,
    })
  }

  const total = sections.reduce((tenths, section) => tenths + Math.round(section.score * 10), 0) / 10
  const grade = EXAM_GRADE_THRESHOLDS.find(level => total >= level.minimum)!.grade
  return { status: 'scored', total, grade, confidence, sections }
}
