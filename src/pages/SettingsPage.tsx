import { useState } from 'react'
import type { FormEvent } from 'react'
import { PageHeading, errorMessage } from '../components/workbench'
import type { PageProps } from '../types/contracts'
import type { AiSettings } from '../types/psc'

const emptySettings: AiSettings = { baseUrl: '', apiKey: '', transcriptionModel: '', chatModel: '' }

function readSettings(services: PageProps['services']) {
  try {
    const ai = services.settings.load().ai
    return { ai, configured: services.ai.isConfigured(ai), error: '' }
  } catch (error) {
    return { ai: emptySettings, configured: false, error: errorMessage(error, '无法读取本地设置。') }
  }
}

export function SettingsPage({ services }: PageProps) {
  const [initial] = useState(() => readSettings(services))
  const [ai, setAi] = useState(initial.ai)
  const [configured, setConfigured] = useState(initial.configured)
  const [error, setError] = useState(initial.error)
  const [saved, setSaved] = useState(false)

  function edit(key: keyof AiSettings, value: string) {
    setAi((previous) => ({ ...previous, [key]: value }))
    setSaved(false)
    setError('')
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const settings = {
      baseUrl: ai.baseUrl.trim(),
      apiKey: ai.apiKey.trim(),
      transcriptionModel: ai.transcriptionModel.trim(),
      chatModel: ai.chatModel.trim(),
    }
    if (settings.apiKey && (!settings.baseUrl || !settings.transcriptionModel || !settings.chatModel)) {
      setError('填写密钥后，请同时设置接口地址、转写模型和点评模型。')
      return
    }
    try {
      services.settings.save({ ai: settings })
      setAi(settings)
      setConfigured(services.ai.isConfigured(settings))
      setError('')
      setSaved(true)
    } catch (reason) {
      setError(errorMessage(reason, '配置保存失败。'))
    }
  }

  return (
    <>
      <PageHeading title="设置" description="管理可选的语音转写与模型点评接口。" />
      <form className="surface setup-panel settings-panel" onSubmit={save}>
        <div className="setup-title">
          <h2>兼容语音与点评接口</h2>
          <span className="tag">{configured ? 'AI 已配置' : '离线练习'}</span>
        </div>
        <p className="field-help">密钥保存在当前浏览器。只有在复盘中手动发起分析时，录音才会发送到你填写的接口。</p>
        <label className="field">
          <span>Base URL</span>
          <input type="url" value={ai.baseUrl} spellCheck={false} autoComplete="off" onChange={(event) => edit('baseUrl', event.target.value)} />
          <small>填写 HTTPS 或本机 HTTP 的 API 根地址，包括服务使用的版本路径。</small>
        </label>
        <label className="field">
          <span>API Key</span>
          <input type="password" value={ai.apiKey} autoComplete="off" spellCheck={false} onChange={(event) => edit('apiKey', event.target.value)} />
          <small>留空可关闭辅助分析，录音和专项练习继续在本地使用。</small>
        </label>
        <div className="field-columns">
          <label className="field">
            <span>转写模型</span>
            <input type="text" value={ai.transcriptionModel} spellCheck={false} onChange={(event) => edit('transcriptionModel', event.target.value)} />
          </label>
          <label className="field">
            <span>点评模型</span>
            <input type="text" value={ai.chatModel} spellCheck={false} onChange={(event) => edit('chatModel', event.target.value)} />
          </label>
        </div>
        {error && <p className="text-error" role="alert">{error}</p>}
        <div className="button-group">
          <button className="button button-primary" type="submit">保存设置</button>
          {saved && <span className="text-success" role="status">设置已保存</span>}
        </div>
      </form>
    </>
  )
}
