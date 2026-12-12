import monosyllablesJson from '../data/monosyllables.json'
import multisyllablesJson from '../data/multisyllables.json'
import passagesJson from '../data/passages.json'
import topicsJson from '../data/topics.json'
import type { BankFileResult, BankIssue, CreateBankService, ScoredPassage } from '../types/contracts'
import { BANK_SCHEMA_VERSION, DIFFICULTY_TAG_LABELS, EXAM_RULES, QUESTION_ORDER } from '../types/psc'
import type {
  BankFile,
  DifficultyTag,
  Monosyllable,
  Multisyllable,
  Passage,
  PassageToken,
  Pronunciation,
  QuestionBank,
  QuestionKind,
  Topic,
} from '../types/psc'

const hanCharacter = /^(?:(?=\p{Script=Han}$)\p{Lo}|〇)$/u
const wordText = /^[\p{L}\p{M}\p{N}·・'’-]+$/u
const separatorText = /^[\p{P}\p{S}\s]+$/u
const toneMarks = /[\u0300\u0301\u0304\u030C]/gu
const pinyinSyllable =
  /^(?:(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcs])?(?:a|ai|an|ang|ao|e|ei|en|eng|er|o|ong|ou|i|ia|ian|iang|iao|ie|in|ing|iong|iu|u|ua|uai|uan|uang|ue|ui|un|uo|ü|üe|üan|ün|ê)|w(?:a|ai|an|ang|ei|en|eng|o|u)|y(?:a|an|ang|ao|e|i|in|ing|o|ong|ou|u|uan|ue|un)|m|n|ng|hm|hng)$/u

type ItemReader<Item> = (value: unknown, path: string, issues: BankIssue[]) => Item | null

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isQuestionKind(value: unknown): value is QuestionKind {
  return QUESTION_ORDER.some((kind) => kind === value)
}

function addIssue(issues: BankIssue[], path: string, message: string): null {
  issues.push({ path, message })
  return null
}

function readString(value: unknown, path: string, issues: BankIssue[]): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return addIssue(issues, path, '请输入非空字符串。')
  }
  return value.trim().normalize('NFC')
}

function readPinyin(value: unknown, path: string, issues: BankIssue[]): string | null {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase().normalize('NFC')
    const decomposed = normalized.normalize('NFD')
    const unmarked = decomposed.replace(toneMarks, '').normalize('NFC')
    const base = unmarked.endsWith('r') && unmarked !== 'er' ? unmarked.slice(0, -1) : unmarked
    if ([...decomposed.matchAll(toneMarks)].length <= 1 && pinyinSyllable.test(base)) {
      return normalized
    }
  }
  return addIssue(issues, path, '请输入一个拼音音节。轻声不加声调，儿化尾音与本音节写在一起。')
}

function readTag(value: unknown, path: string, issues: BankIssue[]): DifficultyTag | null {
  if (typeof value !== 'string' || !Object.hasOwn(DIFFICULTY_TAG_LABELS, value)) {
    return addIssue(issues, path, '未知的难点标签。')
  }
  return value as DifficultyTag
}

function readArray<Item>(
  value: unknown,
  read: ItemReader<Item>,
  path: string,
  issues: BankIssue[],
): Item[] | null {
  if (!Array.isArray(value)) return addIssue(issues, path, '此字段需要 JSON 数组。')
  const items: Item[] = []
  for (const [index, entry] of value.entries()) {
    const item = read(entry, `${path}[${index}]`, issues)
    if (item !== null) items.push(item)
  }
  return items.length === value.length ? items : null
}

function hasAlignedPinyin(text: string, pinyin: string[]): boolean {
  const characters = [...text]
  if (!characters.every((character) => hanCharacter.test(character))) return true
  let offset = 0
  for (const syllable of pinyin) {
    offset += 1
    const suffix = characters[offset]
    if ((suffix === '儿' || suffix === '兒') && syllable.endsWith('r') && !/^[eēéěè]r$/u.test(syllable)) {
      offset += 1
    }
  }
  return offset === characters.length
}

