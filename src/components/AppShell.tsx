import type { AppRoute, AppShellProps } from '../types/contracts'

const navigation = [
  { route: { page: 'home' }, text: '练习工作台', icon: '▦' },
  { route: { page: 'exam' }, text: '全真模拟', icon: '◎' },
  { route: { page: 'practice' }, text: '专项练习', icon: '▤' },
  { route: { page: 'wrong-book' }, text: '我的错题本', icon: '☆' },
  { route: { page: 'bank' }, text: '题库管理', icon: '▥' },
  { route: { page: 'settings' }, text: '设置', icon: '⚙' },
] as const satisfies readonly { route: AppRoute; text: string; icon: string }[]

function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      <span><strong>正音</strong><small>普通话水平测试</small></span>
    </span>
  )
}

export function AppShell({ navigate, route, children }: AppShellProps) {
  const skip = <a className="skip-link" href="#main-content">跳至主要内容</a>
  if (route.page === 'exam') {
    return (
      <div className="exam-shell">
        {skip}
        <header className="exam-top">
          <Brand />
          <button className="button button-secondary" type="button" onClick={() => navigate({ page: 'home' })}>退出模拟</button>
        </header>
        <main className="exam-main" id="main-content" tabIndex={-1}>{children}</main>
      </div>
    )
  }

  return (
    <div className="app-shell">
      {skip}
      <aside className="sidebar">
        <button className="brand-button" type="button" onClick={() => navigate({ page: 'home' })} aria-label="正音首页"><Brand /></button>
        <nav className="side-nav" aria-label="主导航">
          {navigation.map(({ route: target, text, icon }) => (
            <button
              key={target.page}
              className="nav-item"
              type="button"
              aria-current={target.page === route.page ? 'page' : undefined}
              onClick={() => navigate(target)}
            >
              <span className="nav-icon" aria-hidden="true">{icon}</span>{text}
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <span aria-hidden="true" />
          <div><strong>本机存储</strong><p>练习记录保存在当前浏览器</p></div>
        </div>
      </aside>
      <main className="work-main" id="main-content" tabIndex={-1}>{children}</main>
    </div>
  )
}
