import type { PracticeDatabase } from '../types/contracts'
import {
  BANK_SCHEMA_VERSION,
  QUESTION_ORDER,
  type AiAnalysis,
  type AttemptDetails,
  type BankFile,
  type DifficultyTag,
  type PassageDiffSegment,
  type PracticeSession,
  type QuestionAttempt,
  type RecordingResult,
  type WrongAnswerEntry,
  type WrongAnswerSource,
} from '../types/psc'

const DATABASE_NAME = 'psc-practice'
const DATABASE_VERSION = 1
const ATTEMPTS_BY_SESSION = 'sessionId'

type StoreName = 'sessions' | 'attempts' | 'recordings' | 'wrongAnswers' | 'bankFiles'

interface StoredWrongAnswer extends WrongAnswerEntry {
  sources: (WrongAnswerSource & { tags: DifficultyTag[] })[]
}

interface Transaction<Result> {
  store(name: StoreName): IDBObjectStore
  read<Value>(request: IDBRequest<Value>, consume: (value: Value) => void): void
  setResult(value: Result): void
}

let connection: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    if (!globalThis.indexedDB) throw new Error('当前浏览器无法使用 IndexedDB。')
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    let blocked = false

    request.onupgradeneeded = () => {
      if (blocked) {
        request.transaction?.abort()
        return
      }
      const database = request.result
      database.createObjectStore('sessions', { keyPath: 'id' })
      database.createObjectStore('attempts', { keyPath: 'id' }).createIndex(ATTEMPTS_BY_SESSION, 'sessionId')
      database.createObjectStore('recordings')
      database.createObjectStore('wrongAnswers', { keyPath: 'id' })
      database.createObjectStore('bankFiles', { keyPath: 'kind' })
    }
    request.onerror = () => reject(request.error ?? new Error('无法打开本地练习数据库。'))
    request.onblocked = () => {
      blocked = true
      reject(new Error('本地数据库正在被其他标签页使用。请关闭相关页面后重试。'))
    }
    request.onsuccess = () => {
      const database = request.result
      if (blocked) {
        database.close()
        return
      }
      const resetConnection = () => {
        if (connection === pending) connection = undefined
      }
      database.onclose = resetConnection
      database.onversionchange = () => {
        database.close()
        resetConnection()
      }
      resolve(database)
    }
  })
  connection = pending
  void pending.catch(() => {
    if (connection === pending) connection = undefined
  })
  return pending
}

async function transaction<Result>(
  names: StoreName[],
  mode: IDBTransactionMode,
  work: (transaction: Transaction<Result>) => void,
): Promise<Result> {
  const database = await openDatabase()
  return new Promise<Result>((resolve, reject) => {
    const tx = database.transaction(names, mode)
    let result: Result
    let failure: unknown
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('本地数据库操作已中止。'))

    const run = (operation: () => void) => {
      try {
        operation()
      } catch (error) {
        failure = error
        try {
          tx.abort()
        } catch {
          reject(error)
        }
      }
    }

    run(() => work({
      store: name => tx.objectStore(name),
      read(request, consume) {
        request.onsuccess = () => run(() => consume(request.result))
      },
      setResult(value) {
        result = value
      },
    }))
  })
}

function readByKey<Result>(name: StoreName, id: string): Promise<Result | null> {
  return transaction<Result | null>([name], 'readonly', tx => {
    tx.read<Result | undefined>(tx.store(name).get(id), value => tx.setResult(value ?? null))
  })
}

function nonnegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