function readPronunciation(
  value: Record<string, unknown>,
  path: string,
  issues: BankIssue[],
): Pronunciation | null {
  const text = readString(value.text, `${path}.text`, issues)
  const pinyin = readArray(value.pinyin, readPinyin, `${path}.pinyin`, issues)
  const tags = readArray(value.tags, readTag, `${path}.tags`, issues)
  if (text === null || pinyin === null || tags === null) return null
  if (!wordText.test(text) || !/[\p{L}\p{N}]/u.test(text)) {
    return addIssue(issues, `${path}.text`, '请填写一个可朗读的字或词，标点和空白单独存放。')
  }
  if (!pinyin.length || !hasAlignedPinyin(text, pinyin)) {
    return addIssue(issues, `${path}.pinyin`, '请标注完整读音，儿化尾音与前一字合为一个音节。')
  }
  return { text, pinyin, tags: [...new Set(tags)] }
}

const readMonosyllable: ItemReader<Monosyllable> = (value, path, issues) => {
  if (!isObject(value)) return addIssue(issues, path, '单字条目需要 JSON 对象。')
  const id = readString(value.id, `${path}.id`, issues)
  const pronunciation = readPronunciation(value, path, issues)
  if (id === null || pronunciation === null) return null
  if (!hanCharacter.test(pronunciation.text)) {
    return addIssue(issues, `${path}.text`, '单字条目只能填写一个汉字。')
  }
  return { id, ...pronunciation, pinyin: [pronunciation.pinyin[0]] }
}

const readMultisyllable: ItemReader<Multisyllable> = (value, path, issues) => {
  if (!isObject(value)) return addIssue(issues, path, '词语条目需要 JSON 对象。')
  const id = readString(value.id, `${path}.id`, issues)
  const pronunciation = readPronunciation(value, path, issues)
  if (id === null || pronunciation === null) return null
  if (pronunciation.pinyin.length < 2) {
    return addIssue(issues, `${path}.pinyin`, '多音节词语至少有两个音节。')
  }
  const [first, second, ...rest] = pronunciation.pinyin
  return { id, ...pronunciation, pinyin: [first, second, ...rest] }
}

const readToken: ItemReader<PassageToken> = (value, path, issues) => {
  if (!isObject(value)) return addIssue(issues, path, '短文片段需要 JSON 对象。')
  if (value.kind === 'separator') {
    if (typeof value.text !== 'string' || !separatorText.test(value.text)) {
      return addIssue(issues, `${path}.text`, '分隔片段应为标点、符号或空白。')
    }
    return { kind: 'separator', text: value.text }
  }
  if (value.kind !== 'reading') {
    return addIssue(issues, `${path}.kind`, '片段类型应为 reading 或 separator。')
  }
  const pronunciation = readPronunciation(value, path, issues)
  if (pronunciation === null) return null
  const [first, ...rest] = pronunciation.pinyin
  return { kind: 'reading', ...pronunciation, pinyin: [first, ...rest] }
}

function getScoredPassage(passage: Passage): ScoredPassage {
  const parts: string[] = []
  let characterCount = 0
  for (const [tokenIndex, token] of passage.tokens.entries()) {
    if (token.kind === 'reading') {
      const characters = [...token.text]
      for (const [index, character] of characters.entries()) {
        if (!hanCharacter.test(character)) continue
        characterCount += 1
        if (characterCount === EXAM_RULES.passageCharacterCount) {
          const characterOffset = index + 1
          parts.push(characters.slice(0, characterOffset).join(''))
          return { text: parts.join(''), end: { tokenIndex, characterOffset } }
        }
      }
    }
    parts.push(token.text)
  }
  throw new Error(`短文至少需要 ${EXAM_RULES.passageCharacterCount} 个汉字。`)
}

const readPassage: ItemReader<Passage> = (value, path, issues) => {
  if (!isObject(value)) return addIssue(issues, path, '短文条目需要 JSON 对象。')
  const id = readString(value.id, `${path}.id`, issues)
  const title = readString(value.title, `${path}.title`, issues)
  const tokens = readArray(value.tokens, readToken, `${path}.tokens`, issues)
  if (id === null || title === null || tokens === null) return null
  const passage = { id, title, tokens }
  try {
    getScoredPassage(passage)
  } catch (error) {
    return addIssue(issues, `${path}.tokens`, (error as Error).message)
  }
  return passage
}

