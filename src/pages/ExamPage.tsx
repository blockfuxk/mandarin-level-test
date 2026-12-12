import { useCallback, useRef, useState } from 'react'
import { AudioMeter, useAudioCapture } from '../components/audioUI'
import { RecordingRun } from '../components/RecordingRun'
import { QueryNotice, StageProgress, errorMessage, useLocalQuery } from '../components/workbench'
import type { AudioRecorder, PageProps } from '../types/contracts'

function MicCheck({ services, onPass }: Pick<PageProps, 'services'> & { onPass: () => void }) {
  const { recorder, snapshot, isCurrent } = useAudioCapture(services.createAudioRecorder)
  const request = useRef<AudioRecorder | null>(null)
  const passed = useRef(false)
  const [message, setMessage] = useState('')
  const testing = snapshot.status === 'testing'
  const requesting = snapshot.status === 'requesting'
  const error = snapshot.error?.message ?? message

  async function enable() {
    if (!recorder || !isCurrent(recorder) || request.current === recorder || passed.current) return
    request.current = recorder
    setMessage('')
    try {
      await recorder.startTest()
    } catch (reason) {
      if (isCurrent(recorder)) setMessage(errorMessage(reason, '试音失败，请检查麦克风后重试。'))
    } finally {
      if (request.current === recorder) request.current = null
    }
  }

  function pass() {
    if (passed.current || !recorder || !isCurrent(recorder) || recorder.getSnapshot().status !== 'testing') return
    passed.current = true
    recorder.stopTest()
    onPass()
  }

  return (
    <>
      <StageProgress step={0} />
      <section className="surface mic-check" aria-labelledby="mic-heading">
        <div className="mic-emblem" aria-hidden="true"><span /><span /><span /><span /><span /></div>
        <div>
          <p className="step-kicker">考试准备</p>
          <h1 id="mic-heading">麦克风试音</h1>
          <p>请使用平常说话的音量读出下面这句话，观察电平和爆音提示。</p>
        </div>
        <p className="test-sentence">我正在参加普通话水平测试。</p>
        <AudioMeter level={snapshot.level} />
        {error && <p className="text-error" role="alert">{error}</p>}
        {requesting && <p role="status">请在浏览器提示中允许使用麦克风。</p>}
        <div className="button-group">
          {testing ? (
            <button className="button button-primary" type="button" onClick={pass}>试音通过，开始考试</button>
          ) : (
            <button className="button button-primary" type="button" disabled={!recorder || requesting} onClick={() => void enable()}>
              {requesting ? '等待授权…' : error ? '重试麦克风' : '开启麦克风'}
            </button>
          )}
        </div>
      </section>
    </>
  )
}

export function ExamPage(props: PageProps) {
  const { services } = props
  const [passed, setPassed] = useState(false)
  const loadQuestions = useCallback(async () => services.bank.createExam(await services.bank.load()), [services.bank])
  const { result, reload } = useLocalQuery(loadQuestions)

  if (result.status === 'loading') return <QueryNotice title="正在准备模拟试卷…" />
  if (result.status === 'error') return <QueryNotice title="无法生成模拟试卷" error={result.message} retry={reload} />
  if (!passed) return <MicCheck services={services} onPass={() => setPassed(true)} />
  return <RecordingRun {...props} plan={{ mode: 'exam', questions: result.data }} />
}
