import type { ReactNode } from 'react'
import type {
  AiAnalysis,
  AiSettings,
  AppSettings,
  AttemptDetails,
  BankFile,
  ExamEstimate,
  ExamQuestions,
  Passage,
  PassageDiffSegment,
  PracticeQuestion,
  PracticeRequest,
  PracticeSession,
  Pronunciation,
  QuestionAttempt,
  QuestionBank,
  QuestionKind,
  RecordingResult,
  SpeechMetrics,
  TopicFeedback,
  VadStats,
  WrongAnswerEntry,
} from './psc'

export type MicrophonePermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported'

export type AudioErrorCode =
  | 'insecure-context'
  | 'unsupported'
  | 'permission-denied'
  | 'no-device'
  | 'device-busy'
  | 'stream-ended'
  | 'capture-failed'
  | 'recorder-failed'

export interface AudioLevel {
  rms: number
  peak: number
  signal: 'quiet' | 'normal' | 'clipping'
}

export interface AudioSnapshot {
  status: 'idle' | 'requesting' | 'testing' | 'recording' | 'stopping' | 'error'
  permission: MicrophonePermission
  level: AudioLevel | null
  vad: VadStats | null
  error: { code: AudioErrorCode; message: string } | null
}

export interface AudioRecorder {
  getPermission(): Promise<MicrophonePermission>
  getSnapshot(): AudioSnapshot
  subscribe(listener: () => void): () => void
  startTest(): Promise<void>
  stopTest(): void
  startRecording(): Promise<void>
  stopRecording(): Promise<RecordingResult | null>
  dispose(): void
}

export type CreateAudioRecorder = () => AudioRecorder

export interface PronunciationPlaybackOptions {
  repetitions?: number
  onEnd?: () => void
  onError?: (message: string) => void
}

export interface PronunciationPlayer {
  play(item: Pronunciation, options?: PronunciationPlaybackOptions): void
  stop(): void
  dispose(): void
}

export type CreatePronunciationPlayer = () => PronunciationPlayer

export interface PracticeDatabase {
  saveSession(session: PracticeSession): Promise<void>
  getSession(sessionId: string): Promise<PracticeSession | null>
  listSessions(): Promise<PracticeSession[]>
  saveAttempt(attempt: AttemptDetails, recording: RecordingResult): Promise<void>
  listAttempts(sessionId: string): Promise<QuestionAttempt[]>
  getRecording(attemptId: string): Promise<Blob | null>
  setMarked(attemptId: string, itemIndex: number, marked: boolean): Promise<void>
  setReadingReviewed?(attemptId: string, reviewed: boolean): Promise<void>
  listWrongAnswers(): Promise<WrongAnswerEntry[]>
  saveAnalysis(attemptId: string, analysis: AiAnalysis): Promise<void>
  listCustomBankFiles(): Promise<BankFile[]>
  saveCustomBankFile(file: BankFile): Promise<void>
}

export interface SettingsService {
  load(): AppSettings
  save(settings: AppSettings): void
}

export interface TopicFeedbackInput {
  topic: string
  transcript: string
  metrics: SpeechMetrics
}

export interface AiService {
  isConfigured(settings: AiSettings): boolean
  transcribe(blob: Blob, settings: AiSettings, signal?: AbortSignal): Promise<string>
  diffPassage(referenceText: string, transcript: string): PassageDiffSegment[]
  measureSpeech(transcript: string, vad: VadStats): SpeechMetrics
  reviewTopic(
    input: TopicFeedbackInput,
    settings: AiSettings,
    signal?: AbortSignal,
  ): Promise<TopicFeedback>
}

export interface BankIssue {
  path: string
  message: string
}

export type BankFileResult =
  | { ok: true; file: BankFile }
  | { ok: false; issues: BankIssue[] }

export interface ScoredPassage {
  text: string
  end: { tokenIndex: number; characterOffset: number }
}

export interface BankService {
  load(): Promise<QuestionBank>
  validateFile(input: unknown): BankFileResult
  importJson(json: string): Promise<BankFileResult>
  exportJson(kind: QuestionKind): Promise<string>
  createExam(bank: QuestionBank): ExamQuestions
  createPractice(bank: QuestionBank, request: PracticeRequest): PracticeQuestion | null
  getScoredPassage(passage: Passage): ScoredPassage
}

export type CreateBankService = (
  storage: Pick<PracticeDatabase, 'listCustomBankFiles' | 'saveCustomBankFile'>,
) => BankService

export type GetSuspectedItemIndices = (attempt: QuestionAttempt) => number[]

export type EstimateExamScore = (
  session: PracticeSession,
  attempts: readonly QuestionAttempt[],
) => ExamEstimate

export interface AppServices {
  createAudioRecorder: CreateAudioRecorder
  createPronunciationPlayer?: CreatePronunciationPlayer
  getSuspectedItemIndices?: GetSuspectedItemIndices
  estimateExamScore?: EstimateExamScore
  db: PracticeDatabase
  settings: SettingsService
  ai: AiService
  bank: BankService
}

export type AppRoute =
  | { page: 'home' | 'exam' | 'wrong-book' | 'bank' | 'settings' }
  | { page: 'practice'; request?: PracticeRequest }
  | { page: 'review'; sessionId: string }

export interface PageProps {
  navigate: (route: AppRoute) => void
  services: AppServices
}

export interface AppShellProps {
  navigate: PageProps['navigate']
  route: AppRoute
  children: ReactNode
}

export interface PracticePageProps extends PageProps {
  request?: PracticeRequest
}

export interface ReviewPageProps extends PageProps {
  sessionId: string
}
