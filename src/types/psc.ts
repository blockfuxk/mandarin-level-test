export const QUESTION_ORDER = ['monosyllables', 'multisyllables', 'passages', 'topics'] as const

export type QuestionKind = (typeof QUESTION_ORDER)[number]
export type WordQuestionKind = 'monosyllables' | 'multisyllables'
export type MarkableQuestionKind = WordQuestionKind | 'passages'

export const EXAM_RULES = {
  durationSeconds: {
    monosyllables: 210,
    multisyllables: 150,
    passages: 240,
    topics: 180,
  },
  monosyllableCount: 100,
  multisyllableSyllableCount: 100,
  passageCharacterCount: 400,
  topicPreparationSeconds: 10,
  longPauseSeconds: 3,
} as const

export const DIFFICULTY_TAG_LABELS = {
  retroflex: '平翘舌',
  'nasal-finals': '前后鼻音',
  'n-l': 'n/l',
  'neutral-tone': '轻声',
  erhua: '儿化',
  'third-tone-sandhi': '上声变调',
} as const

export type DifficultyTag = keyof typeof DIFFICULTY_TAG_LABELS

export interface Pronunciation {
  text: string
  pinyin: string[]
  tags: DifficultyTag[]
}

export interface Monosyllable extends Pronunciation {
  id: string
  pinyin: [string]
}

export interface Multisyllable extends Pronunciation {
  id: string
  pinyin: [string, string, ...string[]]
}

export type PassageToken =
  | ({ kind: 'reading'; pinyin: [string, ...string[]] } & Pronunciation)
  | { kind: 'separator'; text: string }

export interface Passage {
  id: string
  title: string
  tokens: PassageToken[]
}

export interface Topic {
  id: string
  title: string
  exampleOutline: string[]
}

export interface QuestionBank {
  monosyllables: Monosyllable[]
  multisyllables: Multisyllable[]
  passages: Passage[]
  topics: Topic[]
}

export const BANK_SCHEMA_VERSION = 1

export type BankFile = {
  [Kind in QuestionKind]: {
    schemaVersion: typeof BANK_SCHEMA_VERSION
    kind: Kind
    items: QuestionBank[Kind]
  }
}[QuestionKind]

export interface MonosyllableQuestion {
  kind: 'monosyllables'
  items: Monosyllable[]
}

export interface MultisyllableQuestion {
  kind: 'multisyllables'
  items: Multisyllable[]
}

export interface PassageQuestion {
  kind: 'passages'
  passage: Passage
}

export interface TopicPrompt {
  kind: 'topics'
  choices: [Topic] | [Topic, Topic]
}

export interface TopicQuestion {
  kind: 'topics'
  topic: Topic
  alternativeTopic?: Topic
  outline: string[]
}

export type WordQuestion = MonosyllableQuestion | MultisyllableQuestion
export type QuestionSnapshot = WordQuestion | PassageQuestion | TopicQuestion
export type PracticeQuestion = WordQuestion | PassageQuestion | TopicPrompt

export type ExamQuestions = [
  MonosyllableQuestion,
  MultisyllableQuestion,
  PassageQuestion,
  TopicPrompt & { choices: [Topic, Topic] },
]

export type PracticeRequest =
  | {
      kind: WordQuestionKind
      tags?: readonly DifficultyTag[]
      wrongAnswers?: readonly WrongAnswerEntry[]
    }
  | { kind: 'passages'; passageId?: string }
  | { kind: 'topics'; topicId?: string }

export interface VadStats {
  totalSeconds: number
  voicedSeconds: number
  longPauseCount: number
}

export interface RecordingResult {
  blob: Blob | null
  startedAt: number
  endedAt: number
  vad: VadStats
  interrupted: boolean
}

export interface PracticeSession {
  id: string
  mode: 'exam' | 'practice'
  status: 'in-progress' | 'completed' | 'abandoned'
  startedAt: number
  finishedAt: number | null
}

export interface AttemptDetails {
  id: string
  sessionId: string
  question: QuestionSnapshot
  endReason: 'timer' | 'manual' | 'interrupted'
}

export interface QuestionAttempt extends AttemptDetails {
  startedAt: number
  endedAt: number
  vad: VadStats
  hasRecording: boolean
  markedItemIndices: number[]
  readingReviewed?: boolean
  analysis: AiAnalysis | null
}

export interface WrongAnswerSource {
  sessionId: string
  attemptId: string
  questionKind: MarkableQuestionKind
  itemIndex: number
  markedAt: number
}

export interface WrongAnswerEntry extends Pronunciation {
  id: string
  sources: WrongAnswerSource[]
}

export interface AiSettings {
  baseUrl: string
  apiKey: string
  transcriptionModel: string
  chatModel: string
}

export interface AppSettings {
  ai: AiSettings
}

export interface PassageDiffSegment {
  kind: 'equal' | 'omitted' | 'added' | 'substituted'
  expected: string
  actual: string
}

export interface SpeechMetrics {
  characterCount: number
  charactersPerMinute: number | null
  fillers: { term: string; count: number }[]
}

export interface TopicFeedback {
  naturalness: string
  grammar: string
  content: string
}

export type ReadingAnalysis = {
  [Kind in MarkableQuestionKind]: {
    kind: Kind
    createdAt: number
    transcript: string
    diff: PassageDiffSegment[]
  }
}[MarkableQuestionKind]

export type PassageAnalysis = Extract<ReadingAnalysis, { kind: 'passages' }>

export interface TopicAnalysis {
  kind: 'topics'
  createdAt: number
  transcript: string
  metrics: SpeechMetrics
  feedback: TopicFeedback | null
}

export type AiAnalysis = ReadingAnalysis | TopicAnalysis

export const EXAM_MAX_SCORES = {
  monosyllables: 10,
  multisyllables: 20,
  passages: 30,
  topics: 40,
} as const satisfies Record<QuestionKind, number>

export const EXAM_GRADE_THRESHOLDS = [
  { minimum: 97, grade: '一级甲等' },
  { minimum: 92, grade: '一级乙等' },
  { minimum: 87, grade: '二级甲等' },
  { minimum: 80, grade: '二级乙等' },
  { minimum: 70, grade: '三级甲等' },
  { minimum: 60, grade: '三级乙等' },
  { minimum: 0, grade: '未达级' },
] as const

export type ExamGrade = (typeof EXAM_GRADE_THRESHOLDS)[number]['grade']

export interface ExamSectionScore {
  kind: QuestionKind
  score: number
  explanation: string
}

export type ExamEstimate =
  | { status: 'unavailable'; reason: string }
  | {
      status: 'scored'
      total: number
      grade: ExamGrade
      confidence: 'low' | 'medium'
      sections: ExamSectionScore[]
    }