function validId(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function validateSession(session: PracticeSession): void {
  if (!validId(session.id) || !nonnegative(session.startedAt) ||
      (session.mode !== 'exam' && session.mode !== 'practice')) {
    throw new Error('练习会话编号、模式或开始时间无效。')
  }
  if (session.status === 'in-progress' && session.finishedAt === null) return
  if ((session.status === 'completed' || session.status === 'abandoned') &&
      session.finishedAt !== null && nonnegative(session.finishedAt) && session.finishedAt >= session.startedAt) return
  throw new Error('练习会话状态或完成时间无效。')
}

function validateAttempt(attempt: AttemptDetails, recording: RecordingResult): void {
  if (!validId(attempt.id) || !validId(attempt.sessionId) || !QUESTION_ORDER.includes(attempt.question?.kind) ||
      !['timer', 'manual', 'interrupted'].includes(attempt.endReason)) {
    throw new Error('作答编号、题型或结束状态无效。')
  }
  const { startedAt, endedAt, vad, blob, interrupted } = recording
  if (!nonnegative(startedAt) || !nonnegative(endedAt) || endedAt < startedAt ||
      !vad || !nonnegative(vad.totalSeconds) || !nonnegative(vad.voicedSeconds) ||
      vad.voicedSeconds > vad.totalSeconds ||
      !Number.isSafeInteger(vad.longPauseCount) || vad.longPauseCount < 0 ||
      (blob !== null && !(blob instanceof Blob)) || typeof interrupted !== 'boolean') {
    throw new Error('录音数据或发声统计无效。')
  }
}

function validSegment(segment: PassageDiffSegment): boolean {
  if (!segment || typeof segment.expected !== 'string' || typeof segment.actual !== 'string') return false
  const { kind, expected, actual } = segment
  switch (kind) {
    case 'equal': return expected.length > 0 && expected === actual
    case 'omitted': return expected.length > 0 && actual === ''
    case 'added': return expected === '' && actual.length > 0
    case 'substituted': return expected.length > 0 && actual.length > 0 && expected !== actual
    default: return false
  }
}

function validateAnalysis(analysis: AiAnalysis): void {
  const invalid = () => new Error('AI 分析结果格式无效。')
  if (!analysis || !QUESTION_ORDER.includes(analysis.kind) ||
      !nonnegative(analysis.createdAt) || !validId(analysis.transcript)) throw invalid()
  if (analysis.kind !== 'topics') {
    if (!Array.isArray(analysis.diff)) throw invalid()
    for (const segment of analysis.diff) {
      if (!validSegment(segment)) throw invalid()
    }
    return
  }
  const { metrics, feedback } = analysis
  if (!metrics || !Number.isSafeInteger(metrics.characterCount) || metrics.characterCount < 0 ||
      (metrics.charactersPerMinute !== null && !nonnegative(metrics.charactersPerMinute)) ||
      !Array.isArray(metrics.fillers) ||
      !metrics.fillers.every(filler => filler && validId(filler.term) && Number.isSafeInteger(filler.count) && filler.count >= 0) ||
      (feedback !== null && ![feedback?.naturalness, feedback?.grammar, feedback?.content].every(validId))) {
    throw invalid()
  }
}

export const db: PracticeDatabase = {
  async saveSession(session) {
    validateSession(session)
    return transaction<void>(['sessions'], 'readwrite', tx => {
      const sessions = tx.store('sessions')
      tx.read<PracticeSession | undefined>(sessions.get(session.id), previous => {
        if (previous && (previous.mode !== session.mode || previous.startedAt !== session.startedAt)) {
          throw new Error('会话编号已被另一场练习使用。')
        }
        if (previous && (previous.status === 'completed' || session.status === 'in-progress' ||
            previous.status === session.status)) return
        sessions.put(session)
      })
    })
  },

  getSession(sessionId) {
    return readByKey<PracticeSession>('sessions', sessionId)
  },

  listSessions() {
    return transaction<PracticeSession[]>(['sessions'], 'readonly', tx => {
      tx.read<PracticeSession[]>(tx.store('sessions').getAll(), sessions => {
        tx.setResult(sessions.sort((left, right) => right.startedAt - left.startedAt))
      })
    })
  },

  async saveAttempt(attempt, recording) {
    validateAttempt(attempt, recording)
    const blob = recording.blob && recording.blob.size > 0 ? recording.blob : null
    const entry: QuestionAttempt = {
      id: attempt.id,
      sessionId: attempt.sessionId,
      question: attempt.question,
      endReason: recording.interrupted ? 'interrupted' : attempt.endReason,
      startedAt: recording.startedAt,
      endedAt: recording.endedAt,
      vad: recording.vad,
      hasRecording: blob !== null,
      markedItemIndices: [],
      analysis: null,
    }
    return transaction<void>(['sessions', 'attempts', 'recordings'], 'readwrite', tx => {
      const attempts = tx.store('attempts')
      tx.read<QuestionAttempt | undefined>(attempts.get(entry.id), previous => {
        if (previous) {
          if (previous.sessionId !== entry.sessionId || previous.question.kind !== entry.question.kind) {
            throw new Error('作答编号已被另一道题使用。')
          }
          return
        }
        tx.read(tx.store('sessions').getKey(entry.sessionId), sessionId => {
          if (sessionId === undefined) throw new Error('找不到作答所属的练习会话。')
          attempts.add(entry)
          if (blob) tx.store('recordings').add(blob, entry.id)
        })
      })
    })
  },

  listAttempts(sessionId) {
    return transaction<QuestionAttempt[]>(['attempts'], 'readonly', tx => {
      const attempts = tx.store('attempts').index(ATTEMPTS_BY_SESSION)
      tx.read<QuestionAttempt[]>(attempts.getAll(sessionId), values => {
        tx.setResult(values.sort((left, right) => left.startedAt - right.startedAt))
      })
    })
  },

  getRecording(attemptId) {
    return readByKey<Blob>('recordings', attemptId)
  },

  async setMarked(attemptId, itemIndex, marked) {
    if (!Number.isSafeInteger(itemIndex) || itemIndex < 0 || typeof marked !== 'boolean') {
      throw new Error('错题标记参数无效。')
    }
    return transaction<void>(['attempts', 'wrongAnswers'], 'readwrite', tx => {
      const attempts = tx.store('attempts')
      const book = tx.store('wrongAnswers')
      tx.read<QuestionAttempt | undefined>(attempts.get(attemptId), attempt => {
        if (!attempt) throw new Error('找不到要标记的作答。')
        const { question, markedItemIndices } = attempt
        const questionKind = question.kind
        if (questionKind === 'topics') throw new Error('命题说话没有可标记的字词。')
        const target = questionKind === 'passages' ? question.passage.tokens[itemIndex] : question.items[itemIndex]
        if (!target || !('pinyin' in target)) throw new Error('找不到要标记的字词。')
        if (markedItemIndices.includes(itemIndex) === marked) return

        const text = target.text.trim().normalize('NFC')
        const pinyin = target.pinyin.map(syllable => syllable.trim().toLowerCase().normalize('NFC'))
        const id = JSON.stringify([text, pinyin])
        tx.read<StoredWrongAnswer | undefined>(book.get(id), previous => {
          const sources = previous?.sources.filter(source =>
            source.attemptId !== attemptId || source.itemIndex !== itemIndex
          ) ?? []
          if (marked) {
            sources.push({ attemptId, itemIndex, questionKind, sessionId: attempt.sessionId, markedAt: Date.now(), tags: target.tags })
          }
          if (sources.length) {
            const tags = [...new Set(sources.flatMap(source => source.tags))]
            book.put({ id, text, pinyin, tags, sources } satisfies StoredWrongAnswer)
          } else {
            book.delete(id)
          }
          const indices = marked
            ? [...markedItemIndices, itemIndex].sort((left, right) => left - right)
            : markedItemIndices.filter(index => index !== itemIndex)
          attempts.put({ ...attempt, markedItemIndices: indices })
        })
      })
    })
  },

  async setReadingReviewed(attemptId, reviewed) {
    if (!validId(attemptId) || typeof reviewed !== 'boolean') {
      throw new Error('作答编号或核对状态无效。')
    }
    return transaction<void>(['attempts'], 'readwrite', tx => {
      const attempts = tx.store('attempts')
      tx.read<QuestionAttempt | undefined>(attempts.get(attemptId), attempt => {
        if (!attempt) throw new Error('找不到要核对的作答。')
        const { kind } = attempt.question
        if (kind !== 'monosyllables' && kind !== 'multisyllables' && kind !== 'passages') {
          throw new Error('只有前三题可以核对朗读结果。')
        }
        if ((attempt.readingReviewed ?? false) === reviewed) return
        attempts.put({ ...attempt, readingReviewed: reviewed })
      })
    })
  },

  listWrongAnswers() {
    return transaction<WrongAnswerEntry[]>(['wrongAnswers'], 'readonly', tx => {
      tx.read<StoredWrongAnswer[]>(tx.store('wrongAnswers').getAll(), entries => {
        tx.setResult(entries.map(entry => ({
          ...entry,
          sources: entry.sources.map(({ tags: _tags, ...source }) => source),
        })))
      })
    })
  },

  async saveAnalysis(attemptId, analysis) {
    validateAnalysis(analysis)
    return transaction<void>(['attempts'], 'readwrite', tx => {
      const attempts = tx.store('attempts')
      tx.read<QuestionAttempt | undefined>(attempts.get(attemptId), attempt => {
        if (!attempt || attempt.question.kind !== analysis.kind) {
          throw new Error('AI 分析与作答题型不匹配。')
        }
        if (attempt.analysis && attempt.analysis.createdAt > analysis.createdAt) return
        attempts.put({ ...attempt, analysis })
      })
    })
  },

  listCustomBankFiles() {
    return transaction<BankFile[]>(['bankFiles'], 'readonly', tx => {
      tx.read<BankFile[]>(tx.store('bankFiles').getAll(), tx.setResult)
    })
  },

  async saveCustomBankFile(file) {
    if (file.schemaVersion !== BANK_SCHEMA_VERSION || !QUESTION_ORDER.includes(file.kind) ||
        !Array.isArray(file.items) || !file.items.length) {
      throw new Error('自定义题库版本、类别或条目无效。')
    }
    return transaction<void>(['bankFiles'], 'readwrite', tx => {
      tx.store('bankFiles').put(file)
    })
  },
}
