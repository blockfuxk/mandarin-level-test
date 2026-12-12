import { useCallback, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { PageHeading, QUESTION_INFO, QueryNotice, errorMessage, useLocalQuery } from '../components/workbench'
import type { BankIssue, PageProps } from '../types/contracts'
import { QUESTION_ORDER } from '../types/psc'
import type { QuestionKind } from '../types/psc'

type BankMessage = { type: 'success' | 'error'; text: string; issues?: BankIssue[] }

const bankNames = { monosyllables: '单音节字库', multisyllables: '多音节词库', passages: '朗读短文库', topics: '说话话题库' }

export function BankPage({ services }: PageProps) {
  const loadBank = useCallback(() => services.bank.load(), [services.bank])
  const { result, reload } = useLocalQuery(loadBank)
  const [message, setMessage] = useState<BankMessage | null>(null)
  const [busy, setBusy] = useState<'import' | QuestionKind | null>(null)
  const active = useRef(false)

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || active.current) return
    active.current = true
    setBusy('import')
    setMessage(null)
    try {
      const response = await services.bank.importJson(await file.text())
      if (!response.ok) {
        setMessage({ type: 'error', text: '导入校验失败，请检查 JSON 文件。', issues: response.issues })
        return
      }
      const { kind, items } = response.file
      setMessage({ type: 'success', text: `${bankNames[kind]}已覆盖导入 ${items.length} 条。` })
      reload()
    } catch (error) {
      setMessage({ type: 'error', text: errorMessage(error, '无法读取或保存题库文件。') })
    } finally {
      active.current = false
      setBusy(null)
    }
  }

  async function exportFile(kind: QuestionKind) {
    if (active.current) return
    active.current = true
    setBusy(kind)
    setMessage(null)
    try {
      const json = await services.bank.exportJson(kind)
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${kind}.json`
      document.body.append(link)
      try {
        link.click()
      } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (error) {
      setMessage({ type: 'error', text: errorMessage(error, '题库导出失败。') })
    } finally {
      active.current = false
      setBusy(null)
    }
  }

  return (
    <>
      <PageHeading title="题库管理" description="导出当前使用的题库，或导入自定义 JSON 更新对应类别。" />
      <section className="surface import-panel" aria-labelledby="import-heading">
        <div>
          <h2 id="import-heading">导入 JSON</h2>
          <p>导入成功后会覆盖文件 <code>kind</code> 对应的整类题库。</p>
        </div>
        <label className="button button-primary file-pick" data-disabled={busy !== null}>
          <input type="file" accept=".json,application/json" disabled={busy !== null} onChange={(event) => void importFile(event)} />
          <span aria-hidden="true">{busy === 'import' ? '正在导入…' : '选择 JSON 文件'}</span>
          <span className="sr-only">选择 JSON 文件导入并覆盖对应题库</span>
        </label>
      </section>
      {message && (
        <div className={`notice notice-${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>
          <div>
            <strong>{message.text}</strong>
            {message.issues && <ul className="bank-issues">
              {message.issues.map((issue, index) => <li key={index}><code>{issue.path}</code> {issue.message}</li>)}
            </ul>}
          </div>
        </div>
      )}
      <section className="work-section" aria-labelledby="bank-heading">
        <h2 className="section-title" id="bank-heading">当前题库</h2>
        {result.status === 'loading' && <QueryNotice title="正在读取题库…" />}
        {result.status === 'error' && <QueryNotice title="题库读取失败" error={result.message} retry={reload} />}
        {result.status === 'ready' && <ul className="record-list surface">
          {QUESTION_ORDER.map((kind) => (
            <li className="bank-row" key={kind}>
              <div className="row-icon-title">
                <span className="kind-icon" data-kind={kind} aria-hidden="true">{QUESTION_INFO[kind].icon}</span>
                <div><strong>{bankNames[kind]}</strong><p><code>{kind}.json</code></p></div>
              </div>
              <span className="record-status">{result.data[kind].length} 条</span>
              <button className="button button-secondary" type="button" disabled={busy !== null} aria-label={`导出${bankNames[kind]} JSON`} onClick={() => void exportFile(kind)}>
                {busy === kind ? '正在导出…' : '导出 JSON'}
              </button>
            </li>
          ))}
        </ul>}
      </section>
    </>
  )
}
