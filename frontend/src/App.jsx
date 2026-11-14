import { useEffect, useMemo, useRef, useState } from 'react'
import packageInfo from '../package.json'

const categories = [
  'Artificial Intelligence',
  'Psychology',
  'History',
  'Biology',
  'Design',
  'Computer Science',
  'Personal Finance',
]

const difficulties = ['Beginner', 'Intermediate', 'Advanced']
const TOKEN_KEY = 'topiq-access-token'
const GUIDE_KEY_PREFIX = 'topiq-guide-v2:'
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')
const walkthroughContent = {
  generate: {
    step: 1,
    title: 'Spin your first topic',
    description: 'Choose a subject above, then click Generate Topic to discover a focused idea.',
    target: 'generate',
  },
  select: {
    step: 2,
    title: 'Choose what to learn',
    description: 'When a topic appears, click Select Topic to add it to your Active Topics.',
    target: 'select',
  },
  mark: {
    step: 3,
    title: 'Track your learning',
    description: 'This is your active topic. After you have learned it, click Mark as Learned.',
    target: 'mark',
  },
  'learned-nav': {
    step: 4,
    title: 'Visit Learned Topics',
    description: 'Click Learned Topics in the navigation to see the topics you have completed.',
    target: 'learned-nav',
  },
  delete: {
    step: 5,
    title: 'Your learning archive',
    description: 'This section keeps your completed topics. You can remove one with its red Delete topic button. Click it to delete this walkthrough topic, or finish the tour without deleting it.',
    target: 'delete',
  },
}

const wait = (milliseconds) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds))

function getActivityWeeks(dailyCounts) {
  const today = new Date()
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()))
  const start = new Date(todayUtc)
  start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay())

  return Array.from({ length: 53 }, (_, weekIndex) => {
    const weekStart = new Date(start)
    weekStart.setUTCDate(start.getUTCDate() + weekIndex * 7)
    const days = Array.from({ length: 7 }, (_, dayIndex) => {
      const date = new Date(weekStart)
      date.setUTCDate(weekStart.getUTCDate() + dayIndex)
      const dateKey = date.toISOString().slice(0, 10)
      return {
        date,
        dateKey,
        count: date <= todayUtc ? dailyCounts[dateKey] || 0 : null,
      }
    })
    const firstOfMonth = days.find((day) => day.date.getUTCDate() === 1)
    return { days, month: firstOfMonth?.date.toLocaleString('en', { month: 'short', timeZone: 'UTC' }) || '' }
  })
}

async function apiRequest(path, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {})
  if (options.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers })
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

function PasswordInput({ id, label, value, onChange, autoComplete, minLength }) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} className="category-input auth-input" type="password" autoComplete={autoComplete}
        required minLength={minLength} maxLength={128} value={value}
        onChange={(event) => onChange(event.target.value)} />
    </>
  )
}

function getDifficulty(value) {
  return difficulties.includes(value) ? value : 'Intermediate'
}

function formatLearnedDate(value) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? `Learned on ${date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`
    : 'Learned date unavailable'
}

function DifficultyBadge({ difficulty }) {
  const level = getDifficulty(difficulty)
  return <span className={`difficulty-badge difficulty-${level.toLowerCase()}`}>{level}</span>
}