const readTopic: ItemReader<Topic> = (value, path, issues) => {
  if (!isObject(value)) return addIssue(issues, path, '话题条目需要 JSON 对象。')
  const id = readString(value.id, `${path}.id`, issues)
  const title = readString(value.title, `${path}.title`, issues)
  const exampleOutline = readArray(value.exampleOutline, readString, `${path}.exampleOutline`, issues)
  if (id === null || title === null || exampleOutline === null) return null
  if (!exampleOutline.length) {
    return addIssue(issues, `${path}.exampleOutline`, '至少填写一个示例提纲要点。')
  }
  return { id, title, exampleOutline }
}

function readItems<Item extends { id: string }>(
  value: unknown,
  read: ItemReader<Item>,
  issues: BankIssue[],
): Item[] {
  const seen = new Set<string>()
  return (
    readArray(
      value,
      (entry, path, entryIssues) => {
        const item = read(entry, path, entryIssues)
        if (item === null) return null
        if (seen.has(item.id)) return addIssue(entryIssues, `${path}.id`, '同类题库中的 ID 必须唯一。')
        seen.add(item.id)
        return item
      },
      '$.items',
      issues,
    ) ?? []
  )
}

function shuffle<Item>(items: readonly Item[]): Item[] {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const otherIndex = Math.floor(Math.random() * (index + 1))
    const item = shuffled[index]
    shuffled[index] = shuffled[otherIndex]
    shuffled[otherIndex] = item
  }
  return shuffled
}

function takeDistinct<Item>(
  items: readonly Item[],
  count: number,
  key: (item: Item) => string,
): Item[] {
  const drawn: Item[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const identifier = key(item)
    if (seen.has(identifier)) continue
    seen.add(identifier)
    drawn.push(item)
    if (drawn.length === count) break
  }
  return drawn
}

function selectBySyllableCount(items: readonly Multisyllable[]) {
  const target = EXAM_RULES.multisyllableSyllableCount
  const seen = new Set<string>()
  const lastItemIndex: (number | undefined)[] = Array(target + 1)
  lastItemIndex[0] = -1
  let best = 0

  for (const [index, item] of items.entries()) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const syllables = item.pinyin.length
    for (let sum = target; sum >= syllables; sum -= 1) {
      if (lastItemIndex[sum] !== undefined || lastItemIndex[sum - syllables] === undefined) continue
      lastItemIndex[sum] = index
      best = Math.max(best, sum)
    }
    if (best === target) break
  }

  const selected: Multisyllable[] = []
  for (let sum = best; sum > 0; ) {
    const item = items[lastItemIndex[sum]!]
    selected.push(item)
    sum -= item.pinyin.length
  }
  return { items: selected.reverse(), syllableCount: best }
}

function readFileItems(value: unknown, kind: QuestionKind, issues: BankIssue[]): BankFile {
  const schemaVersion = BANK_SCHEMA_VERSION
  switch (kind) {
    case 'monosyllables':
      return { schemaVersion, kind, items: readItems(value, readMonosyllable, issues) }
    case 'multisyllables':
      return { schemaVersion, kind, items: readItems(value, readMultisyllable, issues) }
    case 'passages':
      return { schemaVersion, kind, items: readItems(value, readPassage, issues) }
    case 'topics':
      return { schemaVersion, kind, items: readItems(value, readTopic, issues) }
  }
}

function checkExamReadiness(file: BankFile): string | undefined {
  switch (file.kind) {
    case 'monosyllables':
      if (new Set(file.items.map(({ text }) => text)).size < EXAM_RULES.monosyllableCount) {
        return `至少需要 ${EXAM_RULES.monosyllableCount} 个不同汉字。`
      }
      break
    case 'multisyllables':
      if (selectBySyllableCount(file.items).syllableCount !== EXAM_RULES.multisyllableSyllableCount) {
        return `题库需要能在不重复选词的情况下组成 ${EXAM_RULES.multisyllableSyllableCount} 个音节。`
      }
      break
    case 'passages':
      if (!file.items.length) return '至少需要一篇短文。'
      break
    case 'topics':
      if (new Set(file.items.map(({ title }) => title)).size < 2) return '至少需要两个不同的话题标题。'
      break
  }
}

