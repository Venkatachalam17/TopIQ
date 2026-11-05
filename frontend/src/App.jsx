import { useEffect, useState } from 'react'

const categories = [
  'Artificial Intelligence',
  'Psychology',
  'History',
  'Biology',
  'Design',
  'Computer Science',
  'Personal Finance',
]

const TOKEN_KEY = 'topiq-access-token'

const wait = (milliseconds) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds))

async function apiRequest(path, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {})
  if (options.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(path, { ...options, headers })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.detail || 'Something went wrong. Please try again.')
  }
  return data
}

function SparkleMark() {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M16 3.5 19 13l9.5 3-9.5 3-3 9.5L13 19l-9.5-3L13 13l3-9.5Z"
        fill="currentColor"
      />
      <circle cx="25.5" cy="7" r="2" fill="currentColor" />
    </svg>
  )
}

function ThemeIcon({ theme }) {
  return theme === 'dark' ? (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function App() {
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem('topiq-theme') === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  const [token, setToken] = useState(() => {
    try {
      return window.localStorage.getItem(TOKEN_KEY) || ''
    } catch {
      return ''
    }
  })
  const [user, setUser] = useState(null)
  const [checkingSession, setCheckingSession] = useState(Boolean(token))
  const [authMode, setAuthMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [page, setPage] = useState('generate')
  const [category, setCategory] = useState(categories[0])
  const [customCategory, setCustomCategory] = useState('')
  const [topic, setTopic] = useState(null)
  const [recentTopics, setRecentTopics] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [activeTopic, setActiveTopic] = useState(null)
  const [learnedTopics, setLearnedTopics] = useState([])
  const [listLoading, setListLoading] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content',
      theme === 'dark' ? '#10120f' : '#f7f8f3',
    )
    try {
      window.localStorage.setItem('topiq-theme', theme)
    } catch (storageError) {
      console.warn('Could not save the theme preference.', storageError)
    }
  }, [theme])

  useEffect(() => {
    if (!token) {
      setCheckingSession(false)
      setUser(null)
      return
    }
    let cancelled = false
    apiRequest('/api/auth/me', { token })
      .then((data) => {
        if (!cancelled) setUser(data)
      })
      .catch(() => {
        if (!cancelled) {
          setToken('')
          setUser(null)
          try {
            window.localStorage.removeItem(TOKEN_KEY)
          } catch (storageError) {
            console.warn('Could not clear the expired session.', storageError)
          }
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingSession(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!token || (page !== 'active' && page !== 'learned')) return
    let cancelled = false
    setListLoading(true)
    setActionError('')
    const endpoint = page === 'active' ? '/api/topics/active' : '/api/topics/learned'
    apiRequest(endpoint, { token })
      .then((data) => {
        if (cancelled) return
        if (page === 'active') setActiveTopic(data.topic)
        else setLearnedTopics(data.topics)
      })
      .catch((requestError) => {
        if (!cancelled) setActionError(requestError.message)
      })
      .finally(() => {
        if (!cancelled) setListLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, page])

  const selectedCategory = customCategory.trim() || category

  async function submitAuth(event) {
    event.preventDefault()
    setAuthLoading(true)
    setAuthError('')
    try {
      const data = await apiRequest(`/api/auth/${authMode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      try {
        window.localStorage.setItem(TOKEN_KEY, data.access_token)
      } catch {
        throw new Error('Could not save your login session in this browser.')
      }
      setToken(data.access_token)
      setUser({ email: data.email })
      setPassword('')
    } catch (requestError) {
      setAuthError(requestError instanceof TypeError
        ? 'Could not reach TopIQ. Make sure the backend server is running.'
        : requestError.message)
    } finally {
      setAuthLoading(false)
    }
  }

  function logOut() {
    try {
      window.localStorage.removeItem(TOKEN_KEY)
    } catch (storageError) {
      console.warn('Could not clear the saved login session.', storageError)
    }
    setToken('')
    setUser(null)
    setPage('generate')
    setTopic(null)
  }

  async function generateTopic() {
    if (!selectedCategory || loading) return

    setLoading(true)
    setError('')
    setActionError('')
    setActionMessage('')
    setTopic(null)

    try {
      const [data] = await Promise.all([
        apiRequest('/api/generate', {
          token,
          method: 'POST',
          body: JSON.stringify({
            category: selectedCategory,
            exclude_topics: recentTopics.slice(-10),
          }),
        }),
        wait(1400),
      ])
      setTopic(data)
      setRecentTopics((previous) => [...previous, data.topic].slice(-10))
    } catch (requestError) {
      setError(requestError instanceof TypeError
        ? 'Could not reach TopIQ. Make sure the backend server is running.'
        : requestError.message)
    } finally {
      setLoading(false)
    }
  }

  async function selectTopic() {
    if (!topic) return
    setActionError('')
    setActionMessage('')
    try {
      const data = await apiRequest('/api/topics/select', {
        token,
        method: 'POST',
        body: JSON.stringify({ ...topic, category: selectedCategory }),
      })
      setActiveTopic(data.topic)
      setActionMessage('Added to your Active Topics.')
    } catch (requestError) {
      setActionError(requestError.message)
    }
  }

  async function markAsLearned() {
    if (!activeTopic) return
    setActionError('')
    setActionMessage('')
    try {
      await apiRequest('/api/topics/learned', {
        token,
        method: 'POST',
        body: JSON.stringify({ topic_id: activeTopic.id }),
      })
      setActiveTopic(null)
      setActionMessage('Moved to Learned Topics.')
    } catch (requestError) {
      setActionError(requestError.message)
    }
  }

  return (
    <div className="app-shell px-5" data-theme={theme}>
      <header className="app-header">
        <a className="brand" href="/" aria-label="TopIQ home" onClick={(event) => {
          event.preventDefault()
          setPage('generate')
        }}>
          <span className="brand-mark"><SparkleMark /></span>
          <span>TopIQ</span>
        </a>
        <div className="header-actions">
          {user && (
            <nav className="app-nav" aria-label="Your topics">
              <button className={page === 'generate' ? 'active' : ''} onClick={() => setPage('generate')}>Discover</button>
              <button className={page === 'active' ? 'active' : ''} onClick={() => setPage('active')}>Active Topics</button>
              <button className={page === 'learned' ? 'active' : ''} onClick={() => setPage('learned')}>Learned Topics</button>
              <button className="logout-button" onClick={logOut}>Log out</button>
            </nav>
          )}
          <span className="header-note"><span className="status-dot" /> A little curiosity, every day</span>
          <button
            className="theme-toggle"
            type="button"
            onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            <ThemeIcon theme={theme} />
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </header>

      <main className="app-main">
        {checkingSession ? (
          <section className="generator auth-panel"><p className="intro">Checking your account...</p></section>
        ) : !user ? (
          <>
            <div className="eyebrow"><span /> YOUR NEXT RABBIT HOLE AWAITS</div>
            <h1>{authMode === 'login' ? <>Welcome <span>back.</span></> : <>Join the <span>curious.</span></>}</h1>
            <p className="intro">Log in or create an account to save your learning journey.</p>
            <form className="generator auth-panel" onSubmit={submitAuth}>
              <div className="field-label">{authMode === 'register' ? 'CREATE YOUR ACCOUNT' : 'LOG IN TO TOPIQ'}</div>
              <label className="sr-only" htmlFor="account-email">Email</label>
              <input
                id="account-email"
                className="category-input auth-input"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Email address"
              />
              <label className="sr-only" htmlFor="account-password">Password</label>
              <input
                id="account-password"
                className="category-input auth-input"
                type="password"
                autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                required
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Password (at least 8 characters)"
              />
              {authError && <p className="inline-error" role="alert">{authError}</p>}
              <button className="generate-button auth-submit" type="submit" disabled={authLoading}>
                {authLoading ? 'Please wait...' : authMode === 'register' ? 'Create Account' : 'Log In'}
              </button>
              <p className="auth-switch">
                {authMode === 'register' ? 'Already have an account?' : 'New to TopIQ?'}
                {' '}
                <button type="button" onClick={() => {
                  setAuthMode((mode) => mode === 'login' ? 'register' : 'login')
                  setAuthError('')
                }}>
                  {authMode === 'register' ? 'Log in' : 'Create an account'}
                </button>
              </p>
            </form>
          </>
        ) : page === 'generate' ? (
          <>
            <div className="eyebrow"><span /> YOUR NEXT RABBIT HOLE AWAITS</div>
            <h1>What will you learn<br /><span>today?</span></h1>
            <p className="intro">Discover something new, one topic at a time.</p>

            <section className="generator" aria-label="Topic generator">
              <div className="field-label">PICK YOUR DIRECTION</div>
              <label className="sr-only" htmlFor="category">Suggested learning category</label>
              <select
                id="category"
                className="category-select"
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value)
                  setCustomCategory('')
                }}
                disabled={loading}
              >
                {categories.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>

              <div className="or-divider"><span /> OR MAKE IT YOURS <span /></div>

              <label className="sr-only" htmlFor="custom-category">Enter your own learning category</label>
              <input
                id="custom-category"
                className="category-input"
                type="text"
                value={customCategory}
                onChange={(event) => setCustomCategory(event.target.value.slice(0, 100))}
                placeholder="Type any subject you're curious about..."
                maxLength={100}
                disabled={loading}
              />

              <button
                className="generate-button"
                type="button"
                onClick={generateTopic}
                disabled={loading || !selectedCategory}
              >
                <SparkleMark />
                {loading ? 'Finding your next topic...' : topic ? 'Generate Another Topic' : 'Generate Topic'}
                {!loading && <span className="button-arrow" aria-hidden="true">→</span>}
              </button>

              <div className={`result-card ${loading ? 'is-spinning' : ''} ${topic ? 'has-topic' : ''}`} aria-live="polite" aria-busy={loading}>
                {loading ? (
                  <div className="rolling-state">
                    <div className="slot-window" aria-hidden="true">
                      <div className="slot-track">
                        <span>Something fascinating</span>
                        <span>A new idea</span>
                        <span>Something fascinating</span>
                        <span>A new idea</span>
                      </div>
                    </div>
                    <span className="rolling-caption">The wheels are turning...</span>
                  </div>
                ) : topic ? (
                  <article className="topic-result">
                    <div className="result-topline">
                      <span className="result-badge"><SparkleMark /> YOUR NEXT TOPIC</span>
                      <span className="topic-category">{selectedCategory}</span>
                    </div>
                    <h2>{topic.topic}</h2>
                    <p>{topic.explanation}</p>
                    <div className="result-footer">
                      <span /> Freshly picked for your curious mind
                    </div>
                    <button className="topic-action-button" type="button" onClick={selectTopic}>
                      Select Topic
                    </button>
                  </article>
                ) : error ? (
                  <div className="empty-state error-state" role="alert">
                    <span className="error-mark">!</span>
                    <p>{error}</p>
                  </div>
                ) : (
                  <div className="empty-state">
                    <span className="empty-sparkle"><SparkleMark /></span>
                    <p>Your next great idea is just a spin away.</p>
                  </div>
                )}
              </div>
              {(actionError || actionMessage) && (
                <p className={actionError ? 'inline-error' : 'inline-success'} role={actionError ? 'alert' : 'status'}>
                  {actionError || actionMessage}
                </p>
              )}
            </section>
            <p className="footnote"><span>✳</span> One small discovery can open up a whole new world.</p>
          </>
        ) : (
          <>
            <div className="eyebrow"><span /> YOUR LEARNING JOURNEY</div>
            <h1>{page === 'active' ? <>Active <span>Topic</span></> : <>Learned <span>Topics</span></>}</h1>
            <p className="intro">
              {page === 'active' ? 'Focus on one topic at a time.' : 'Look how far your curiosity has taken you.'}
            </p>
            <section className="generator topics-panel" aria-label={page === 'active' ? 'Active topic' : 'Learned topics'}>
              {listLoading ? (
                <div className="empty-state"><p>Loading your topics...</p></div>
              ) : actionError ? (
                <div className="empty-state error-state" role="alert"><span className="error-mark">!</span><p>{actionError}</p></div>
              ) : page === 'active' ? (
                activeTopic ? (
                  <article className="topic-result saved-topic">
                    <div className="result-topline">
                      <span className="result-badge"><SparkleMark /> CURRENTLY LEARNING</span>
                      <span className="topic-category">{activeTopic.category}</span>
                    </div>
                    <h2>{activeTopic.topic}</h2>
                    <p>{activeTopic.explanation}</p>
                    <div className="result-footer"><span /> Your active learning topic</div>
                    <button className="topic-action-button" type="button" onClick={markAsLearned}>
                      Mark as Learned
                    </button>
                  </article>
                ) : (
                  <div className="empty-state">
                    <span className="empty-sparkle"><SparkleMark /></span>
                    <p>No active topic yet. Discover a topic and select it to get started.</p>
                    <button className="text-action" type="button" onClick={() => setPage('generate')}>Discover a topic</button>
                  </div>
                )
              ) : learnedTopics.length ? (
                <div className="learned-list">
                  {learnedTopics.slice().reverse().map((learned) => (
                    <article className="topic-result saved-topic" key={learned.id}>
                      <div className="result-topline">
                        <span className="result-badge"><SparkleMark /> LEARNED</span>
                        <span className="topic-category">{learned.category}</span>
                      </div>
                      <h2>{learned.topic}</h2>
                      <p>{learned.explanation}</p>
                      <div className="result-footer"><span /> Added to your learned topics</div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <span className="empty-sparkle"><SparkleMark /></span>
                  <p>Your learned topics will appear here.</p>
                </div>
              )}
              {actionMessage && <p className="inline-success" role="status">{actionMessage}</p>}
            </section>
          </>
        )}
      </main>
      <footer className="app-footer">
        <span>MADE FOR THE CURIOUS</span>
      </footer>
    </div>
  )
}

export default App