function AnalyticsIcon({ name }) {
  const paths = {
    beginner: (
      <>
        <path d="M12 20v-8" />
        <path d="M12 15c-4.5 0-7-2.5-7-7 4.5 0 7 2.5 7 7Z" />
        <path d="M12 12c0-4 2.2-6 6.5-6 0 4-2.2 6-6.5 6Z" />
      </>
    ),
    intermediate: (
      <>
        <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
        <path d="m3 12 9 4.5 9-4.5" />
        <path d="m3 16.5 9 4.5 9-4.5" />
      </>
    ),
    advanced: <path d="m12 2.8 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.4l6.3-.9L12 2.8Z" />,
    total: (
      <>
        <path d="M7 4h10v5.5a5 5 0 0 1-10 0V4Z" />
        <path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4" />
        <path d="M12 14.5V19m-4 2h8m-7-2h6" />
      </>
    ),
    distribution: (
      <>
        <path d="M11 3a9 9 0 1 0 9 9h-9V3Z" />
        <path d="M14 3.5V9h5.5A9 9 0 0 0 14 3.5Z" />
      </>
    ),
  }
  return (
    <svg className="analytics-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function LearningAnalytics({ analytics, loading, error }) {
  const [hoveredLevel, setHoveredLevel] = useState('')
  const levels = [
    { key: 'beginner', label: 'Beginner', icon: 'beginner' },
    { key: 'intermediate', label: 'Intermediate', icon: 'intermediate' },
    { key: 'advanced', label: 'Advanced', icon: 'advanced' },
  ]
  const total = analytics?.total_learned || 0
  const circumference = 2 * Math.PI * 48
  let offset = 0

  return (
    <section className="generator profile-panel analytics-panel" aria-label="Learning analytics">
      <div className="field-label">YOUR LEARNING ANALYTICS</div>
      {loading ? (
        <p className="analytics-message" role="status">Loading your learning statistics...</p>
      ) : error ? (
        <p className="analytics-message inline-error" role="alert">{error}</p>
      ) : (
        <>
          <div className="analytics-stats">
            {levels.map((level) => (
              <div className={`analytics-stat difficulty-${level.key}`} key={level.key}>
                <span className="analytics-stat-icon"><AnalyticsIcon name={level.icon} /></span>
                <div className="analytics-stat-copy">
                  <span>{level.label} Learned</span>
                  <strong>{analytics?.[level.key] || 0}</strong>
                </div>
              </div>
            ))}
            <div className="analytics-stat analytics-total">
              <span className="analytics-stat-icon"><AnalyticsIcon name="total" /></span>
              <div className="analytics-stat-copy">
                <span>Total Learned</span>
                <strong>{total}</strong>
              </div>
            </div>
          </div>
          <section className="analytics-chart-layout" aria-label="Learning distribution">
            <div className="analytics-distribution-heading">
              <span><AnalyticsIcon name="distribution" /></span>
              <h2>Learning Distribution</h2>
            </div>
            {total === 0 ? (
              <div className="analytics-empty">
                <p>Your difficulty breakdown will appear here as you learn topics.</p>
              </div>
            ) : (
              <div className="analytics-distribution-content">
                <div className="analytics-chart-wrap">
                  <svg className="analytics-chart" viewBox="0 0 120 120" role="group" aria-label="Learned topics by difficulty">
                    <circle className="analytics-chart-track" cx="60" cy="60" r="48" />
                    {levels.map((level) => {
                      const count = analytics?.[level.key] || 0
                      if (!count) return null
                      const length = (count / total) * circumference
                      const currentOffset = offset
                      offset += length
                      const percentage = Math.round((count / total) * 100)
                      return (
                        <circle
                          key={level.key}
                          className={`analytics-chart-segment difficulty-${level.key}`}
                          cx="60"
                          cy="60"
                          r="48"
                          strokeDasharray={`${length} ${circumference - length}`}
                          strokeDashoffset={-currentOffset}
                          tabIndex="0"
                          role="img"
                          aria-label={`${level.label}: ${count} topics, ${percentage}%`}
                          onMouseEnter={() => setHoveredLevel(level.key)}
                          onMouseLeave={() => setHoveredLevel('')}
                          onFocus={() => setHoveredLevel(level.key)}
                          onBlur={() => setHoveredLevel('')}
                        >
                          <title>{`${level.label}: ${count} topics (${percentage}%)`}</title>
                        </circle>
                      )
                    })}
                  </svg>
                  <div className="analytics-chart-center" aria-live="polite">
                    {hoveredLevel ? (() => {
                      const level = levels.find((item) => item.key === hoveredLevel)
                      const count = analytics?.[hoveredLevel] || 0
                      return (
                        <>
                          <strong>{Math.round((count / total) * 100)}%</strong>
                          <span>{level.label} - {count} {count === 1 ? 'topic' : 'topics'}</span>
                        </>
                      )
                    })() : (
                      <>
                        <strong>{total}</strong>
                        <span>Topics learned</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="analytics-legend" aria-label="Difficulty breakdown">
                  {levels.map((level) => {
                    const count = analytics?.[level.key] || 0
                    const percentage = Math.round((count / total) * 100)
                    return (
                      <div className="analytics-legend-item" key={level.key}>
                        <span className={`analytics-legend-dot difficulty-${level.key}`} />
                        <span className="analytics-legend-name">{level.label}</span>
                        <span className="analytics-legend-count">{count} {count === 1 ? 'topic' : 'topics'}</span>
                        <span className={`analytics-percentage-badge difficulty-${level.key}`}>{percentage}%</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  )
}

function LearningActivity({ activityWeeks, activityTotal }) {
  return (
    <section className="generator activity-panel" aria-label="Learning activity">
      <div className="activity-heading">
        <div><p className="field-label">YOUR CONSISTENCY</p><h2>Learning activity</h2></div>
        <span>{activityTotal} topics learned in the past year</span>
      </div>
      <div className="activity-scroll">
        <div className="activity-months" aria-hidden="true">
          {activityWeeks.map((week, index) => (
            <span key={index}>{week.month}</span>
          ))}
        </div>
        <div className="activity-grid" role="group" aria-label="Daily learned topics over the last year">
          {activityWeeks.map((week, weekIndex) => (
            <div className="activity-week" key={weekIndex}>
              {week.days.map((day) => (
                <span
                  key={day.dateKey}
                  className={`activity-day ${day.count === null ? 'activity-future' : `activity-level-${Math.min(day.count, 4)}`}`}
                  title={day.count === null ? '' : `${day.count} ${day.count === 1 ? 'topic' : 'topics'} learned on ${day.date.toLocaleDateString('en', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`}
                  aria-label={day.count === null ? undefined : `${day.count} ${day.count === 1 ? 'topic' : 'topics'} learned on ${day.dateKey}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="activity-legend"><span>Less</span>{[0, 1, 2, 3, 4].map((level) => <i className={`activity-day activity-level-${level}`} key={level} />)}<span>More</span></div>
    </section>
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
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [passwordLoading, setPasswordLoading] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordMessage, setPasswordMessage] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [page, setPage] = useState('generate')
  const [profileSection, setProfileSection] = useState('profile')
  const [avatarLoading, setAvatarLoading] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const avatarInputRef = useRef(null)
  const [category, setCategory] = useState(categories[0])
  const [customCategory, setCustomCategory] = useState('')
  const [difficulty, setDifficulty] = useState('Intermediate')
  const [topic, setTopic] = useState(null)
  const [recentTopics, setRecentTopics] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [activeTopic, setActiveTopic] = useState(null)
  const [learnedTopics, setLearnedTopics] = useState([])
  const [activityCounts, setActivityCounts] = useState({})
  const [profileAnalytics, setProfileAnalytics] = useState(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [analyticsError, setAnalyticsError] = useState('')
  const [walkthroughStep, setWalkthroughStep] = useState(null)
  const [walkthroughTopicId, setWalkthroughTopicId] = useState('')
  const [walkthroughRect, setWalkthroughRect] = useState(null)
  const [walkthroughTop, setWalkthroughTop] = useState(null)
  const walkthroughCardRef = useRef(null)
  const [deletingTopicId, setDeletingTopicId] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [confirmationAcknowledged, setConfirmationAcknowledged] = useState(false)
  const [confirmationLoading, setConfirmationLoading] = useState(false)
  const [confirmationError, setConfirmationError] = useState('')
  const [listLoading, setListLoading] = useState(false)
  const activityWeeks = useMemo(() => getActivityWeeks(activityCounts), [activityCounts])
  const activityTotal = useMemo(
    () => Object.values(activityCounts).reduce((total, count) => total + count, 0),
    [activityCounts],
  )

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
    if (!user?.email) {
      setWalkthroughStep(null)
      setWalkthroughTopicId('')
      return
    }
    try {
      setWalkthroughStep(window.localStorage.getItem(`${GUIDE_KEY_PREFIX}${user.email}`) === 'true' ? null : 'generate')
    } catch (storageError) {
      console.warn('Could not read the walkthrough preference.', storageError)
      setWalkthroughStep('generate')
    }
  }, [user?.email])

  useEffect(() => {
    if (!walkthroughStep || !user) {
      setWalkthroughRect(null)
      setWalkthroughTop(null)
      return
    }

    let frame = 0
    const updateSpotlight = () => {
      const target = document.querySelector(`[data-walkthrough-target="${walkthroughStep}"]`)
      if (!target) {
        setWalkthroughRect(null)
        setWalkthroughTop(null)
        return
      }

      const rect = target.getBoundingClientRect()
      setWalkthroughRect({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      })
      const cardHeight = walkthroughCardRef.current?.getBoundingClientRect().height || 180
      const preferredTop = rect.top > window.innerHeight / 2
        ? Math.max(16, rect.top - cardHeight - 16)
        : rect.bottom + 16
      const top = Math.max(16, Math.min(window.innerHeight - cardHeight - 16, preferredTop))
      setWalkthroughTop(top)
    }

    const target = document.querySelector(`[data-walkthrough-target="${walkthroughStep}"]`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    frame = window.requestAnimationFrame(updateSpotlight)
    const onViewportChange = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(updateSpotlight)
    }
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [walkthroughStep, user, page, topic, activeTopic, learnedTopics, listLoading])

  useEffect(() => {
    if (!walkthroughStep) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') finishWalkthrough()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [walkthroughStep])

  useEffect(() => {
    if (!token || (page !== 'active' && page !== 'learned')) return
    let cancelled = false
    setListLoading(true)
    setActionError('')
    const request = page === 'active'
      ? apiRequest('/api/topics/active', { token })
      : apiRequest('/api/topics/learned', { token })
    request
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

  useEffect(() => {
    if (!token || page !== 'profile' || profileSection !== 'dashboard') return
    let cancelled = false
    setProfileAnalytics(null)
    setAnalyticsLoading(true)
    setAnalyticsError('')
    Promise.all([
      apiRequest('/api/topics/analytics', { token }),
      apiRequest('/api/topics/activity', { token }),
    ])
      .then(([analytics, activity]) => {
        if (cancelled) return
        setProfileAnalytics(analytics)
        setActivityCounts(activity.daily_counts)
      })
      .catch((requestError) => {
        if (!cancelled) setAnalyticsError(requestError.message)
      })
      .finally(() => {
        if (!cancelled) setAnalyticsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token, page, profileSection])

  const selectedCategory = customCategory.trim() || category

  async function submitAuth(event) {
    event.preventDefault()
    setAuthLoading(true)
    setAuthError('')
    try {
      const data = await apiRequest(`/api/auth/${authMode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify(authMode === 'register'
          ? { username, email, password }
          : { email, password }),
      })
      try {
        window.localStorage.setItem(TOKEN_KEY, data.access_token)
      } catch {
        throw new Error('Could not save your login session in this browser.')
      }
      setToken(data.access_token)
      setUser({ username: data.username, email: data.email })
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
            difficulty,
            exclude_topics: recentTopics.slice(-10),
          }),
        }),
        wait(1400),
      ])
      setTopic(data)
      setRecentTopics((previous) => [...previous, data.topic].slice(-10))
      if (walkthroughStep === 'generate') setWalkthroughStep('select')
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
        body: JSON.stringify({ ...topic, difficulty: getDifficulty(topic.difficulty), category: selectedCategory }),
      })
      setActiveTopic(data.topic)
      setActionMessage('Added to your Active Topics.')
      if (walkthroughStep === 'select') {
        setWalkthroughTopicId(data.topic.id)
        setPage('active')
        setWalkthroughStep('mark')
      }
    } catch (requestError) {
      setActionError(requestError.message)
    }
  }

  async function markAsLearned() {
    if (!activeTopic) return
    setActionError('')
    setActionMessage('')
    try {
      const data = await apiRequest('/api/topics/learned', {
        token,
        method: 'POST',
        body: JSON.stringify({ topic_id: activeTopic.id }),
      })
      const learnedDifficulty = getDifficulty(data.topic.difficulty).toLowerCase()
      setProfileAnalytics((previous) => previous ? {
        ...previous,
        [learnedDifficulty]: previous[learnedDifficulty] + 1,
        total_learned: previous.total_learned + 1,
      } : previous)
      const learnedDate = new Date(data.topic.learned_at).toISOString().slice(0, 10)
      setActivityCounts((counts) => ({
        ...counts,
        [learnedDate]: (counts[learnedDate] || 0) + 1,
      }))
      setActiveTopic(null)
      setActionMessage('Moved to Learned Topics.')
      if (walkthroughStep === 'mark') setWalkthroughStep('learned-nav')
    } catch (requestError) {
      setActionError(requestError.message)
    }
  }

  function finishWalkthrough() {
    if (!user?.email) return
    try {
      window.localStorage.setItem(`${GUIDE_KEY_PREFIX}${user.email}`, 'true')
    } catch (storageError) {
      console.warn('Could not save the walkthrough preference.', storageError)
    }
    setWalkthroughStep(null)
    setWalkthroughTopicId('')
  }

  async function saveProfilePicture(imageData) {
    setAvatarLoading(true)
    setAvatarError('')
    try {
      const data = await apiRequest('/api/auth/profile-picture', {
        token,
        method: 'PUT',
        body: JSON.stringify({ image_data: imageData }),
      })
      setUser((currentUser) => ({ ...currentUser, ...data }))
    } catch (requestError) {
      setAvatarError(requestError.message)
    } finally {
      setAvatarLoading(false)
    }
  }

  async function handleProfilePictureChange(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setAvatarError('Choose a PNG, JPEG, GIF, or WebP image smaller than 2 MB.')
      return
    }

    setAvatarError('')
    try {
      const imageData = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result)
          else reject(new Error('Could not read the selected image.'))
        }
        reader.onerror = () => reject(reader.error || new Error('Could not read the selected image.'))
        reader.readAsDataURL(file)
      })
      await saveProfilePicture(imageData)
    } catch (readError) {
      setAvatarError(readError.message)
    }
  }

  function navigateTo(pageName) {
    if (pageName === 'profile') setProfileSection('profile')
    setPage(pageName)
    if (walkthroughStep === 'learned-nav' && pageName === 'learned') {
      setWalkthroughStep('delete')
    }
  }

  function requestConfirmation(nextConfirmation) {
    setConfirmation(nextConfirmation)
    setConfirmationAcknowledged(false)
    setConfirmationError('')
  }

  async function confirmDestructiveAction(event) {
    event.preventDefault()
    if (!confirmation || !confirmationAcknowledged || confirmationLoading) return
    setConfirmationLoading(true)
    setConfirmationError('')
    setActionError('')
    if (confirmation.kind === 'topic') setDeletingTopicId(confirmation.id)
    try {
      if (confirmation.kind === 'topic') {
        await apiRequest(`/api/topics/learned/${encodeURIComponent(confirmation.id)}`, {
          token,
          method: 'DELETE',
        })
        setLearnedTopics((topics) => topics.filter((learned) => learned.id !== confirmation.id))
        setActionMessage('Topic deleted from your learned topics.')
        if (walkthroughStep === 'delete' && confirmation.id === walkthroughTopicId) finishWalkthrough()
      } else {
        await apiRequest('/api/auth/account', { token, method: 'DELETE' })
        try {
          window.localStorage.removeItem(TOKEN_KEY)
          window.localStorage.removeItem(`${GUIDE_KEY_PREFIX}${user.email}`)
        } catch (storageError) {
          console.warn('Could not clear local account data after deletion.', storageError)
        }
        setToken('')
        setUser(null)
        setPage('generate')
        setTopic(null)
        setActiveTopic(null)
        setLearnedTopics([])
        setActivityCounts({})
        setActionMessage('')
        setWalkthroughStep(null)
        setWalkthroughTopicId('')
      }
      setConfirmation(null)
      setConfirmationAcknowledged(false)
    } catch (requestError) {
      setConfirmationError(requestError.message)
    } finally {
      setConfirmationLoading(false)
      setDeletingTopicId('')
    }
  }

  async function changePassword(event) {
    event.preventDefault()
    setPasswordError('')
    setPasswordMessage('')
    if (newPassword !== confirmNewPassword) {
      setPasswordError('Your new password and confirmation do not match.')
      return
    }
    setPasswordLoading(true)
    try {
      const data = await apiRequest('/api/auth/password', {
        token,
        method: 'PUT',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      })
      setPasswordMessage(data.message)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
    } catch (requestError) {
      setPasswordError(requestError.message)
    } finally {
      setPasswordLoading(false)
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
            <nav className="app-nav" aria-label="Main navigation">
              <button className={page === 'generate' ? 'active' : ''} onClick={() => navigateTo('generate')}>Discover</button>
              <button className={page === 'active' ? 'active' : ''} onClick={() => navigateTo('active')}>Active Topics</button>
              <button
                className={page === 'learned' ? 'active' : ''}
                onClick={() => navigateTo('learned')}
                data-walkthrough-target="learned-nav"
              >
                Learned Topics
              </button>
              <button
                className={`profile-nav-button ${page === 'profile' ? 'active' : ''}`}
                type="button"
                onClick={() => navigateTo('profile')}
                aria-label="Profile"
                title="Profile"
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="8" r="3.3" stroke="currentColor" strokeWidth="1.7" />
                  <path d="M5.2 20c.5-3.3 3.2-5.3 6.8-5.3s6.3 2 6.8 5.3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                </svg>
              </button>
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
              {authMode === 'register' && (
                <>
                  <label className="sr-only" htmlFor="account-username">Username</label>
                  <input
                    id="account-username"
                    className="category-input auth-input"
                    type="text"
                    autoComplete="username"
                    required
                    minLength={2}
                    maxLength={40}
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="Username"
                  />
                </>
              )}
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
              <div className="password-field">
                <input
                  id="account-password"
                  className="category-input auth-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                  required
                  minLength={8}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Password (at least 8 characters)"
                />
                <button
                  className="password-toggle"
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.7 10.7 0 0 1 12 5c5.5 0 9 7 9 7a15 15 0 0 1-3.1 3.8M6.2 6.2C3.9 7.8 3 12 3 12s3.5 7 9 7a10 10 0 0 0 3-.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                      <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.7" />
                    </svg>
                  )}
                </button>
              </div>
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
                  setShowPassword(false)
                }}>
                  {authMode === 'register' ? 'Log in' : 'Create an account'}
                </button>
              </p>
            </form>
          </>
        ) : page === 'profile' ? (
          <div className="account-workspace">
            <aside className="account-sidebar" aria-label="Account navigation">
              <div className="account-identity">
                <button
                  className="account-avatar"
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarLoading}
                  aria-label={avatarLoading ? 'Saving profile picture' : 'Choose profile picture'}
                >
                  {user.profile_picture_data ? (
                    <img src={user.profile_picture_data} alt="" />
                  ) : (
                    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
                      <circle cx="24" cy="24" r="21.5" />
                      <circle cx="24" cy="18" r="7" />
                      <path d="M10 40c1.6-7.3 6.7-11 14-11s12.4 3.7 14 11" />
                    </svg>
                  )}
                </button>
                <input
                  ref={avatarInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  onChange={handleProfilePictureChange}
                  aria-label="Upload a profile picture"
                />
                <button
                  className="avatar-edit-button"
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarLoading}
                >
                  {avatarLoading ? 'Saving photo...' : user.profile_picture_data ? 'Change photo' : 'Add photo'}
                </button>
                {user.profile_picture_data && (
                  <button
                    className="avatar-remove-button"
                    type="button"
                    onClick={() => saveProfilePicture(null)}
                    disabled={avatarLoading}
                  >
                    Remove photo
                  </button>
                )}
                <strong className="account-username">{user.username || user.email.split('@')[0]}</strong>
                {avatarError && <p className="inline-error avatar-error" role="alert">{avatarError}</p>}
              </div>
              <nav className="account-nav" aria-label="Profile sections">
                {[
                  ['profile', 'Profile'],
                  ['dashboard', 'Dashboard'],
                  ['privacy', 'Privacy / security'],
                ].map(([section, label]) => (
                  <button className={profileSection === section ? 'active' : ''} type="button" key={section} onClick={() => setProfileSection(section)}>{label}</button>
                ))}
              </nav>
              <button className="account-logout" type="button" onClick={logOut}>Log out</button>
              <span className="account-version">V {packageInfo.version}</span>
            </aside>
            <section className="account-content">
              {profileSection === 'profile' ? (
                <>
                  <div className="eyebrow"><span /> YOUR TOPIQ ACCOUNT</div>
                  <h1>Your <span>Profile</span></h1>
                  <p className="intro">Manage your account details.</p>
                  <section className="generator profile-panel" aria-label="Profile details">
                    <div className="field-label">ACCOUNT DETAILS</div>
                    <div className="profile-details">
                      <div>
                        <span>Username</span>
                        <strong>{user.username || user.email.split('@')[0]}</strong>
                      </div>
                      <div>
                        <span>Email address</span>
                        <strong>{user.email}</strong>
                      </div>
                    </div>
                  </section>
                </>
              ) : profileSection === 'dashboard' ? (
                <>
                  <div className="eyebrow"><span /> YOUR LEARNING JOURNEY</div>
                  <h1>Your <span>Dashboard</span></h1>
                  <p className="intro">A snapshot of your learning progress and consistency.</p>
                  <LearningAnalytics
                    analytics={profileAnalytics}
                    loading={analyticsLoading}
                    error={analyticsError}
                  />
                  <LearningActivity activityWeeks={activityWeeks} activityTotal={activityTotal} />
                </>
              ) : (
                <>
                  <div className="eyebrow"><span /> KEEP YOUR ACCOUNT SAFE</div>
                  <h1>Privacy <span>&amp; security</span></h1>
                  <p className="intro">Update your password or manage your account.</p>
                  <form className="generator profile-panel password-change-form" onSubmit={changePassword}>
                    <div className="field-label">CHANGE PASSWORD</div>
                    {[
                      ['current-password', 'Current password', currentPassword, setCurrentPassword, 'current-password'],
                      ['new-password', 'New password', newPassword, setNewPassword, 'new-password', 8],
                      ['confirm-new-password', 'Confirm new password', confirmNewPassword, setConfirmNewPassword, 'new-password', 8],
                    ].map(([id, label, value, onChange, autoComplete, minLength]) => (
                      <PasswordInput key={id} {...{ id, label, value, onChange, autoComplete, minLength }} />
                    ))}
                    {passwordError && <p className="inline-error" role="alert">{passwordError}</p>}
                    {passwordMessage && <p className="inline-success" role="status">{passwordMessage}</p>}
                    <button className="generate-button auth-submit" type="submit" disabled={passwordLoading}>
                      {passwordLoading ? 'Updating password...' : 'Update password'}
                    </button>
                  </form>
                  <section className="generator profile-panel danger-zone" aria-label="Delete account">
                    <div className="field-label">DANGER ZONE</div>
                    <p>Deleting your account permanently removes your profile and all active and learned topics.</p>
                    <button className="account-delete-button" type="button" onClick={() => requestConfirmation({ kind: 'account' })}>
                      Delete account
                    </button>
                  </section>
                </>
              )}
            </section>
          </div>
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

              <label className="field-label difficulty-label" htmlFor="difficulty">CHOOSE DIFFICULTY</label>
              <select
                id="difficulty"
                className="category-select difficulty-select"
                value={difficulty}
                onChange={(event) => setDifficulty(event.target.value)}
                disabled={loading}
              >
                {difficulties.map((level) => <option key={level} value={level}>{level}</option>)}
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
                data-walkthrough-target="generate"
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
                      <div className="topic-tags">
                        <DifficultyBadge difficulty={topic.difficulty} />
                        <span className="topic-category">{selectedCategory}</span>
                      </div>
                    </div>
                    <h2>{topic.topic}</h2>
                    <p>{topic.explanation}</p>
                    <div className="result-footer">
                      <span /> Freshly picked for your curious mind
                    </div>
                    <button
                      className="topic-action-button"
                      type="button"
                      onClick={selectTopic}
                      data-walkthrough-target="select"
                    >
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
                      <div className="topic-tags">
                        <DifficultyBadge difficulty={activeTopic.difficulty} />
                        <span className="topic-category">{activeTopic.category}</span>
                      </div>
                    </div>
                    <h2>{activeTopic.topic}</h2>
                    <p>{activeTopic.explanation}</p>
                    <div className="result-footer"><span /> Your active learning topic</div>
                    <button
                      className="topic-action-button"
                      type="button"
                      onClick={markAsLearned}
                      data-walkthrough-target="mark"
                    >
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
                    <article className="topic-result saved-topic learned-topic" key={learned.id}>
                      <div className="result-topline">
                        <span className="result-badge"><SparkleMark /> LEARNED</span>
                        <div className="topic-tags">
                          <DifficultyBadge difficulty={learned.difficulty} />
                          <span className="topic-category">{learned.category}</span>
                        </div>
                      </div>
                      <h2>{learned.topic}</h2>
                      <p>{learned.explanation}</p>
                      <div className="result-footer"><span /> Added to your learned topics</div>
                      <button
                        className="topic-delete-button"
                        type="button"
                        onClick={() => requestConfirmation({ kind: 'topic', id: learned.id, title: learned.topic })}
                        disabled={Boolean(deletingTopicId)}
                        data-walkthrough-target={walkthroughStep === 'delete' && learned.id === walkthroughTopicId ? 'delete' : undefined}
                      >
                        {deletingTopicId === learned.id ? 'Deleting...' : 'Delete topic'}
                      </button>
                      <div className="learned-date">{formatLearnedDate(learned.learned_at)}</div>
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
        <span>MADE BY LYCAN</span>
      </footer>
      {confirmation && (
        <div className="confirmation-backdrop">
          <form
            className="confirmation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmation-title"
            onSubmit={confirmDestructiveAction}
          >
            <div className="confirmation-icon" aria-hidden="true">!</div>
            <h2 id="confirmation-title">
              {confirmation.kind === 'account' ? 'Delete your account?' : 'Delete this topic?'}
            </h2>
            <p>
              {confirmation.kind === 'account'
                ? 'Your account and all learning data will be permanently deleted. You cannot undo this action.'
                : <>“{confirmation.title}” will be permanently removed from your learned topics.</>}
            </p>
            <label className="confirmation-acknowledgement">
              <input
                type="checkbox"
                checked={confirmationAcknowledged}
                onChange={(event) => setConfirmationAcknowledged(event.target.checked)}
              />
              <span>I understand this action cannot be undone.</span>
            </label>
            {confirmationError && <p className="inline-error" role="alert">{confirmationError}</p>}
            <div className="confirmation-actions">
              <button
                className="confirmation-cancel"
                type="button"
                onClick={() => {
                  setConfirmation(null)
                  setConfirmationAcknowledged(false)
                }}
                disabled={confirmationLoading}
              >
                Cancel
              </button>
              <button className="confirmation-delete" type="submit" disabled={!confirmationAcknowledged || confirmationLoading}>
                {confirmationLoading ? 'Deleting...' : 'Delete permanently'}
              </button>
            </div>
          </form>
        </div>
      )}
      {walkthroughStep && user && !checkingSession && (
        <div className="walkthrough-layer">
          {walkthroughRect ? (
            <>
              <div className="walkthrough-shade walkthrough-shade-top" style={{ height: Math.max(0, walkthroughRect.top - 8) }} />
              <div className="walkthrough-shade walkthrough-shade-bottom" style={{ top: walkthroughRect.top + walkthroughRect.height + 8 }} />
              <div
                className="walkthrough-shade walkthrough-shade-left"
                style={{ top: Math.max(0, walkthroughRect.top - 8), left: 0, width: Math.max(0, walkthroughRect.left - 8), height: walkthroughRect.height + 16 }}
              />
              <div
                className="walkthrough-shade walkthrough-shade-right"
                style={{ top: Math.max(0, walkthroughRect.top - 8), left: walkthroughRect.left + walkthroughRect.width + 8, height: walkthroughRect.height + 16 }}
              />
              <div
                className="walkthrough-spotlight"
                style={{
                  top: Math.max(0, walkthroughRect.top - 8),
                  left: Math.max(0, walkthroughRect.left - 8),
                  width: walkthroughRect.width + 16,
                  height: walkthroughRect.height + 16,
                }}
                aria-hidden="true"
              />
            </>
          ) : (
            <div className="walkthrough-shade walkthrough-shade-full" />
          )}
          <section
            className={`walkthrough-card ${walkthroughTop === null ? 'is-centered' : ''}`}
            key={walkthroughStep}
            ref={walkthroughCardRef}
            style={{ top: walkthroughTop === null ? undefined : walkthroughTop }}
            aria-label="Interactive first-time walkthrough"
          >
            <div className="walkthrough-card-topline">
              <span>YOUR FIRST LEARNING JOURNEY</span>
              <span>STEP {walkthroughContent[walkthroughStep].step} OF 5</span>
            </div>
            <div className="walkthrough-progress" aria-hidden="true">
              <span style={{ width: `${walkthroughContent[walkthroughStep].step * 20}%` }} />
            </div>
            <h2>{walkthroughContent[walkthroughStep].title}</h2>
            <p>{walkthroughContent[walkthroughStep].description}</p>
            <div className="walkthrough-card-actions">
              {walkthroughStep === 'delete' && (
                <button className="walkthrough-finish" type="button" onClick={finishWalkthrough}>
                  Finish without deleting
                </button>
              )}
              {walkthroughStep !== 'delete' && (
                <span className="walkthrough-hint">Follow the highlighted control to continue</span>
              )}
              <button className="guide-dismiss" type="button" onClick={finishWalkthrough}>Skip tour</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export default App