function validateFile(input: unknown): BankFileResult {
  if (!isObject(input)) return { ok: false, issues: [{ path: '$', message: '题库需要 JSON 对象。' }] }
  const issues: BankIssue[] = []
  if (input.schemaVersion !== BANK_SCHEMA_VERSION) {
    issues.push({ path: '$.schemaVersion', message: `题库版本应为 ${BANK_SCHEMA_VERSION}。` })
  }
  if (!isQuestionKind(input.kind)) {
    issues.push({ path: '$.kind', message: '未知的题库类别。' })
    return { ok: false, issues }
  }
  const file = readFileItems(input.items, input.kind, issues)
  if (issues.length) return { ok: false, issues }
  const readinessIssue = checkExamReadiness(file)
  if (readinessIssue) {
    return { ok: false, issues: [{ path: '$.items', message: readinessIssue }] }
  }
  return { ok: true, file }
}

const builtInBank = [monosyllablesJson, multisyllablesJson, passagesJson, topicsJson].reduce<QuestionBank>(
  (bank, input) => {
    const result = validateFile(input)
    if (!result.ok) {
      const issue = result.issues[0]
      throw new Error(`内置题库 ${input.kind} 的 ${issue.path} 无效。${issue.message}`)
    }
    return { ...bank, [result.file.kind]: result.file.items }
  },
  { monosyllables: [], multisyllables: [], passages: [], topics: [] },
)

export const createBankService: CreateBankService = (storage) => {
  async function load(): Promise<QuestionBank> {
    let bank = structuredClone(builtInBank)
    for (const input of await storage.listCustomBankFiles()) {
      const result = validateFile(input)
      if (result.ok) bank = { ...bank, [result.file.kind]: result.file.items }
    }
    return bank
  }

  return {
    load,
    validateFile,
    async importJson(json) {
      let input: unknown
      try {
        input = JSON.parse(json.replace(/^\uFEFF/u, ''))
      } catch {
        return { ok: false, issues: [{ path: '$', message: '无法读取 JSON，请检查括号、逗号和引号。' }] }
      }
      const result = validateFile(input)
      if (result.ok) await storage.saveCustomBankFile(result.file)
      return result
    },
    async exportJson(kind) {
      const bank = await load()
      const file = { schemaVersion: BANK_SCHEMA_VERSION, kind, items: bank[kind] }
      return `${JSON.stringify(file, null, 2)}\n`
    },
    createExam(bank) {
      const monosyllables = takeDistinct(shuffle(bank.monosyllables), EXAM_RULES.monosyllableCount, (item) => item.text)
      const multisyllables = selectBySyllableCount(shuffle(bank.multisyllables))
      const [passage] = shuffle(bank.passages)
      const [firstTopic, secondTopic] = takeDistinct(shuffle(bank.topics), 2, (topic) => topic.title)
      if (
        monosyllables.length !== EXAM_RULES.monosyllableCount ||
        multisyllables.syllableCount !== EXAM_RULES.multisyllableSyllableCount ||
        !passage ||
        !secondTopic
      ) {
        throw new Error('题库尚未达到完整模拟的出题要求。')
      }
      return [
        { kind: 'monosyllables', items: monosyllables },
        { kind: 'multisyllables', items: multisyllables.items },
        { kind: 'passages', passage },
        { kind: 'topics', choices: [firstTopic, secondTopic] },
      ]
    },
    createPractice(bank, request) {
      if (request.kind === 'passages') {
        const passage = request.passageId
          ? bank.passages.find((item) => item.id === request.passageId)
          : shuffle(bank.passages)[0]
        return passage ? { kind: 'passages', passage } : null
      }
      if (request.kind === 'topics') {
        const topic = request.topicId
          ? bank.topics.find((item) => item.id === request.topicId)
          : shuffle(bank.topics)[0]
        return topic ? { kind: 'topics', choices: [topic] } : null
      }

      const tags = new Set(request.tags)
      const source = request.wrongAnswers?.map(({ id, text, pinyin, tags }) => ({ id, text, pinyin, tags }))
        ?? bank[request.kind]
      const matches = shuffle(tags.size ? source.filter((item) => item.tags.some((tag) => tags.has(tag))) : source)
      if (request.kind === 'monosyllables') {
        const items = matches
          .filter((item): item is Monosyllable => item.pinyin.length === 1)
          .slice(0, EXAM_RULES.monosyllableCount)
        return items.length ? { kind: 'monosyllables', items } : null
      }
      const multisyllables = matches.filter((item): item is Multisyllable => item.pinyin.length >= 2)
      if (!multisyllables.length) return null
      const selected = selectBySyllableCount(multisyllables).items
      return { kind: 'multisyllables', items: selected.length ? selected : [multisyllables[0]] }
    },
    getScoredPassage,
  }
}
