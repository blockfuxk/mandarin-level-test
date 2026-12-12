import { useCallback, useEffect, useState } from 'react'
import { createPronunciationPlayer } from './audio/pronunciation'
import { createAudioRecorder } from './audio/recorder'
import { AppShell } from './components/AppShell'
import { db } from './db'
import { BankPage } from './pages/BankPage'
import { ExamPage } from './pages/ExamPage'
import { HomePage } from './pages/HomePage'
import { PracticePage } from './pages/PracticePage'
import { ReviewPage } from './pages/ReviewPage'
import { SettingsPage } from './pages/SettingsPage'
import { WrongBookPage } from './pages/WrongBookPage'
import { ai } from './services/ai'
import { createBankService } from './services/bank'
import { estimateExamScore, getSuspectedItemIndices } from './services/scoring'
import { settings } from './services/settings'
import type { AppRoute, AppServices, PageProps } from './types/contracts'
import { QUESTION_ORDER } from './types/psc'

const services: AppServices = {
  createAudioRecorder,
  createPronunciationPlayer,
  getSuspectedItemIndices,
  estimateExamScore,
  db,
  settings,
  ai,
  bank: createBankService(db),
}

function readRoute(): AppRoute {
  const params = new URLSearchParams(location.search)
  const page = params.get('page')
  switch (page) {
    case 'exam':
    case 'wrong-book':
    case 'bank':
    case 'settings':
      return { page }
    case 'practice': {
      const kind = QUESTION_ORDER.find(item => item === params.get('kind'))
      return { page, request: kind ? { kind } : undefined }
    }
    case 'review': {
      const sessionId = params.get('sessionId')
      return sessionId ? { page, sessionId } : { page: 'home' }
    }
    default:
      return { page: 'home' }
  }
}

function routeSearch(route: AppRoute) {
  if (route.page === 'home') return ''
  const params = new URLSearchParams({ page: route.page })
  if (route.page === 'review') params.set('sessionId', route.sessionId)
  if (route.page === 'practice' && route.request) params.set('kind', route.request.kind)
  return `?${params}`
}

function Page({ route, ...props }: PageProps & { route: AppRoute }) {
  switch (route.page) {
    case 'home': return <HomePage {...props} />
    case 'exam': return <ExamPage {...props} />
    case 'practice': return <PracticePage {...props} request={route.request} />
    case 'review': return <ReviewPage {...props} sessionId={route.sessionId} />
    case 'wrong-book': return <WrongBookPage {...props} />
    case 'bank': return <BankPage {...props} />
    case 'settings': return <SettingsPage {...props} />
  }
}

export default function App() {
  const [{ route, revision }, setPage] = useState(() => ({ route: readRoute(), revision: 0 }))
  const show = useCallback((next: AppRoute) => {
    setPage(previous => ({ route: next, revision: previous.revision + 1 }))
    window.scrollTo(0, 0)
  }, [])
  const navigate = useCallback((next: AppRoute) => {
    const search = routeSearch(next)
    if (location.search !== search) history.pushState(null, '', location.pathname + search)
    show(next)
  }, [show])

  useEffect(() => {
    const restore = () => {
      const next = readRoute()
      if (routeSearch(next) !== routeSearch(route)) show(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [route, show])

  return (
    <AppShell route={route} navigate={navigate}>
      <Page key={revision} route={route} navigate={navigate} services={services} />
    </AppShell>
  )
}
