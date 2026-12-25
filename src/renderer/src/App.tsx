import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { calculatePrice } from '../../main/pricing/strategies'

type View =
  | 'dashboard'
  | 'sale'
  | 'purchase'
  | 'items'
  | 'parties'
  | 'metalRates'
  | 'jewellery'
  | 'operations'
  | 'reports'
  | 'admin'
type DraftLine = DocumentLineInput & { item: Item }
type ExportChannel = 'reports:export-stock-xlsx' | 'reports:export-stock-pdf'
type PaymentMode = 'cash' | 'upi' | 'card' | 'bank' | 'cheque'

function toDocumentLine({
  itemId,
  qtyMilli,
  ratePaise,
  discountBp,
  freeQtyMilli,
  lotNo,
  expiryDate
}: DraftLine): DocumentLineInput {
  return {
    itemId,
    qtyMilli,
    ratePaise,
    discountBp,
    freeQtyMilli,
    ...(lotNo ? { lotNo } : {}),
    ...(expiryDate ? { expiryDate } : {})
  }
}

const navigation: { id: View; label: string; icon: string }[] = [
  { id: 'dashboard', label: 'Overview', icon: '◫' },
  { id: 'sale', label: 'New sale', icon: '↗' },
  { id: 'purchase', label: 'New purchase', icon: '↙' },
  { id: 'items', label: 'Items & stock', icon: '▦' },
  { id: 'parties', label: 'Customers & suppliers', icon: '♙' },
  { id: 'metalRates', label: 'Metal rates', icon: '◇' },
  { id: 'jewellery', label: 'Jewellery work', icon: '♢' },
  { id: 'operations', label: 'Expenses & payments', icon: '₹' },
  { id: 'reports', label: 'GST reports', icon: '▤' },
  { id: 'admin', label: 'Users & data', icon: '⚙' }
]

function money(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(paise / 100)
}

function rupeesToPaise(value: string): number {
  const rupees = Number(value)
  if (!Number.isFinite(rupees) || rupees < 0) throw new Error('Enter a valid non-negative amount')
  const paise = Math.round(rupees * 100)
  if (!Number.isSafeInteger(paise)) throw new Error('Amount is too large')
  return paise
}

function signedRupeesToPaise(value: string): number {
  const rupees = Number(value)
  if (!Number.isFinite(rupees)) throw new Error('Enter a valid opening balance')
  const paise = Math.round(rupees * 100)
  if (!Number.isSafeInteger(paise)) throw new Error('Opening balance is too large')
  return paise
}

function quantityToMilli(value: string): number {
  const quantity = Number(value)
  if (!Number.isFinite(quantity) || quantity <= 0)
    throw new Error('Quantity must be greater than zero')
  const milli = Math.round(quantity * 1000)
  if (!Number.isSafeInteger(milli)) throw new Error('Quantity is too large')
  return milli
}

function multiplyMilliByPaise(quantityMilli: number, ratePaise: number): number {
  return Number((BigInt(quantityMilli) * BigInt(ratePaise) + 500n) / 1000n)
}

function formatQuantity(milli: number): string {
  return (milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })
}

function documentTypeLabel(type: DocumentSummary['type']): string {
  switch (type) {
    case 'sale':
      return 'Sale'
    case 'purchase':
      return 'Purchase'
    case 'sale_return':
      return 'Credit note'
    case 'purchase_return':
      return 'Debit note'
  }
}

function gramsToMilligrams(value: string): number {
  const grams = Number(value)
  if (!Number.isFinite(grams) || grams <= 0) throw new Error('Weight must be greater than zero')
  const milligrams = Math.round(grams * 1000)
  if (!Number.isSafeInteger(milligrams)) throw new Error('Weight is too large')
  return milligrams
}

function metalValuePaise(netWeightMg: number, ratePerGPaise: number): number {
  if (
    !Number.isSafeInteger(netWeightMg) ||
    netWeightMg <= 0 ||
    !Number.isSafeInteger(ratePerGPaise) ||
    ratePerGPaise <= 0
  ) {
    return 0
  }
  const value = (BigInt(netWeightMg) * BigInt(ratePerGPaise) + 500n) / 1000n
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Metal value is too large')
  return Number(value)
}

function percentageToBasisPoints(value: string, label: string): number {
  const percentage = Number(value)
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new Error(`${label} must be between 0 and 100%`)
  }
  return Math.round(percentage * 100)
}

function jewelleryMakingValue(value: string, type: JewelleryDetails['makingType']): number {
  return type === 'percent' ? percentageToBasisPoints(value, 'Making charge') : rupeesToPaise(value)
}

function priceDraftLine(
  line: DraftLine,
  jewellerySale: boolean
): {
  grossPaise: number
  discountPaise: number
  taxablePaise: number
} {
  if (jewellerySale && line.item.jewellery) {
    const pricing = calculatePrice({
      pricingModel: 'weight_based',
      qtyMilli: line.qtyMilli,
      salePricePaise: line.item.salePricePaise,
      discountBp: line.discountBp,
      netWeightMg: line.item.jewellery.netWeightMg,
      metalRatePaise: line.ratePaise,
      makingType: line.item.jewellery.makingType,
      makingValue: line.item.jewellery.makingValue,
      wastageBp: line.item.jewellery.wastageBp,
      stoneChargesPaise: line.item.jewellery.stoneChargesPaise
    })
    return {
      grossPaise: pricing.taxablePaise + pricing.calc.discountPaise,
      discountPaise: pricing.calc.discountPaise,
      taxablePaise: pricing.taxablePaise
    }
  }
  const grossPaise = multiplyMilliByPaise(line.qtyMilli, line.ratePaise)
  const discountPaise = Number((BigInt(grossPaise) * BigInt(line.discountBp) + 5000n) / 10000n)
  return { grossPaise, discountPaise, taxablePaise: grossPaise - discountPaise }
}

function App(): React.JSX.Element {
  const [authStatus, setAuthStatus] = useState<{
    accountExists: boolean
    authenticated: boolean
    currentUser: AuthenticatedUser | null
  } | null>(null)
  const [business, setBusiness] = useState<Business | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [parties, setParties] = useState<Party[]>([])
  const [documents, setDocuments] = useState<DocumentSummary[]>([])
  const [reports, setReports] = useState<ReportData | null>(null)
  const [operations, setOperations] = useState<OperationsData | null>(null)
  const [view, setView] = useState<View>('dashboard')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [showItemForm, setShowItemForm] = useState(false)
  const [showPartyForm, setShowPartyForm] = useState(false)
  const [editingDocumentId, setEditingDocumentId] = useState<string | null>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const state = await window.api.invoke('app:get')
      setError('')
      setBusiness(state.business)
      setSettings(state.settings ?? null)
      if (!state.business) return

      const [nextItems, nextParties, nextDocuments, nextReports, nextOperations] =
        await Promise.all([
          window.api.invoke('items:list'),
          window.api.invoke('parties:list'),
          window.api.invoke('documents:list'),
          window.api.invoke('reports:get'),
          window.api.invoke('operations:get')
        ])
      setItems(nextItems)
      setParties(nextParties)
      setDocuments(nextDocuments)
      setReports(nextReports)
      setOperations(nextOperations)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load business data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    window.api
      .invoke('auth:status')
      .then(async (status) => {
        if (!active) return
        setAuthStatus(status)
        if (!status.authenticated) return
        const state = await window.api.invoke('app:get')
        if (!active) return
        setBusiness(state.business)
        setSettings(state.settings ?? null)
        if (!state.business) return
        const [nextItems, nextParties, nextDocuments, nextReports, nextOperations] =
          await Promise.all([
            window.api.invoke('items:list'),
            window.api.invoke('parties:list'),
            window.api.invoke('documents:list'),
            window.api.invoke('reports:get'),
            window.api.invoke('operations:get')
          ])
        if (!active) return
        setItems(nextItems)
        setParties(nextParties)
        setDocuments(nextDocuments)
        setReports(nextReports)
        setOperations(nextOperations)
      })
      .catch((caught: unknown) => {
        if (active)
          setError(caught instanceof Error ? caught.message : 'Unable to load business data')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === 'F2' && (view === 'sale' || view === 'purchase')) {
        event.preventDefault()
        document.querySelector<HTMLSelectElement>('#line-item-search')?.focus()
      } else if (event.key === 'F4' && (view === 'sale' || view === 'purchase')) {
        event.preventDefault()
        document.querySelector<HTMLInputElement>('#payment-amount')?.focus()
      } else if (event.key === 'F9' && (view === 'sale' || view === 'purchase')) {
        event.preventDefault()
        document.querySelector<HTMLFormElement>('#document-form')?.requestSubmit()
      } else if (event.key === 'Escape') {
        setNotice('')
        setProfileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeys)
    return () => window.removeEventListener('keydown', handleKeys)
  }, [view])

  const itemLabel = settings?.labels.item ?? 'Item'
  const handleAuthenticated = async (user: AuthenticatedUser): Promise<void> => {
    setAuthStatus({ accountExists: true, authenticated: true, currentUser: user })
    await refresh()
  }
  const handleLogout = async (): Promise<void> => {
    try {
      await window.api.invoke('auth:logout')
      setAuthStatus({ accountExists: true, authenticated: false, currentUser: null })
      setBusiness(null)
      setSettings(null)
      setItems([])
      setParties([])
      setDocuments([])
      setReports(null)
      setOperations(null)
      setView('dashboard')
      setSearch('')
      setError('')
      setNotice('')
      setProfileMenuOpen(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to log out')
    }
  }
  const runFileAction = async (channel: ExportChannel, message: string): Promise<void> => {
    try {
      const result = await window.api.invoke(channel)
      if (!result.cancelled) setNotice(`${message}: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to export file')
    }
  }
  const runGstExport = async (
    channel: 'reports:export-gst' | 'reports:export-gst-json',
    period: string,
    message: string
  ): Promise<void> => {
    try {
      const result = await window.api.invoke(channel, period)
      if (!result.cancelled) setNotice(`${message}: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to export GST report')
    }
  }
  const runInvoiceExport = async (id: string): Promise<void> => {
    try {
      const result = await window.api.invoke('documents:export-pdf', id)
      if (!result.cancelled) setNotice(`A5 PDF saved: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to export invoice PDF')
    }
  }
  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return items
    return items.filter((item) =>
      [item.name, item.sku ?? '', item.barcode ?? '', item.hsn ?? '']
        .join(' ')
        .toLowerCase()
        .includes(query)
    )
  }, [items, search])

  if (loading) {
    return <div className="loading-screen">Loading your billing workspace...</div>
  }

  if (!authStatus) {
    return <div className="loading-screen">Checking your local account...</div>
  }

  if (!authStatus.authenticated) {
    return (
      <AuthScreen
        accountExists={authStatus.accountExists}
        onAuthenticated={handleAuthenticated}
        setError={setError}
        error={error}
      />
    )
  }

  if (!business) {
    return <SetupScreen onComplete={refresh} setError={setError} error={error} />
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">ক</div>
          <div>
            <strong>ক্যাশবাক্স</strong>
            <span>GST · Billing · Stock</span>
          </div>
        </div>

        <div className="business-switcher">
          <div className="business-avatar">{business.name.slice(0, 1).toUpperCase()}</div>
          <div className="business-summary">
            <strong>{business.name}</strong>
            <span>{business.gstin || `State ${business.stateCode}`}</span>
          </div>
          <span className="switcher-chevron">⌄</span>
        </div>

        <span className="nav-caption">WORKSPACE</span>
        <nav className="primary-nav" aria-label="Main navigation">
          {navigation
            .filter(
              (entry) =>
                (entry.id !== 'admin' ||
                  authStatus.currentUser?.role === 'owner' ||
                  authStatus.currentUser?.role === 'manager') &&
                ((entry.id !== 'metalRates' && entry.id !== 'jewellery') ||
                  business.profileKey === 'jeweller')
            )
            .map((entry) => (
              <button
                className={`nav-link ${view === entry.id ? 'active' : ''}`}
                key={entry.id}
                onClick={() => {
                  setView(entry.id)
                  setSearch('')
                }}
                type="button"
              >
                <span className="nav-icon">{entry.icon}</span>
                <span>{entry.label}</span>
                {entry.id === 'items' && items.length > 0 && (
                  <span className="nav-count">{items.length}</span>
                )}
              </button>
            ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="plan-card">
            <span className="plan-icon">✦</span>
            <strong>
              {business.profileKey === 'jeweller'
                ? 'Jewellery mode'
                : business.profileKey === 'medical'
                  ? 'Medical mode'
                  : 'FMCG mode'}
            </strong>
            <span>Profile-ready workspace</span>
          </div>
          <div className="sidebar-foot">Secure local database · SQLite</div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span className="crumb-slash">/</span>
            <strong>{navigation.find((entry) => entry.id === view)?.label}</strong>
          </div>
          <div className="topbar-actions">
            <label className="global-search">
              <span>⌕</span>
              <input
                ref={searchRef}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search items, SKU, barcode..."
                value={search}
              />
              <kbd>Ctrl K</kbd>
            </label>
            <button
              className="icon-button"
              onClick={() => void refresh()}
              title="Refresh"
              type="button"
            >
              ↻
            </button>
            <div className="profile-menu">
              <button
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open profile menu"
                className="user-avatar profile-button"
                onClick={() => setProfileMenuOpen((open) => !open)}
                type="button"
              >
                {authStatus.currentUser?.displayName.slice(0, 1).toUpperCase() || 'A'}
              </button>
              {profileMenuOpen && (
                <div className="profile-dropdown" role="menu">
                  <span className="profile-name">
                    {authStatus.currentUser?.displayName} · {authStatus.currentUser?.role}
                  </span>
                  {(authStatus.currentUser?.role === 'owner' ||
                    authStatus.currentUser?.role === 'manager') && (
                    <button
                      onClick={() => {
                        setView('admin')
                        setProfileMenuOpen(false)
                      }}
                      role="menuitem"
                      type="button"
                    >
                      <span aria-hidden="true">⚙</span> Users & data
                    </button>
                  )}
                  <button onClick={() => void handleLogout()} role="menuitem" type="button">
                    <span aria-hidden="true">↪</span> Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="page-content">
          {(error || notice) && (
            <div className={error ? 'alert alert-error' : 'alert alert-success'} role="status">
              <span>{error || notice}</span>
              <button
                aria-label="Dismiss message"
                onClick={() => {
                  setError('')
                  setNotice('')
                }}
                type="button"
              >
                ×
              </button>
            </div>
          )}

          {view === 'dashboard' && (
            <Dashboard
              business={business}
              documents={documents}
              reports={reports}
              setView={setView}
            />
          )}
          {(view === 'sale' || view === 'purchase') && (
            <DocumentWorkspace
              items={items}
              parties={parties}
              settings={settings}
              type={view}
              onCreated={(message) => {
                setNotice(message)
                void refresh()
              }}
              setError={setError}
            />
          )}
          {view === 'items' && (
            <ItemsPage
              items={items}
              filteredItems={filteredItems}
              itemLabel={itemLabel}
              canManage={
                authStatus.currentUser?.role === 'owner' ||
                authStatus.currentUser?.role === 'manager'
              }
              onNew={() => setShowItemForm(true)}
              onChanged={async (message) => {
                setNotice(message)
                await refresh()
              }}
              setError={setError}
            />
          )}
          {view === 'parties' && (
            <PartiesPage parties={parties} onNew={() => setShowPartyForm(true)} />
          )}
          {view === 'metalRates' && <MetalRatesPage setError={setError} setNotice={setNotice} />}
          {view === 'jewellery' && (
            <JewelleryOperationsPage
              items={items}
              parties={parties}
              onChanged={async (message) => {
                setNotice(message)
                await refresh()
              }}
              setError={setError}
            />
          )}
          {view === 'operations' && operations && (
            <OperationsPage
              data={operations}
              documents={documents}
              parties={parties}
              onChanged={async (message) => {
                setNotice(message)
                await refresh()
              }}
              setError={setError}
            />
          )}
          {view === 'reports' && (
            <ReportsPage
              reports={reports}
              documents={documents}
              canExport={
                authStatus.currentUser?.role === 'owner' ||
                authStatus.currentUser?.role === 'manager'
              }
              onExportGstExcel={(period) =>
                void runGstExport('reports:export-gst', period, 'GSTR-1 Excel saved')
              }
              onExportGstJson={(period) =>
                void runGstExport('reports:export-gst-json', period, 'GSTR-1 JSON saved')
              }
              onExportStockExcel={() =>
                void runFileAction('reports:export-stock-xlsx', 'Stock workbook saved')
              }
              onExportStockPdf={() =>
                void runFileAction('reports:export-stock-pdf', 'Stock PDF saved')
              }
              onEditDocument={(id) => setEditingDocumentId(id)}
              onExportInvoice={(id) => void runInvoiceExport(id)}
            />
          )}
          {view === 'admin' && (
            <AdminPage
              currentUser={authStatus.currentUser!}
              onRestored={async () => {
                await window.api.invoke('auth:logout')
                setAuthStatus(await window.api.invoke('auth:status'))
                setBusiness(null)
                setSettings(null)
                setItems([])
                setParties([])
                setDocuments([])
                setReports(null)
                setOperations(null)
                setView('dashboard')
              }}
              setError={setError}
              setNotice={setNotice}
            />
          )}
        </div>
      </main>

      {showItemForm && (
        <ItemForm
          settings={settings}
          onClose={() => setShowItemForm(false)}
          onSaved={async () => {
            setShowItemForm(false)
            setNotice(`${itemLabel} saved`)
            await refresh()
          }}
          setError={setError}
        />
      )}
      {showPartyForm && (
        <PartyForm
          onClose={() => setShowPartyForm(false)}
          onSaved={async () => {
            setShowPartyForm(false)
            setNotice('Party saved')
            await refresh()
          }}
          setError={setError}
        />
      )}
      {editingDocumentId && (
        <DocumentEditDialog
          documentId={editingDocumentId}
          items={items}
          parties={parties}
          onClose={() => setEditingDocumentId(null)}
          onSaved={async (message) => {
            setEditingDocumentId(null)
            setNotice(message)
            await refresh()
          }}
          setError={setError}
        />
      )}
    </div>
  )
}

function AuthScreen({
  accountExists,
  onAuthenticated,
  error,
  setError
}: {
  accountExists: boolean
  onAuthenticated: (user: AuthenticatedUser) => Promise<void>
  error: string
  setError: (message: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('')
  const [mode, setMode] = useState<'login' | 'recover'>('login')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [pendingUser, setPendingUser] = useState<AuthenticatedUser | null>(null)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      if (!accountExists) {
        if (password !== confirmation) throw new Error('The passwords do not match')
        const result = await window.api.invoke('auth:create', {
          name: name.trim(),
          username: username.trim(),
          password
        })
        setPendingUser(result.user)
        setRecoveryCode(result.recoveryCode)
      } else if (mode === 'recover') {
        if (password !== confirmation) throw new Error('The passwords do not match')
        const result = await window.api.invoke('auth:recover', {
          username: username.trim(),
          recoveryCode: recoveryCodeInput,
          newPassword: password
        })
        setPendingUser(result.user)
        setRecoveryCode(result.recoveryCode)
      } else {
        const user = await window.api.invoke('auth:login', { username: username.trim(), password })
        await onAuthenticated(user)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to verify your account')
    } finally {
      setSaving(false)
    }
  }

  if (recoveryCode && pendingUser) {
    return (
      <div className="setup-shell">
        <main className="setup-main recovery-main">
          <section className="setup-form recovery-card">
            <span className="eyebrow">SAVE THIS CODE NOW</span>
            <h2>Account recovery code</h2>
            <p>
              Keep this code somewhere private and separate from your computer. It is shown only
              once and can reset this account’s password.
            </p>
            <code className="recovery-code">{recoveryCode}</code>
            <button
              className="secondary-button recovery-copy"
              onClick={() => {
                void navigator.clipboard
                  .writeText(recoveryCode)
                  .then(() => setCopied(true))
                  .catch(() => setError('Copy was unavailable; select and copy the code manually'))
              }}
              type="button"
            >
              {copied ? 'Copied' : 'Copy recovery code'}
            </button>
            {error && <div className="alert alert-error">{error}</div>}
            <button
              className="primary-button setup-submit"
              onClick={() => void onAuthenticated(pendingUser)}
              type="button"
            >
              I have saved the code <span>→</span>
            </button>
          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="setup-shell">
      <div className="setup-aside">
        <div className="brand setup-brand">
          <div className="brand-mark">ক</div>
          <div>
            <strong>ক্যাশবাক্স</strong>
            <span>GST · Billing · Stock</span>
          </div>
        </div>
        <div className="setup-aside-content">
          <span className="eyebrow">YOUR BUSINESS, ORGANIZED</span>
          <h1>A clearer way to run your business.</h1>
          <p>Sign in to your local owner account to access this device’s billing workspace.</p>
          <div className="setup-feature-list">
            <span>
              <i>✓</i> GST-ready billing
            </span>
            <span>
              <i>✓</i> Local account access
            </span>
            <span>
              <i>✓</i> Business records stay on this device
            </span>
          </div>
        </div>
        <span className="setup-footer">Your account is local to this device.</span>
      </div>
      <main className="setup-main">
        <form className="setup-form auth-form" onSubmit={(event) => void submit(event)}>
          <span className="eyebrow">
            {!accountExists
              ? 'FIRST-TIME SETUP'
              : mode === 'recover'
                ? 'ACCOUNT RECOVERY'
                : 'SIGN IN'}
          </span>
          <h2>
            {!accountExists
              ? 'Create your owner account'
              : mode === 'recover'
                ? 'Reset your password'
                : 'Sign in to ক্যাশবাক্স'}
          </h2>
          <p>
            {!accountExists
              ? 'This local account protects access to the app on this device.'
              : mode === 'recover'
                ? 'Enter your saved recovery code and choose a new password.'
                : 'Enter your username and password to continue.'}
          </p>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          {!accountExists && (
            <label className="field">
              <span>Your name</span>
              <input
                autoComplete="name"
                autoFocus
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                required
                value={name}
              />
            </label>
          )}
          <label className="field">
            <span>Username</span>
            <input
              autoComplete="username"
              autoFocus={accountExists}
              maxLength={accountExists ? 100 : 40}
              minLength={accountExists ? undefined : 3}
              onChange={(event) => setUsername(event.target.value)}
              pattern={!accountExists ? '[A-Za-z0-9._-]+' : undefined}
              required
              value={username}
            />
          </label>
          {mode === 'recover' && accountExists && (
            <label className="field">
              <span>Recovery code</span>
              <input
                autoComplete="off"
                onChange={(event) => setRecoveryCodeInput(event.target.value)}
                required
                value={recoveryCodeInput}
              />
            </label>
          )}
          <label className="field">
            <span>{mode === 'recover' ? 'New password' : 'Password'}</span>
            <input
              autoComplete={accountExists && mode === 'login' ? 'current-password' : 'new-password'}
              maxLength={128}
              minLength={!accountExists || mode === 'recover' ? 10 : undefined}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          {(!accountExists || mode === 'recover') && (
            <>
              <label className="field">
                <span>Confirm password</span>
                <input
                  autoComplete="new-password"
                  maxLength={128}
                  minLength={10}
                  onChange={(event) => setConfirmation(event.target.value)}
                  required
                  type="password"
                  value={confirmation}
                />
              </label>
              <small className="auth-hint">
                Use at least 10 characters and keep it somewhere safe.
              </small>
            </>
          )}
          <button className="primary-button setup-submit" disabled={saving} type="submit">
            {saving
              ? 'Please wait...'
              : !accountExists
                ? 'Create owner account'
                : mode === 'recover'
                  ? 'Reset password'
                  : 'Sign in'}{' '}
            <span>→</span>
          </button>
          {accountExists && (
            <button
              className="text-button auth-mode-toggle"
              onClick={() => {
                setError('')
                setMode(mode === 'login' ? 'recover' : 'login')
              }}
              type="button"
            >
              {mode === 'login' ? 'Forgot password? Use recovery code' : 'Back to sign in'}
            </button>
          )}
          <small className="setup-privacy">
            Accounts are stored locally on this computer and do not sync to a cloud service.
          </small>
        </form>
      </main>
    </div>
  )
}

function PageHeading({
  eyebrow,
  title,
  description,
  action
}: {
  eyebrow: string
  title: string
  description: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  )
}

function Dashboard({
  business,
  documents,
  reports,
  setView
}: {
  business: Business
  documents: DocumentSummary[]
  reports: ReportData | null
  setView: (view: View) => void
}): React.JSX.Element {
  return (
    <>
      <PageHeading
        eyebrow="YOUR BUSINESS AT A GLANCE"
        title={`Good day, ${business.name}`}
        description="Here is what is happening across your billing and inventory."
      />
      <section className="metric-grid">
        <MetricCard
          label="Sales billed"
          value={money(reports?.sales.totalPaise ?? 0)}
          detail={`${reports?.sales.count ?? 0} finalized invoices`}
          icon="↗"
          tone="blue"
        />
        <MetricCard
          label="Purchases"
          value={money(reports?.purchases.totalPaise ?? 0)}
          detail={`${reports?.purchases.count ?? 0} purchase entries`}
          icon="↙"
          tone="violet"
        />
        <MetricCard
          label="Items in stock"
          value={String(reports?.inventory.itemCount ?? 0)}
          detail={`${reports?.inventory.lowStockCount ?? 0} below minimum stock`}
          icon="▦"
          tone="amber"
        />
        <MetricCard
          label="Net outstanding"
          value={money(reports?.outstanding.amountPaise ?? 0)}
          detail="Sales less purchases and payments"
          icon="₹"
          tone="green"
        />
      </section>

      <section className="dashboard-grid">
        <div className="panel recent-panel">
          <div className="panel-heading">
            <div>
              <h2>Recent documents</h2>
              <p>Your latest finalized activity</p>
            </div>
            <button className="text-button" onClick={() => setView('reports')} type="button">
              View reports <span>→</span>
            </button>
          </div>
          {documents.length === 0 ? (
            <EmptyState
              title="Your first invoice is one click away"
              detail="Create a sale or purchase to start building your business records."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>DOCUMENT</th>
                    <th>PARTY</th>
                    <th>DATE</th>
                    <th>STATUS</th>
                    <th className="align-right">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.slice(0, 6).map((document) => (
                    <tr key={document.id}>
                      <td>
                        <span className="doc-type-icon">
                          {document.type === 'sale' ? '↗' : '↙'}
                        </span>
                        <strong>{document.number}</strong>
                      </td>
                      <td>{document.partyName || 'Walk-in'}</td>
                      <td>{document.date}</td>
                      <td>
                        <span className="status-pill">{document.status}</span>
                      </td>
                      <td className="align-right amount-cell">{money(document.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="panel quick-panel">
          <div className="panel-heading">
            <div>
              <h2>Quick actions</h2>
              <p>Common tasks, ready when you are</p>
            </div>
          </div>
          <button className="quick-action" onClick={() => setView('sale')} type="button">
            <span className="quick-icon quick-blue">↗</span>
            <span>
              <strong>Create a sale</strong>
              <small>Bill a customer with GST</small>
            </span>
            <span className="action-arrow">→</span>
          </button>
          <button className="quick-action" onClick={() => setView('purchase')} type="button">
            <span className="quick-icon quick-violet">↙</span>
            <span>
              <strong>Record a purchase</strong>
              <small>Add items and stock</small>
            </span>
            <span className="action-arrow">→</span>
          </button>
          <button className="quick-action" onClick={() => setView('items')} type="button">
            <span className="quick-icon quick-amber">▦</span>
            <span>
              <strong>Manage items</strong>
              <small>Catalog, rates and stock</small>
            </span>
            <span className="action-arrow">→</span>
          </button>
        </div>
      </section>
      <div className="compliance-note">
        <span className="compliance-check">✓</span>
        <div>
          <strong>GST-ready records</strong>
          <span>Invoice tax is split by place of supply and stored in paise.</span>
        </div>
        <span className="compliance-state">State code {business.stateCode}</span>
      </div>
    </>
  )
}

function MetricCard({
  label,
  value,
  detail,
  icon,
  tone
}: {
  label: string
  value: string
  detail: string
  icon: string
  tone: string
}): React.JSX.Element {
  return (
    <div className="metric-card">
      <div className={`metric-icon ${tone}`}>{icon}</div>
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-detail">{detail}</span>
    </div>
  )
}

function EmptyState({ title, detail }: { title: string; detail: string }): React.JSX.Element {
  return (
    <div className="empty-state">
      <div className="empty-icon">⌁</div>
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  )
}

function ItemsPage({
  items,
  filteredItems,
  itemLabel,
  canManage,
  onNew,
  onChanged,
  setError
}: {
  items: Item[]
  filteredItems: Item[]
  itemLabel: string
  canManage: boolean
  onNew: () => void
  onChanged: (message: string) => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([])
  const [showAdjustmentForm, setShowAdjustmentForm] = useState(false)
  const loadAdjustments = useCallback(async () => {
    if (!canManage) return
    try {
      setAdjustments(await window.api.invoke('stock-adjustments:list'))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load stock adjustments')
    }
  }, [canManage, setError])
  useEffect(() => {
    let active = true
    if (!canManage) return
    window.api
      .invoke('stock-adjustments:list')
      .then((result) => {
        if (active) setAdjustments(result)
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : 'Unable to load stock adjustments')
        }
      })
    return () => {
      active = false
    }
  }, [canManage, setError])

  return (
    <>
      <PageHeading
        eyebrow="CATALOG & INVENTORY"
        title={`${itemLabel}s & stock`}
        description="Manage your catalog, pricing, GST rates and current stock."
        action={
          <div className="report-actions">
            {canManage && (
              <button
                className="secondary-button"
                onClick={() => setShowAdjustmentForm(true)}
                type="button"
              >
                Adjust stock
              </button>
            )}
            <button className="primary-button" onClick={onNew} type="button">
              <span>＋</span> Add {itemLabel.toLowerCase()}
            </button>
          </div>
        }
      />
      <div className="panel table-panel">
        {filteredItems.length === 0 ? (
          <EmptyState
            title="No items found"
            detail="Add your first item or adjust the search above."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>ITEM</th>
                  <th>SKU / HSN</th>
                  <th>UNIT</th>
                  <th className="align-right">SALE PRICE / MODEL</th>
                  <th>GST</th>
                  <th className="align-right">STOCK / AVAILABLE</th>
                  <th>TRACKING</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const availableStockMilli = Math.max(0, item.stockMilli - item.reservedMilli)
                  const lowStock = availableStockMilli < item.minStockMilli
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="item-cell">
                          <span className="item-avatar">{item.name.slice(0, 1).toUpperCase()}</span>
                          <div>
                            <strong>{item.name}</strong>
                            {item.jewellery && (
                              <small className="sub-cell">
                                {item.jewellery.metal} {item.jewellery.purity} ·{' '}
                                {item.jewellery.netWeightMg / 1000} g net
                              </small>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="muted">{item.sku || '—'}</span>
                        {item.hsn && <small className="sub-cell">HSN {item.hsn}</small>}
                      </td>
                      <td>{item.baseUnit}</td>
                      <td className="align-right amount-cell">
                        {item.pricingModel === 'weight_based'
                          ? 'Weight based'
                          : money(item.salePricePaise)}
                      </td>
                      <td>
                        <span className="tax-pill">{item.taxRateBp / 100}%</span>
                      </td>
                      <td className={`align-right stock-cell ${lowStock ? 'low-stock' : ''}`}>
                        {formatQuantity(item.stockMilli)} <small>{item.baseUnit} total</small>
                        {item.reservedMilli > 0 && (
                          <small className="sub-cell">
                            {formatQuantity(availableStockMilli)} available ·{' '}
                            {formatQuantity(item.reservedMilli)} reserved
                          </small>
                        )}
                      </td>
                      <td>
                        <span className="tracking-pill">{item.trackingMode}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {canManage && (
        <section className="panel table-panel stock-adjustment-panel">
          <div className="panel-heading">
            <div>
              <h2>Stock adjustment history</h2>
              <p>Audited corrections made outside purchase and sales bills.</p>
            </div>
            <span className="record-count">{adjustments.length} recent</span>
          </div>
          {adjustments.length === 0 ? (
            <EmptyState
              title="No stock adjustments"
              detail="New adjustments will appear here with their reason and user."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>DATE</th>
                    <th>ITEM / LOT</th>
                    <th>REASON</th>
                    <th>UPDATED BY</th>
                    <th className="align-right">QUANTITY</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((adjustment) => (
                    <tr key={adjustment.id}>
                      <td>{adjustment.date}</td>
                      <td>
                        <strong>{adjustment.itemName}</strong>
                        {adjustment.lotNo && (
                          <small className="sub-cell">Lot {adjustment.lotNo}</small>
                        )}
                      </td>
                      <td>{adjustment.reason}</td>
                      <td>{adjustment.actorName}</td>
                      <td className="align-right amount-cell">
                        {adjustment.qtyMilli > 0 ? '+' : ''}
                        {formatQuantity(adjustment.qtyMilli)} {adjustment.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {showAdjustmentForm && (
        <StockAdjustmentForm
          items={items}
          onClose={() => setShowAdjustmentForm(false)}
          onSaved={async (message) => {
            setShowAdjustmentForm(false)
            await loadAdjustments()
            await onChanged(message)
          }}
          setError={setError}
        />
      )}
    </>
  )
}

function StockAdjustmentForm({
  items,
  onClose,
  onSaved,
  setError
}: {
  items: Item[]
  onClose: () => void
  onSaved: (message: string) => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [itemId, setItemId] = useState(items[0]?.id ?? '')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [direction, setDirection] = useState<'increase' | 'decrease'>('increase')
  const [quantity, setQuantity] = useState('')
  const [reason, setReason] = useState('')
  const [lotId, setLotId] = useState('')
  const [lotNo, setLotNo] = useState('')
  const [expiryDate, setExpiryDate] = useState('')
  const [lots, setLots] = useState<StockAdjustmentLot[]>([])
  const [saving, setSaving] = useState(false)
  const item = items.find((entry) => entry.id === itemId)

  useEffect(() => {
    let active = true
    if (!item || item.trackingMode === 'none') return
    window.api
      .invoke('stock-adjustments:lots', item.id)
      .then((nextLots) => {
        if (active) setLots(nextLots)
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : 'Unable to load stock lots')
      })
    return () => {
      active = false
    }
  }, [item, setError])

  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      if (!item) throw new Error('Choose an item')
      await window.api.invoke('stock-adjustments:create', {
        itemId: item.id,
        date,
        direction,
        quantityMilli: quantityToMilli(quantity),
        ...(direction === 'decrease' && item.trackingMode !== 'none' ? { lotId } : {}),
        ...(direction === 'increase' && item.trackingMode !== 'none'
          ? {
              lotNo: lotNo.trim(),
              ...(expiryDate ? { expiryDate } : {})
            }
          : {}),
        reason: reason.trim()
      })
      await onSaved('Stock adjustment recorded')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record stock adjustment')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="stock-adjustment-title"
        aria-modal="true"
        className="modal"
        role="dialog"
      >
        <div className="modal-heading">
          <div>
            <h2 id="stock-adjustment-title">Adjust stock</h2>
            <p>Every adjustment is permanent and includes the responsible user and reason.</p>
          </div>
          <button aria-label="Close" className="modal-close" onClick={onClose} type="button">
            ×
          </button>
        </div>
        <form className="modal-form" onSubmit={(event) => void save(event)}>
          <label className="field">
            <span>Item</span>
            <select
              value={itemId}
              onChange={(event) => {
                setItemId(event.target.value)
                setLotId('')
                setLots([])
              }}
              required
            >
              {items.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} · {entry.baseUnit}
                </option>
              ))}
            </select>
          </label>
          <div className="field-grid">
            <label className="field">
              <span>Adjustment</span>
              <select
                value={direction}
                onChange={(event) => {
                  setDirection(event.target.value as typeof direction)
                  setLotId('')
                }}
              >
                <option value="increase">Increase stock</option>
                <option value="decrease">Decrease stock</option>
              </select>
            </label>
            <label className="field">
              <span>Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Quantity ({item?.baseUnit ?? 'unit'})</span>
              <input
                min="0.001"
                step="0.001"
                required
                type="number"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
          </div>
          {item && item.trackingMode !== 'none' && direction === 'increase' && (
            <div className="field-grid">
              <label className="field">
                <span>New lot / batch number</span>
                <input
                  maxLength={100}
                  required
                  value={lotNo}
                  onChange={(event) => setLotNo(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Expiry (optional)</span>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(event) => setExpiryDate(event.target.value)}
                />
              </label>
            </div>
          )}
          {item && item.trackingMode !== 'none' && direction === 'decrease' && (
            <label className="field">
              <span>Stock lot</span>
              <select required value={lotId} onChange={(event) => setLotId(event.target.value)}>
                <option value="">Select a lot</option>
                {lots.map((lot) => (
                  <option key={lot.id} value={lot.id}>
                    {lot.lotNo || 'Unlabeled lot'} · available {formatQuantity(lot.availableMilli)}
                    {lot.expiryDate ? ` · exp ${lot.expiryDate}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Reason</span>
            <textarea
              maxLength={1000}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="modal-actions">
            <button className="secondary-button" onClick={onClose} type="button">
              Cancel
            </button>
            <button className="primary-button" disabled={saving || !items.length} type="submit">
              {saving ? 'Saving...' : 'Record adjustment'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

interface EditableLineDraft {
  itemId: string
  quantity: string
  rate: string
  discount: string
  freeQuantity: string
  lotNo: string
  expiryDate: string
}

function DocumentEditDialog({
  documentId,
  items,
  parties,
  onClose,
  onSaved,
  setError
}: {
  documentId: string
  items: Item[]
  parties: Party[]
  onClose: () => void
  onSaved: (message: string) => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [document, setDocument] = useState<EditableDocument | null>(null)
  const [history, setHistory] = useState<DocumentEditHistory[]>([])
  const [date, setDate] = useState('')
  const [partyId, setPartyId] = useState('')
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [lines, setLines] = useState<EditableLineDraft[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([
      window.api.invoke('documents:get-editable', documentId),
      window.api.invoke('documents:edit-history', documentId)
    ])
      .then(([editable, edits]) => {
        if (!active) return
        setDocument(editable)
        setHistory(edits)
        setDate(editable.date)
        setPartyId(editable.partyId ?? '')
        setNotes(editable.notes ?? '')
        setLines(
          editable.lines.map((line) => ({
            itemId: line.itemId,
            quantity: String(line.qtyMilli / 1000),
            rate: String(line.ratePaise / 100),
            discount: String(line.discountBp / 100),
            freeQuantity: String(line.freeQtyMilli / 1000),
            lotNo: line.lotNo ?? '',
            expiryDate: line.expiryDate ?? ''
          }))
        )
      })
      .catch((caught: unknown) => {
        if (active)
          setError(caught instanceof Error ? caught.message : 'Unable to load bill for editing')
      })
    return () => {
      active = false
    }
  }, [documentId, setError])

  const updateLine = (index: number, patch: Partial<EditableLineDraft>): void => {
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line))
    )
  }

  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    if (!document) return
    setSaving(true)
    try {
      const inputLines: DocumentLineInput[] = lines.map((line) => {
        const quantity = quantityToMilli(line.quantity)
        const freeQuantity = line.freeQuantity.trim()
          ? Math.round(Number(line.freeQuantity) * 1000)
          : 0
        if (!Number.isSafeInteger(freeQuantity) || freeQuantity < 0) {
          throw new Error('Free quantity must be zero or more')
        }
        return {
          itemId: line.itemId,
          qtyMilli: quantity,
          ratePaise: rupeesToPaise(line.rate),
          discountBp: percentageToBasisPoints(line.discount, 'Discount'),
          freeQtyMilli: freeQuantity,
          ...(line.lotNo.trim() ? { lotNo: line.lotNo.trim() } : {}),
          ...(line.expiryDate ? { expiryDate: line.expiryDate } : {})
        }
      })
      await window.api.invoke('documents:update', {
        id: document.id,
        expectedVersion: document.version,
        date,
        partyId: partyId || null,
        lines: inputLines,
        notes,
        reason: reason.trim()
      })
      await onSaved('Bill updated and its stock and taxes recalculated')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to update bill')
    } finally {
      setSaving(false)
    }
  }

  const partyOptions = parties.filter((party) =>
    document?.type === 'sale'
      ? party.kind === 'customer' || party.kind === 'both'
      : party.kind === 'supplier' || party.kind === 'both'
  )

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="document-edit-title"
        aria-modal="true"
        className="modal modal-wide"
        role="dialog"
      >
        <div className="modal-heading">
          <div>
            <h2 id="document-edit-title">Edit {document?.type ?? 'bill'}</h2>
            <p>
              Changes are recorded in the audit history. Bills with linked payments or returns
              cannot be edited.
            </p>
          </div>
          <button aria-label="Close" className="modal-close" onClick={onClose} type="button">
            ×
          </button>
        </div>
        {!document ? (
          <div className="empty-state">
            <span>Loading bill...</span>
          </div>
        ) : (
          <form className="modal-form" onSubmit={(event) => void save(event)}>
            <div className="field-grid">
              <label className="field">
                <span>Bill date</span>
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </label>
              <label className="field">
                <span>{document.type === 'sale' ? 'Customer' : 'Supplier'}</span>
                <select value={partyId} onChange={(event) => setPartyId(event.target.value)}>
                  <option value="">Walk-in / no party</option>
                  {partyOptions.map((party) => (
                    <option key={party.id} value={party.id}>
                      {party.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="edit-lines-heading">
              <h3>Bill items</h3>
              <button
                className="secondary-button"
                disabled={!items.length}
                onClick={() => {
                  const item = items[0]
                  if (item)
                    setLines((current) => [
                      ...current,
                      {
                        itemId: item.id,
                        quantity: '1',
                        rate: String(
                          (document.type === 'sale'
                            ? item.salePricePaise
                            : item.purchasePricePaise) / 100
                        ),
                        discount: '0',
                        freeQuantity: '0',
                        lotNo: '',
                        expiryDate: ''
                      }
                    ])
                }}
                type="button"
              >
                Add line
              </button>
            </div>
            {lines.map((line, index) => {
              const item = items.find((entry) => entry.id === line.itemId)
              return (
                <div className="edit-line" key={`${document.id}-line-${index}`}>
                  <label className="field">
                    <span>Item</span>
                    <select
                      required
                      value={line.itemId}
                      onChange={(event) => {
                        const selected = items.find((entry) => entry.id === event.target.value)
                        updateLine(index, {
                          itemId: event.target.value,
                          rate: selected
                            ? String(
                                (document.type === 'sale'
                                  ? selected.salePricePaise
                                  : selected.purchasePricePaise) / 100
                              )
                            : line.rate,
                          lotNo: '',
                          expiryDate: ''
                        })
                      }}
                    >
                      {items.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Qty ({item?.baseUnit ?? 'unit'})</span>
                    <input
                      min="0.001"
                      required
                      step="0.001"
                      type="number"
                      value={line.quantity}
                      onChange={(event) => updateLine(index, { quantity: event.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Rate (₹)</span>
                    <input
                      min="0"
                      required
                      step="0.01"
                      type="number"
                      value={line.rate}
                      onChange={(event) => updateLine(index, { rate: event.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Discount (%)</span>
                    <input
                      min="0"
                      max="100"
                      required
                      step="0.01"
                      type="number"
                      value={line.discount}
                      onChange={(event) => updateLine(index, { discount: event.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Free qty</span>
                    <input
                      min="0"
                      step="0.001"
                      type="number"
                      value={line.freeQuantity}
                      onChange={(event) => updateLine(index, { freeQuantity: event.target.value })}
                    />
                  </label>
                  {document.type === 'purchase' && item?.trackingMode !== 'none' && (
                    <>
                      <label className="field">
                        <span>Lot / batch</span>
                        <input
                          required
                          maxLength={100}
                          value={line.lotNo}
                          onChange={(event) => updateLine(index, { lotNo: event.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Expiry</span>
                        <input
                          type="date"
                          value={line.expiryDate}
                          onChange={(event) =>
                            updateLine(index, { expiryDate: event.target.value })
                          }
                        />
                      </label>
                    </>
                  )}
                  <button
                    aria-label={`Remove line ${index + 1}`}
                    className="text-button edit-line-remove"
                    disabled={lines.length <= 1}
                    onClick={() =>
                      setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))
                    }
                    type="button"
                  >
                    Remove
                  </button>
                </div>
              )
            })}
            <label className="field">
              <span>Notes</span>
              <textarea
                maxLength={1000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Reason for edit (required)</span>
              <textarea
                maxLength={1000}
                required
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button className="secondary-button" onClick={onClose} type="button">
                Cancel
              </button>
              <button className="primary-button" disabled={saving} type="submit">
                {saving ? 'Saving...' : 'Save bill changes'}
              </button>
            </div>
          </form>
        )}
        {history.length > 0 && (
          <section className="edit-history">
            <h3>Previous edits</h3>
            {history.map((entry, index) => (
              <div className="edit-history-entry" key={`${entry.editedAt}-${index}`}>
                <strong>{entry.actorName}</strong>
                <span>
                  {entry.editedAt} · {entry.reason}
                </span>
              </div>
            ))}
          </section>
        )}
      </section>
    </div>
  )
}

function PartiesPage({
  parties,
  onNew
}: {
  parties: Party[]
  onNew: () => void
}): React.JSX.Element {
  return (
    <>
      <PageHeading
        eyebrow="BUSINESS CONTACTS"
        title="Customers & suppliers"
        description="Keep GSTIN, state and opening balances together in one ledger."
        action={
          <button className="primary-button" onClick={onNew} type="button">
            <span>＋</span> Add party
          </button>
        }
      />
      <div className="panel table-panel">
        {parties.length === 0 ? (
          <EmptyState
            title="No parties added yet"
            detail="Add a customer or supplier to speed up billing."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>NAME</th>
                  <th>TYPE</th>
                  <th>GSTIN</th>
                  <th>STATE</th>
                  <th>PHONE</th>
                  <th className="align-right">OPENING BALANCE</th>
                </tr>
              </thead>
              <tbody>
                {parties.map((party) => (
                  <tr key={party.id}>
                    <td>
                      <div className="item-cell">
                        <span className="item-avatar party-avatar">
                          {party.name.slice(0, 1).toUpperCase()}
                        </span>
                        <strong>{party.name}</strong>
                      </div>
                    </td>
                    <td>
                      <span className="tracking-pill">{party.kind}</span>
                    </td>
                    <td className="muted">{party.gstin || 'Unregistered'}</td>
                    <td>{party.stateCode || '—'}</td>
                    <td>{party.phone || '—'}</td>
                    <td className="align-right amount-cell">{money(party.openingBalancePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}

function OperationsPage({
  data,
  documents,
  parties,
  onChanged,
  setError
}: {
  data: OperationsData
  documents: DocumentSummary[]
  parties: Party[]
  onChanged: (message: string) => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [tab, setTab] = useState<'expenses' | 'payments' | 'returns' | 'parties'>('expenses')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [expenseCategory, setExpenseCategory] = useState('')
  const [expenseAmount, setExpenseAmount] = useState('')
  const [expenseMode, setExpenseMode] = useState<PaymentMode>('cash')
  const [expenseNotes, setExpenseNotes] = useState('')
  const [direction, setDirection] = useState<'receipt' | 'payment'>('receipt')
  const [partyId, setPartyId] = useState('')
  const [billId, setBillId] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash')
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentNotes, setPaymentNotes] = useState('')
  const [returnDocumentId, setReturnDocumentId] = useState('')
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({})
  const [returnNotes, setReturnNotes] = useState('')
  const [statementPartyId, setStatementPartyId] = useState('')
  const [statement, setStatement] = useState<PartyStatementEntry[]>([])
  const [working, setWorking] = useState(false)

  const validPaymentParties = parties.filter((party) =>
    direction === 'receipt' ? party.kind !== 'supplier' : party.kind !== 'customer'
  )
  const validPaymentDocuments = data.paymentDocuments.filter(
    (document) =>
      document.type === (direction === 'receipt' ? 'sale' : 'purchase') &&
      document.partyId === partyId
  )
  const returnDocument = data.returnableDocuments.find((item) => item.id === returnDocumentId)
  const receivablesPaise = data.partyBalances.reduce(
    (total, party) => total + Math.max(0, party.balancePaise),
    0
  )
  const payablesPaise = data.partyBalances.reduce(
    (total, party) => total + Math.max(0, -party.balancePaise),
    0
  )

  const saveExpense = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setWorking(true)
    try {
      const result = await window.api.invoke('operations:create-expense', {
        date,
        category: expenseCategory.trim(),
        amountPaise: rupeesToPaise(expenseAmount),
        mode: expenseMode,
        ...(expenseNotes.trim() ? { notes: expenseNotes.trim() } : {})
      })
      setExpenseAmount('')
      setExpenseNotes('')
      await onChanged(`Expense ${result.voucherNo} recorded`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record expense')
    } finally {
      setWorking(false)
    }
  }

  const savePayment = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setWorking(true)
    try {
      if (!partyId) throw new Error('Choose a customer or supplier')
      const result = await window.api.invoke('operations:create-payment', {
        direction,
        partyId,
        ...(billId ? { documentId: billId } : {}),
        date,
        amountPaise: rupeesToPaise(paymentAmount),
        mode: paymentMode,
        ...(paymentReference.trim() ? { reference: paymentReference.trim() } : {}),
        ...(paymentNotes.trim() ? { notes: paymentNotes.trim() } : {})
      })
      setPaymentAmount('')
      setPaymentReference('')
      setPaymentNotes('')
      setBillId('')
      await onChanged(
        `${direction === 'receipt' ? 'Receipt' : 'Payment'} ${result.voucherNo} recorded`
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record payment')
    } finally {
      setWorking(false)
    }
  }

  const saveReturn = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setWorking(true)
    try {
      if (!returnDocument) throw new Error('Choose a finalized bill to return against')
      const lines = returnDocument.lines.flatMap((line) => {
        const quantity = returnQuantities[line.sourceLineId]?.trim()
        if (!quantity || Number(quantity) <= 0) return []
        return [{ sourceLineId: line.sourceLineId, qtyMilli: quantityToMilli(quantity) }]
      })
      if (lines.length === 0) throw new Error('Enter a return quantity for at least one item')
      const result = await window.api.invoke('operations:create-return', {
        sourceDocumentId: returnDocument.id,
        date,
        lines,
        ...(returnNotes.trim() ? { notes: returnNotes.trim() } : {})
      })
      setReturnQuantities({})
      setReturnNotes('')
      setReturnDocumentId('')
      await onChanged(`${result.number} recorded · ${money(result.totalPaise)}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record return')
    } finally {
      setWorking(false)
    }
  }

  const exportVoucher = async (
    channel: 'operations:export-payment-pdf' | 'operations:export-expense-pdf',
    id: string,
    title: string
  ): Promise<void> => {
    try {
      const result = await window.api.invoke(channel, id)
      if (!result.cancelled) await onChanged(`${title} PDF saved: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Unable to export ${title.toLowerCase()}`)
    }
  }

  const loadStatement = async (nextPartyId: string): Promise<void> => {
    setStatementPartyId(nextPartyId)
    setStatement([])
    if (!nextPartyId) return
    try {
      setStatement(await window.api.invoke('operations:party-statement', nextPartyId))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load party statement')
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="DAILY BUSINESS OPERATIONS"
        title="Expenses & payments"
        description="Record business expenses, customer receipts, supplier payments, returns, and party balances."
      />
      <section className="metric-grid report-metrics">
        <MetricCard
          label="Expenses today"
          value={money(data.expenseSummary.todayPaise)}
          detail="Recorded today"
          icon="−"
          tone="amber"
        />
        <MetricCard
          label="Expenses this month"
          value={money(data.expenseSummary.monthPaise)}
          detail={`${data.expenseCategories.length} categories`}
          icon="▤"
          tone="violet"
        />
        <MetricCard
          label="Customer outstanding"
          value={money(receivablesPaise)}
          detail="Receivables"
          icon="↓"
          tone="blue"
        />
        <MetricCard
          label="Supplier outstanding"
          value={money(payablesPaise)}
          detail="Payables"
          icon="↑"
          tone="green"
        />
      </section>
      <div className="operations-tabs" role="tablist" aria-label="Daily operations">
        {(
          [
            ['expenses', 'Expenses'],
            ['payments', 'Payments & collections'],
            ['returns', 'Sales / purchase returns'],
            ['parties', 'Party balances & history']
          ] as const
        ).map(([id, label]) => (
          <button
            aria-selected={tab === id}
            className={tab === id ? 'operations-tab active' : 'operations-tab'}
            key={id}
            onClick={() => setTab(id)}
            role="tab"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'expenses' && (
        <div className="operations-columns">
          <section className="panel form-panel">
            <div className="panel-heading">
              <div>
                <h2>Record an expense</h2>
                <p>Expense categories are added as you enter them.</p>
              </div>
            </div>
            <form className="operations-form" onSubmit={(event) => void saveExpense(event)}>
              <div className="field-grid">
                <label className="field">
                  <span>Date</span>
                  <input
                    required
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Category</span>
                  <input
                    required
                    list="expense-category-options"
                    maxLength={100}
                    value={expenseCategory}
                    onChange={(event) => setExpenseCategory(event.target.value)}
                    placeholder="Transport, rent, donations..."
                  />
                  <datalist id="expense-category-options">
                    {data.expenseCategories.map((entry) => (
                      <option key={entry.category} value={entry.category} />
                    ))}
                  </datalist>
                </label>
                <label className="field">
                  <span>Amount (₹)</span>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    value={expenseAmount}
                    onChange={(event) => setExpenseAmount(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Payment mode</span>
                  <select
                    value={expenseMode}
                    onChange={(event) => setExpenseMode(event.target.value as typeof expenseMode)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="bank">Bank</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
                <label className="field">
                  <span>Notes</span>
                  <input
                    maxLength={1000}
                    value={expenseNotes}
                    onChange={(event) => setExpenseNotes(event.target.value)}
                  />
                </label>
              </div>
              <button className="primary-button" disabled={working} type="submit">
                {working ? 'Saving...' : 'Save expense'}
              </button>
            </form>
          </section>
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <h2>Monthly expenses by category</h2>
                <p>Current month totals</p>
              </div>
            </div>
            {data.expenseCategories.length === 0 ? (
              <EmptyState
                title="No expenses this month"
                detail="Recorded expenses will be summarized here."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>CATEGORY</th>
                      <th className="align-right">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.expenseCategories.map((entry) => (
                      <tr key={entry.category}>
                        <td>{entry.category}</td>
                        <td className="align-right amount-cell">{money(entry.amountPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <h2>Today’s expenses by category</h2>
                <p>Daily totals</p>
              </div>
            </div>
            {data.expenseCategoriesToday.length === 0 ? (
              <EmptyState
                title="No expenses today"
                detail="Today’s category totals will appear here."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>CATEGORY</th>
                      <th className="align-right">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.expenseCategoriesToday.map((entry) => (
                      <tr key={entry.category}>
                        <td>{entry.category}</td>
                        <td className="align-right amount-cell">{money(entry.amountPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="panel table-panel operations-wide">
            <div className="panel-heading">
              <div>
                <h2>Recent expense vouchers</h2>
                <p>Automatic voucher numbering · latest 100</p>
              </div>
              <span className="record-count">{data.expenses.length} records</span>
            </div>
            {data.expenses.length === 0 ? (
              <EmptyState
                title="No expenses recorded"
                detail="Create an expense voucher to start the register."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>VOUCHER</th>
                      <th>DATE</th>
                      <th>CATEGORY</th>
                      <th>MODE</th>
                      <th className="align-right">AMOUNT</th>
                      <th>NOTES</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.expenses.map((expense) => (
                      <tr key={expense.id}>
                        <td>
                          <strong>{expense.voucherNo}</strong>
                        </td>
                        <td>{expense.date}</td>
                        <td>{expense.category}</td>
                        <td>{expense.mode}</td>
                        <td className="align-right amount-cell">{money(expense.amountPaise)}</td>
                        <td>{expense.notes || '—'}</td>
                        <td>
                          <button
                            className="text-button"
                            onClick={() =>
                              void exportVoucher(
                                'operations:export-expense-pdf',
                                expense.id,
                                'Expense voucher'
                              )
                            }
                            type="button"
                          >
                            A5 PDF
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'payments' && (
        <div className="operations-columns">
          <section className="panel form-panel">
            <div className="panel-heading">
              <div>
                <h2>Record a receipt or payment</h2>
                <p>Link it to a bill or leave it on account as an advance.</p>
              </div>
            </div>
            <form className="operations-form" onSubmit={(event) => void savePayment(event)}>
              <div className="field-grid">
                <label className="field">
                  <span>Transaction</span>
                  <select
                    value={direction}
                    onChange={(event) => {
                      setDirection(event.target.value as 'receipt' | 'payment')
                      setPartyId('')
                      setBillId('')
                    }}
                  >
                    <option value="receipt">Customer collection</option>
                    <option value="payment">Supplier payment</option>
                  </select>
                </label>
                <label className="field">
                  <span>{direction === 'receipt' ? 'Customer' : 'Supplier'}</span>
                  <select
                    required
                    value={partyId}
                    onChange={(event) => {
                      setPartyId(event.target.value)
                      setBillId('')
                    }}
                  >
                    <option value="">Choose party</option>
                    {validPaymentParties.map((party) => (
                      <option key={party.id} value={party.id}>
                        {party.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Bill (optional)</span>
                  <select value={billId} onChange={(event) => setBillId(event.target.value)}>
                    <option value="">On account / advance</option>
                    {validPaymentDocuments.map((bill) => (
                      <option key={bill.id} value={bill.id}>
                        {bill.number} · due {money(bill.balancePaise)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Date</span>
                  <input
                    required
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Amount (₹)</span>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    value={paymentAmount}
                    onChange={(event) => setPaymentAmount(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Payment mode</span>
                  <select
                    value={paymentMode}
                    onChange={(event) => setPaymentMode(event.target.value as typeof paymentMode)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="bank">Bank</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
                <label className="field">
                  <span>Reference</span>
                  <input
                    maxLength={100}
                    value={paymentReference}
                    onChange={(event) => setPaymentReference(event.target.value)}
                    placeholder="UPI / cheque reference"
                  />
                </label>
                <label className="field">
                  <span>Notes</span>
                  <input
                    maxLength={1000}
                    value={paymentNotes}
                    onChange={(event) => setPaymentNotes(event.target.value)}
                  />
                </label>
              </div>
              <button className="primary-button" disabled={working} type="submit">
                {working
                  ? 'Saving...'
                  : direction === 'receipt'
                    ? 'Record collection'
                    : 'Record supplier payment'}
              </button>
            </form>
          </section>
          <section className="panel table-panel operations-wide">
            <div className="panel-heading">
              <div>
                <h2>Recent receipt & payment vouchers</h2>
                <p>Automatically numbered vouchers · latest 100</p>
              </div>
              <span className="record-count">{data.payments.length} records</span>
            </div>
            {data.payments.length === 0 ? (
              <EmptyState
                title="No vouchers recorded"
                detail="Receipts and supplier payments will appear here."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>VOUCHER</th>
                      <th>TYPE</th>
                      <th>DATE</th>
                      <th>PARTY</th>
                      <th>BILL / REF</th>
                      <th>MODE</th>
                      <th className="align-right">AMOUNT</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>
                          <strong>{payment.voucherNo || '—'}</strong>
                        </td>
                        <td>{payment.direction === 'receipt' ? 'Receipt' : 'Payment'}</td>
                        <td>{payment.date}</td>
                        <td>{payment.partyName || 'Walk-in'}</td>
                        <td>{payment.documentNumber || payment.reference || 'On account'}</td>
                        <td>{payment.mode === 'old_gold' ? 'Old-gold exchange' : payment.mode}</td>
                        <td className="align-right amount-cell">{money(payment.amountPaise)}</td>
                        <td>
                          <button
                            className="text-button"
                            onClick={() =>
                              void exportVoucher(
                                'operations:export-payment-pdf',
                                payment.id,
                                payment.direction === 'receipt'
                                  ? 'Receipt voucher'
                                  : 'Payment voucher'
                              )
                            }
                            type="button"
                          >
                            A5 PDF
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'returns' && (
        <div className="operations-columns">
          <section className="panel form-panel operations-wide">
            <div className="panel-heading">
              <div>
                <h2>Create a credit or debit note</h2>
                <p>
                  Returns are linked to a finalized bill, reverse GST proportionally, and update
                  stock.
                </p>
              </div>
            </div>
            <form className="operations-form" onSubmit={(event) => void saveReturn(event)}>
              <div className="field-grid">
                <label className="field">
                  <span>Original bill</span>
                  <select
                    required
                    value={returnDocumentId}
                    onChange={(event) => {
                      setReturnDocumentId(event.target.value)
                      setReturnQuantities({})
                    }}
                  >
                    <option value="">Choose a bill</option>
                    {data.returnableDocuments.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.number} · {doc.type === 'sale' ? 'Sale' : 'Purchase'} ·{' '}
                        {doc.partyName || 'Walk-in'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Return date</span>
                  <input
                    required
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </label>
              </div>
              {returnDocument ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ITEM</th>
                        <th>MAX. RETURN QTY</th>
                        <th>RETURN QTY</th>
                      </tr>
                    </thead>
                    <tbody>
                      {returnDocument.lines.map((line) => (
                        <tr key={line.sourceLineId}>
                          <td>{line.description}</td>
                          <td>
                            {formatQuantity(line.remainingQuantityMilli)} {line.unit}
                          </td>
                          <td>
                            <input
                              aria-label={`Return quantity for ${line.description}`}
                              max={line.remainingQuantityMilli / 1000}
                              min="0"
                              step="0.001"
                              type="number"
                              value={returnQuantities[line.sourceLineId] ?? ''}
                              onChange={(event) =>
                                setReturnQuantities((current) => ({
                                  ...current,
                                  [line.sourceLineId]: event.target.value
                                }))
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  title="Choose an original bill"
                  detail="Only remaining quantities from finalized sales and purchases can be returned."
                />
              )}
              <label className="field">
                <span>Notes</span>
                <input
                  maxLength={1000}
                  value={returnNotes}
                  onChange={(event) => setReturnNotes(event.target.value)}
                />
              </label>
              <button
                className="primary-button"
                disabled={working || !returnDocument}
                type="submit"
              >
                {working
                  ? 'Saving...'
                  : returnDocument?.type === 'sale'
                    ? 'Create credit note'
                    : 'Create debit note'}
              </button>
              {returnDocument?.type === 'purchase' && (
                <p className="muted">
                  A supplier return is allowed only while the original purchased stock remains
                  available.
                </p>
              )}
            </form>
          </section>
          <section className="panel table-panel operations-wide">
            <div className="panel-heading">
              <div>
                <h2>Recent return documents</h2>
                <p>Credit notes and supplier debit notes</p>
              </div>
            </div>
            {documents.filter(
              (document) => document.type === 'sale_return' || document.type === 'purchase_return'
            ).length === 0 ? (
              <EmptyState
                title="No returns recorded"
                detail="Return notes will appear here after they are created."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>NOTE</th>
                      <th>TYPE</th>
                      <th>DATE</th>
                      <th>PARTY</th>
                      <th className="align-right">AMOUNT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents
                      .filter(
                        (document) =>
                          document.type === 'sale_return' || document.type === 'purchase_return'
                      )
                      .map((document) => (
                        <tr key={document.id}>
                          <td>
                            <strong>{document.number}</strong>
                          </td>
                          <td>{document.type === 'sale_return' ? 'Credit note' : 'Debit note'}</td>
                          <td>{document.date}</td>
                          <td>{document.partyName || 'Walk-in'}</td>
                          <td className="align-right amount-cell">{money(document.totalPaise)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'parties' && (
        <section className="panel form-panel">
          <div className="panel-heading">
            <div>
              <h2>Party balances & transaction history</h2>
              <p>Positive balances are receivables; negative balances are payables.</p>
            </div>
          </div>
          <div className="field-grid party-statement-selector">
            <label className="field">
              <span>Party</span>
              <select
                value={statementPartyId}
                onChange={(event) => void loadStatement(event.target.value)}
              >
                <option value="">Choose a customer or supplier</option>
                {data.partyBalances.map((party) => (
                  <option key={party.partyId} value={party.partyId}>
                    {party.name} · {money(party.balancePaise)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {statementPartyId &&
            (() => {
              const selected = data.partyBalances.find(
                (party) => party.partyId === statementPartyId
              )
              if (!selected) return null
              return (
                <>
                  <div className="aging-grid">
                    <MetricCard
                      label={selected.balancePaise >= 0 ? 'Net receivable' : 'Net payable'}
                      value={money(Math.abs(selected.balancePaise))}
                      detail={selected.kind}
                      icon="₹"
                      tone={selected.balancePaise >= 0 ? 'blue' : 'amber'}
                    />
                    <MetricCard
                      label="0–30 days"
                      value={money(selected.ageing.days0to30Paise)}
                      detail="Open bills"
                      icon="◷"
                      tone="green"
                    />
                    <MetricCard
                      label="31–60 days"
                      value={money(selected.ageing.days31to60Paise)}
                      detail="Open bills"
                      icon="◷"
                      tone="amber"
                    />
                    <MetricCard
                      label="61+ days"
                      value={money(
                        selected.ageing.days61to90Paise + selected.ageing.over90DaysPaise
                      )}
                      detail="Open bills"
                      icon="◷"
                      tone="violet"
                    />
                  </div>
                  {statement.length === 0 ? (
                    <EmptyState
                      title="No party transactions"
                      detail="Bills, returns, receipts, and payments will appear in the ledger."
                    />
                  ) : (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>DATE</th>
                            <th>REFERENCE</th>
                            <th>DETAILS</th>
                            <th className="align-right">DEBIT / CREDIT</th>
                            <th className="align-right">BALANCE</th>
                          </tr>
                        </thead>
                        <tbody>
                          {statement.map((entry, index) => (
                            <tr key={`${entry.reference}-${index}`}>
                              <td>{entry.date || '—'}</td>
                              <td>
                                <strong>{entry.reference}</strong>
                              </td>
                              <td>{entry.description}</td>
                              <td className="align-right amount-cell">
                                {entry.signedPaise < 0 ? '−' : '+'}
                                {money(Math.abs(entry.signedPaise))}
                              </td>
                              <td className="align-right amount-cell">
                                {money(entry.runningBalancePaise)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )
            })()}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>PARTY</th>
                  <th>TYPE</th>
                  <th className="align-right">0–30 DAYS</th>
                  <th className="align-right">31–60 DAYS</th>
                  <th className="align-right">61–90 DAYS</th>
                  <th className="align-right">90+ DAYS</th>
                  <th className="align-right">NET BALANCE</th>
                </tr>
              </thead>
              <tbody>
                {data.partyBalances.map((party) => (
                  <tr key={party.partyId}>
                    <td>{party.name}</td>
                    <td>{party.kind}</td>
                    <td className="align-right">{money(party.ageing.days0to30Paise)}</td>
                    <td className="align-right">{money(party.ageing.days31to60Paise)}</td>
                    <td className="align-right">{money(party.ageing.days61to90Paise)}</td>
                    <td className="align-right">{money(party.ageing.over90DaysPaise)}</td>
                    <td className="align-right amount-cell">{money(party.balancePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}

function JewelleryOperationsPage({
  items,
  parties,
  onChanged,
  setError
}: {
  items: Item[]
  parties: Party[]
  onChanged: (message: string) => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [tab, setTab] = useState<'oldGold' | 'orders' | 'repairs'>('oldGold')
  const [data, setData] = useState<JewelleryData | null>(null)
  const [working, setWorking] = useState(false)
  const [workDate, setWorkDate] = useState(new Date().toISOString().slice(0, 10))
  const [orderPartyId, setOrderPartyId] = useState('')
  const [orderItemId, setOrderItemId] = useState('')
  const [orderDescription, setOrderDescription] = useState('')
  const [orderQuantity, setOrderQuantity] = useState('1')
  const [orderRate, setOrderRate] = useState('')
  const [orderEstimate, setOrderEstimate] = useState('')
  const [orderAdvance, setOrderAdvance] = useState('0')
  const [orderPromisedDate, setOrderPromisedDate] = useState(workDate)
  const [orderMode, setOrderMode] = useState<PaymentMode>('cash')
  const [orderNotes, setOrderNotes] = useState('')
  const [repairPartyId, setRepairPartyId] = useState('')
  const [repairDescription, setRepairDescription] = useState('')
  const [repairMetal, setRepairMetal] = useState<MetalRate['metal']>('gold')
  const [repairWeight, setRepairWeight] = useState('')
  const [repairPurity, setRepairPurity] = useState('22K')
  const [repairPromisedDate, setRepairPromisedDate] = useState(workDate)
  const [repairCharge, setRepairCharge] = useState('')
  const [repairAdvance, setRepairAdvance] = useState('0')
  const [repairMode, setRepairMode] = useState<PaymentMode>('cash')
  const [repairNotes, setRepairNotes] = useState('')
  const [repairEdits, setRepairEdits] = useState<
    Record<
      string,
      { karigar: string; weightOut: string; charge: string; collection: string; mode: PaymentMode }
    >
  >({})
  const customers = parties.filter((party) => party.kind !== 'supplier')

  const loadData = useCallback(async (): Promise<void> => {
    try {
      setData(await window.api.invoke('jewellery:get'))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load jewellery workflows')
    }
  }, [setError])

  useEffect(() => {
    let active = true
    window.api
      .invoke('jewellery:get')
      .then((nextData) => {
        if (active) setData(nextData)
      })
      .catch((caught: unknown) => {
        if (active)
          setError(caught instanceof Error ? caught.message : 'Unable to load jewellery workflows')
      })
    return () => {
      active = false
    }
  }, [setError])

  const orderItem = items.find((item) => item.id === orderItemId)
  const availableOrderStock = orderItem
    ? Math.max(0, orderItem.stockMilli - orderItem.reservedMilli)
    : 0

  const saveOrder = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setWorking(true)
    try {
      if (!orderItem) throw new Error('Choose an item to reserve for this order')
      const result = await window.api.invoke('jewellery:orders:create', {
        partyId: orderPartyId,
        date: workDate,
        promisedDate: orderPromisedDate,
        itemId: orderItem.id,
        description: orderDescription.trim(),
        qtyMilli: quantityToMilli(orderQuantity),
        ratePaise: rupeesToPaise(orderRate),
        estimatedTotalPaise: rupeesToPaise(orderEstimate),
        advancePaise: rupeesToPaise(orderAdvance),
        paymentMode: orderMode,
        ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {})
      })
      setOrderDescription('')
      setOrderEstimate('')
      setOrderAdvance('0')
      setOrderNotes('')
      await loadData()
      await onChanged(`Custom order ${result.orderNo} created and stock reserved`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create custom order')
    } finally {
      setWorking(false)
    }
  }

  const fulfillOrder = async (id: string, orderNo: string): Promise<void> => {
    setError('')
    setWorking(true)
    try {
      const result = await window.api.invoke('jewellery:orders:fulfill', { id, date: workDate })
      await loadData()
      await onChanged(`${orderNo} fulfilled as ${result.number} · ${money(result.totalPaise)}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to fulfill custom order')
    } finally {
      setWorking(false)
    }
  }

  const cancelOrder = async (id: string, orderNo: string): Promise<void> => {
    setError('')
    setWorking(true)
    try {
      await window.api.invoke('jewellery:orders:cancel', id)
      await loadData()
      await onChanged(`${orderNo} cancelled; its stock reservation was released`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to cancel custom order')
    } finally {
      setWorking(false)
    }
  }

  const saveRepair = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setWorking(true)
    try {
      const result = await window.api.invoke('jewellery:repairs:create', {
        partyId: repairPartyId,
        receivedDate: workDate,
        promisedDate: repairPromisedDate,
        description: repairDescription.trim(),
        metal: repairMetal,
        weightInMg: gramsToMilligrams(repairWeight),
        purity: repairPurity.trim(),
        chargePaise: rupeesToPaise(repairCharge),
        advancePaise: rupeesToPaise(repairAdvance),
        paymentMode: repairMode,
        ...(repairNotes.trim() ? { notes: repairNotes.trim() } : {})
      })
      setRepairDescription('')
      setRepairWeight('')
      setRepairCharge('')
      setRepairAdvance('0')
      setRepairNotes('')
      await loadData()
      await onChanged(`Repair ticket ${result.ticketNo} created`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to receive repair')
    } finally {
      setWorking(false)
    }
  }

  const repairEdit = (
    repair: JewelleryData['repairs'][number]
  ): {
    karigar: string
    weightOut: string
    charge: string
    collection: string
    mode: PaymentMode
  } =>
    repairEdits[repair.id] ?? {
      karigar: repair.karigar ?? '',
      weightOut: repair.weightOutMg ? String(repair.weightOutMg / 1000) : '',
      charge: (repair.chargePaise / 100).toFixed(2),
      collection: '',
      mode: 'cash'
    }

  const updateRepair = async (
    repair: JewelleryData['repairs'][number],
    status: JewelleryData['repairs'][number]['status']
  ): Promise<void> => {
    const edit = repairEdit(repair)
    setError('')
    setWorking(true)
    try {
      await window.api.invoke('jewellery:repairs:update', {
        id: repair.id,
        status,
        ...(edit.karigar.trim() ? { karigar: edit.karigar.trim() } : {}),
        ...(edit.weightOut ? { weightOutMg: gramsToMilligrams(edit.weightOut) } : {}),
        chargePaise: rupeesToPaise(edit.charge)
      })
      await loadData()
      await onChanged(`${repair.ticketNo} marked ${status.replace('_', ' ')}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to update repair status')
    } finally {
      setWorking(false)
    }
  }

  const collectRepair = async (repair: JewelleryData['repairs'][number]): Promise<void> => {
    const edit = repairEdit(repair)
    setError('')
    setWorking(true)
    try {
      const result = await window.api.invoke('jewellery:repairs:collect', {
        repairId: repair.id,
        date: workDate,
        amountPaise: rupeesToPaise(edit.collection),
        mode: edit.mode
      })
      setRepairEdits((current) => ({ ...current, [repair.id]: { ...edit, collection: '' } }))
      await loadData()
      await onChanged(`Repair collection ${result.ticketNo} recorded`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record repair collection')
    } finally {
      setWorking(false)
    }
  }

  const exportRepairSlip = async (id: string): Promise<void> => {
    try {
      const result = await window.api.invoke('jewellery:repairs:export-slip', id)
      if (!result.cancelled) await onChanged(`Repair slip saved: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to export repair slip')
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="JEWELLERY WORKFLOWS"
        title="Jewellery work"
        description="Record old-gold exchange credits, customer orders, and repair jobs."
        action={
          <label className="workflow-date">
            <span>Workflow date</span>
            <input
              type="date"
              value={workDate}
              onChange={(event) => {
                setWorkDate(event.target.value)
                setOrderPromisedDate(event.target.value)
                setRepairPromisedDate(event.target.value)
              }}
            />
          </label>
        }
      />
      <div className="operations-tabs" role="tablist" aria-label="Jewellery workflows">
        {[
          { id: 'oldGold', label: 'Old-gold exchange' },
          { id: 'orders', label: 'Custom orders' },
          { id: 'repairs', label: 'Repairs' }
        ].map((entry) => (
          <button
            aria-selected={tab === entry.id}
            className={`operations-tab ${tab === entry.id ? 'active' : ''}`}
            key={entry.id}
            onClick={() => setTab(entry.id as typeof tab)}
            role="tab"
            type="button"
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === 'oldGold' && (
        <section className="panel table-panel">
          <div className="panel-heading">
            <div>
              <h2>Old-gold exchange history</h2>
              <p>
                Record an exchange on a customer sale. The value is applied after GST on new items.
              </p>
            </div>
            <span className="record-count">{data?.oldGoldExchanges.length ?? 0} records</span>
          </div>
          <p className="muted workflow-hint">
            In <strong>New sale</strong>, enable <strong>Old-gold exchange</strong> to enter metal,
            purity, weights, rate-based credit, and any deduction. GST is not calculated on the
            exchanged ornament.
          </p>
          {!data || data.oldGoldExchanges.length === 0 ? (
            <EmptyState
              title="No old-gold exchanges yet"
              detail="Completed exchange credits appear here."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>VOUCHER / DATE</th>
                    <th>CUSTOMER</th>
                    <th>METAL / PURITY</th>
                    <th>WEIGHT IN / NET</th>
                    <th className="align-right">CREDIT</th>
                    <th>BILL</th>
                  </tr>
                </thead>
                <tbody>
                  {data.oldGoldExchanges.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <strong>{entry.voucherNo}</strong>
                        <small className="sub-cell">{entry.date}</small>
                      </td>
                      <td>{entry.partyName}</td>
                      <td>
                        {entry.metal} {entry.purity}
                        {entry.huid ? <small className="sub-cell">HUID {entry.huid}</small> : null}
                      </td>
                      <td>
                        {entry.grossWeightMg / 1000} g / {entry.netWeightMg / 1000} g
                      </td>
                      <td className="align-right amount-cell">{money(entry.creditPaise)}</td>
                      <td>{entry.documentNumber}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'orders' && (
        <div className="operations-columns">
          <section className="panel form-panel">
            <div className="panel-heading">
              <div>
                <h2>Place a custom order</h2>
                <p>Available stock is reserved when the order is saved.</p>
              </div>
            </div>
            <form className="operations-form" onSubmit={(event) => void saveOrder(event)}>
              <label className="field">
                <span>Customer</span>
                <select
                  required
                  value={orderPartyId}
                  onChange={(event) => setOrderPartyId(event.target.value)}
                >
                  <option value="">Select customer</option>
                  {customers.map((party) => (
                    <option key={party.id} value={party.id}>
                      {party.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Item to reserve</span>
                <select
                  required
                  value={orderItemId}
                  onChange={(event) => {
                    setOrderItemId(event.target.value)
                    const selected = items.find((item) => item.id === event.target.value)
                    if (selected) setOrderRate((selected.salePricePaise / 100).toFixed(2))
                  }}
                >
                  <option value="">Select item</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · available{' '}
                      {formatQuantity(Math.max(0, item.stockMilli - item.reservedMilli))}{' '}
                      {item.baseUnit}
                    </option>
                  ))}
                </select>
              </label>
              {orderItem && (
                <p className="muted">
                  Available to reserve: {formatQuantity(availableOrderStock)} {orderItem.baseUnit}
                </p>
              )}
              <label className="field">
                <span>Order description / customization</span>
                <input
                  required
                  maxLength={500}
                  value={orderDescription}
                  onChange={(event) => setOrderDescription(event.target.value)}
                />
              </label>
              <div className="field-grid">
                <label className="field">
                  <span>Quantity</span>
                  <input
                    required
                    min="0.001"
                    step="0.001"
                    type="number"
                    value={orderQuantity}
                    onChange={(event) => setOrderQuantity(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Quoted rate (₹ / unit)</span>
                  <input
                    required
                    min="0"
                    step="0.01"
                    type="number"
                    value={orderRate}
                    onChange={(event) => setOrderRate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Estimated final total (₹)</span>
                  <input
                    required
                    min="0.01"
                    step="0.01"
                    type="number"
                    value={orderEstimate}
                    onChange={(event) => setOrderEstimate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Promised date</span>
                  <input
                    required
                    type="date"
                    min={workDate}
                    value={orderPromisedDate}
                    onChange={(event) => setOrderPromisedDate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Advance (₹)</span>
                  <input
                    min="0"
                    step="0.01"
                    type="number"
                    value={orderAdvance}
                    onChange={(event) => setOrderAdvance(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Advance mode</span>
                  <select
                    value={orderMode}
                    onChange={(event) => setOrderMode(event.target.value as PaymentMode)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="bank">Bank transfer</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Notes</span>
                <textarea
                  maxLength={1000}
                  value={orderNotes}
                  onChange={(event) => setOrderNotes(event.target.value)}
                />
              </label>
              <button className="primary-button" disabled={working || !orderItem} type="submit">
                {working ? 'Saving...' : 'Create order and reserve stock'}
              </button>
            </form>
          </section>
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <h2>Customer orders</h2>
                <p>
                  {data?.summary.placedOrders.count ?? 0} placed · advances apply to final billing
                </p>
              </div>
            </div>
            {!data || data.orders.length === 0 ? (
              <EmptyState title="No custom orders" detail="New customer orders will appear here." />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>ORDER / CUSTOMER</th>
                      <th>ITEM / QTY</th>
                      <th>PROMISED</th>
                      <th className="align-right">ESTIMATE / ADVANCE</th>
                      <th>STATUS</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.map((order) => (
                      <tr key={order.id}>
                        <td>
                          <strong>{order.orderNo}</strong>
                          <small className="sub-cell">
                            {order.partyName} · {order.date}
                          </small>
                        </td>
                        <td>
                          {order.description}
                          <small className="sub-cell">
                            {order.itemName} · {formatQuantity(order.qtyMilli)} {order.unit} ·{' '}
                            {formatQuantity(order.reservedMilli)} reserved
                          </small>
                        </td>
                        <td>{order.promisedDate}</td>
                        <td className="align-right">
                          {money(order.estimatedTotalPaise)}
                          <small className="sub-cell">Advance {money(order.advancePaise)}</small>
                        </td>
                        <td>
                          <span className="tracking-pill">{order.status}</span>
                          {order.fulfilledDocumentNumber && (
                            <small className="sub-cell">{order.fulfilledDocumentNumber}</small>
                          )}
                        </td>
                        <td>
                          {order.status === 'placed' && (
                            <div className="row-actions">
                              <button
                                className="text-button"
                                disabled={working}
                                onClick={() => void fulfillOrder(order.id, order.orderNo)}
                                type="button"
                              >
                                Fulfill
                              </button>
                              <button
                                className="text-button danger-text"
                                disabled={working}
                                onClick={() => void cancelOrder(order.id, order.orderNo)}
                                type="button"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'repairs' && (
        <div className="operations-columns">
          <section className="panel form-panel">
            <div className="panel-heading">
              <div>
                <h2>Receive an item for repair</h2>
                <p>Create a customer ticket and promised date.</p>
              </div>
            </div>
            <form className="operations-form" onSubmit={(event) => void saveRepair(event)}>
              <label className="field">
                <span>Customer</span>
                <select
                  required
                  value={repairPartyId}
                  onChange={(event) => setRepairPartyId(event.target.value)}
                >
                  <option value="">Select customer</option>
                  {customers.map((party) => (
                    <option key={party.id} value={party.id}>
                      {party.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Item / repair work</span>
                <input
                  required
                  maxLength={500}
                  value={repairDescription}
                  onChange={(event) => setRepairDescription(event.target.value)}
                />
              </label>
              <div className="field-grid">
                <label className="field">
                  <span>Metal</span>
                  <select
                    value={repairMetal}
                    onChange={(event) => setRepairMetal(event.target.value as MetalRate['metal'])}
                  >
                    <option value="gold">Gold</option>
                    <option value="silver">Silver</option>
                  </select>
                </label>
                <label className="field">
                  <span>Purity</span>
                  <input
                    required
                    maxLength={20}
                    value={repairPurity}
                    onChange={(event) => setRepairPurity(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Weight in (g)</span>
                  <input
                    required
                    min="0.001"
                    step="0.001"
                    type="number"
                    value={repairWeight}
                    onChange={(event) => setRepairWeight(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Promised date</span>
                  <input
                    required
                    type="date"
                    min={workDate}
                    value={repairPromisedDate}
                    onChange={(event) => setRepairPromisedDate(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Estimated charge (₹)</span>
                  <input
                    required
                    min="0"
                    step="0.01"
                    type="number"
                    value={repairCharge}
                    onChange={(event) => setRepairCharge(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Advance (₹)</span>
                  <input
                    min="0"
                    step="0.01"
                    type="number"
                    value={repairAdvance}
                    onChange={(event) => setRepairAdvance(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Advance mode</span>
                  <select
                    value={repairMode}
                    onChange={(event) => setRepairMode(event.target.value as PaymentMode)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="bank">Bank transfer</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Notes</span>
                <textarea
                  maxLength={1000}
                  value={repairNotes}
                  onChange={(event) => setRepairNotes(event.target.value)}
                />
              </label>
              <button className="primary-button" disabled={working} type="submit">
                {working ? 'Saving...' : 'Create repair ticket'}
              </button>
            </form>
          </section>
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <h2>Repair register</h2>
                <p>
                  {data?.summary.pendingRepairs.count ?? 0} pending ·{' '}
                  {data?.summary.overdueRepairs.count ?? 0} overdue
                </p>
              </div>
            </div>
            {!data || data.repairs.length === 0 ? (
              <EmptyState
                title="No repair jobs"
                detail="Items received for repair will appear here."
              />
            ) : (
              <div className="repair-job-list">
                {data.repairs.map((repair) => {
                  const edit = repairEdit(repair)
                  return (
                    <article className="repair-job" key={repair.id}>
                      <div className="repair-job-heading">
                        <div>
                          <strong>
                            {repair.ticketNo} · {repair.partyName}
                          </strong>
                          <span>
                            {repair.description} · {repair.metal} {repair.purity}
                          </span>
                        </div>
                        <span
                          className={`tracking-pill ${repair.promisedDate < workDate && repair.status !== 'delivered' ? 'low-stock' : ''}`}
                        >
                          {repair.status}
                          {repair.promisedDate < workDate && repair.status !== 'delivered'
                            ? ' · overdue'
                            : ''}
                        </span>
                      </div>
                      <div className="repair-job-meta">
                        <span>
                          Received {repair.receivedDate} · due {repair.promisedDate}
                        </span>
                        <span>
                          Weight in {repair.weightInMg / 1000} g
                          {repair.weightOutMg ? ` · out ${repair.weightOutMg / 1000} g` : ''}
                        </span>
                        <span>
                          Charge {money(repair.chargePaise)} · paid {money(repair.paidPaise)} · due{' '}
                          {money(repair.balancePaise)}
                        </span>
                      </div>
                      <div className="field-grid repair-job-controls">
                        {repair.status === 'received' && (
                          <label className="field">
                            <span>Karigar</span>
                            <input
                              value={edit.karigar}
                              onChange={(event) =>
                                setRepairEdits((current) => ({
                                  ...current,
                                  [repair.id]: { ...edit, karigar: event.target.value }
                                }))
                              }
                            />
                          </label>
                        )}
                        {(repair.status === 'with_karigar' || repair.status === 'ready') && (
                          <label className="field">
                            <span>Weight out / returned (g)</span>
                            <input
                              min="0.001"
                              step="0.001"
                              type="number"
                              value={edit.weightOut}
                              onChange={(event) =>
                                setRepairEdits((current) => ({
                                  ...current,
                                  [repair.id]: { ...edit, weightOut: event.target.value }
                                }))
                              }
                            />
                          </label>
                        )}
                        {repair.status !== 'delivered' && (
                          <label className="field">
                            <span>Charge (₹)</span>
                            <input
                              min="0"
                              step="0.01"
                              type="number"
                              value={edit.charge}
                              onChange={(event) =>
                                setRepairEdits((current) => ({
                                  ...current,
                                  [repair.id]: { ...edit, charge: event.target.value }
                                }))
                              }
                            />
                          </label>
                        )}
                        {repair.balancePaise > 0 && (
                          <>
                            <label className="field">
                              <span>Collect (₹)</span>
                              <input
                                min="0.01"
                                step="0.01"
                                type="number"
                                value={edit.collection}
                                onChange={(event) =>
                                  setRepairEdits((current) => ({
                                    ...current,
                                    [repair.id]: { ...edit, collection: event.target.value }
                                  }))
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Mode</span>
                              <select
                                value={edit.mode}
                                onChange={(event) =>
                                  setRepairEdits((current) => ({
                                    ...current,
                                    [repair.id]: {
                                      ...edit,
                                      mode: event.target.value as PaymentMode
                                    }
                                  }))
                                }
                              >
                                <option value="cash">Cash</option>
                                <option value="upi">UPI</option>
                                <option value="card">Card</option>
                                <option value="bank">Bank</option>
                                <option value="cheque">Cheque</option>
                              </select>
                            </label>
                          </>
                        )}
                      </div>
                      <div className="row-actions repair-job-actions">
                        {repair.status === 'received' && (
                          <button
                            className="secondary-button"
                            disabled={working}
                            onClick={() => void updateRepair(repair, 'with_karigar')}
                            type="button"
                          >
                            Issue to karigar
                          </button>
                        )}
                        {repair.status === 'with_karigar' && (
                          <button
                            className="secondary-button"
                            disabled={working}
                            onClick={() => void updateRepair(repair, 'ready')}
                            type="button"
                          >
                            Receive back / mark ready
                          </button>
                        )}
                        {repair.status === 'ready' && (
                          <button
                            className="secondary-button"
                            disabled={working}
                            onClick={() => void updateRepair(repair, 'delivered')}
                            type="button"
                          >
                            Mark delivered
                          </button>
                        )}
                        {repair.balancePaise > 0 && (
                          <button
                            className="primary-button"
                            disabled={working || !edit.collection}
                            onClick={() => void collectRepair(repair)}
                            type="button"
                          >
                            Record collection
                          </button>
                        )}
                        <button
                          className="text-button"
                          onClick={() => void exportRepairSlip(repair.id)}
                          type="button"
                        >
                          A5 slip
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  )
}

function DocumentWorkspace({
  items,
  parties,
  settings,
  type,
  onCreated,
  setError
}: {
  items: Item[]
  parties: Party[]
  settings: AppSettings | null
  type: 'sale' | 'purchase'
  onCreated: (message: string) => void
  setError: (message: string) => void
}): React.JSX.Element {
  const [partyId, setPartyId] = useState('')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [itemId, setItemId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [rate, setRate] = useState('')
  const [discountPercent, setDiscountPercent] = useState('0')
  const [freeQuantity, setFreeQuantity] = useState('0')
  const [lotNo, setLotNo] = useState('')
  const [expiryDate, setExpiryDate] = useState('')
  const [payment, setPayment] = useState('')
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<DraftLine[]>([])
  const [metalRates, setMetalRates] = useState<MetalRate[]>([])
  const [exchangeOldGold, setExchangeOldGold] = useState(false)
  const [oldGoldMetal, setOldGoldMetal] = useState<MetalRate['metal']>('gold')
  const [oldGoldPurity, setOldGoldPurity] = useState('22K')
  const [oldGoldGrossWeight, setOldGoldGrossWeight] = useState('')
  const [oldGoldNetWeight, setOldGoldNetWeight] = useState('')
  const [oldGoldHuid, setOldGoldHuid] = useState('')
  const [oldGoldDeduction, setOldGoldDeduction] = useState('0')
  const [saving, setSaving] = useState(false)
  const isPurchase = type === 'purchase'
  const selectedItem = items.find((item) => item.id === itemId)
  const selectedMetalRate =
    selectedItem?.jewellery &&
    metalRates.find(
      (entry) =>
        entry.metal === selectedItem.jewellery?.metal &&
        entry.purity.toLowerCase() === selectedItem.jewellery?.purity.toLowerCase()
    )
  const oldGoldRate = metalRates.find(
    (entry) =>
      entry.metal === oldGoldMetal &&
      entry.purity.toLowerCase() === oldGoldPurity.trim().toLowerCase()
  )
  const oldGoldNetWeightMg = Math.round(Number(oldGoldNetWeight) * 1000)
  const oldGoldNetValuePaise =
    oldGoldRate && Number.isSafeInteger(oldGoldNetWeightMg) && oldGoldNetWeightMg > 0
      ? metalValuePaise(oldGoldNetWeightMg, oldGoldRate.ratePerGPaise)
      : 0
  const oldGoldDeductionPaise = Number.isFinite(Number(oldGoldDeduction))
    ? Math.max(0, Math.round(Number(oldGoldDeduction) * 100))
    : 0
  const oldGoldCreditPaise = Math.max(0, oldGoldNetValuePaise - oldGoldDeductionPaise)
  const availableParties = parties.filter((party) =>
    isPurchase ? party.kind !== 'customer' : party.kind !== 'supplier'
  )
  const subtotalPaise = lines.reduce((total, line) => {
    const isJewellerySale = !isPurchase && line.item.pricingModel === 'weight_based'
    return total + priceDraftLine(line, isJewellerySale).taxablePaise
  }, 0)

  useEffect(() => {
    let active = true
    if (!settings?.features.metalRates) return
    window.api
      .invoke('metal-rates:list', date)
      .then((rates) => {
        if (!active) return
        setMetalRates(rates)
        if (
          !isPurchase &&
          selectedItem?.jewellery &&
          selectedItem.pricingModel === 'weight_based'
        ) {
          const matchingRate = rates.find(
            (entry) =>
              entry.metal === selectedItem.jewellery?.metal &&
              entry.purity.toLowerCase() === selectedItem.jewellery?.purity.toLowerCase()
          )
          setRate(matchingRate ? (matchingRate.ratePerGPaise / 100).toFixed(2) : '')
        }
      })
      .catch((caught: unknown) => {
        if (active)
          setError(caught instanceof Error ? caught.message : 'Unable to load metal rates')
      })
    return () => {
      active = false
    }
  }, [date, isPurchase, selectedItem, settings?.features.metalRates, setError])

  const handleItemChange = (nextItemId: string): void => {
    setItemId(nextItemId)
    const item = items.find((entry) => entry.id === nextItemId)
    if (item) {
      if (!isPurchase && item.pricingModel === 'weight_based' && item.jewellery) {
        const matchingRate = metalRates.find(
          (entry) =>
            entry.metal === item.jewellery?.metal &&
            entry.purity.toLowerCase() === item.jewellery?.purity.toLowerCase()
        )
        setRate(matchingRate ? (matchingRate.ratePerGPaise / 100).toFixed(2) : '')
      } else {
        setRate(((isPurchase ? item.purchasePricePaise : item.salePricePaise) / 100).toFixed(2))
      }
    }
  }

  const addLine = (): void => {
    try {
      if (!selectedItem)
        throw new Error(`Choose an ${settings?.labels.item.toLowerCase() ?? 'item'}`)
      const discount = Number(discountPercent)
      if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
        throw new Error('Discount must be between 0 and 100%')
      }
      const freeQty = Number(freeQuantity)
      if (!Number.isFinite(freeQty) || freeQty < 0)
        throw new Error('Free quantity cannot be negative')
      const jewellerySale = !isPurchase && selectedItem.pricingModel === 'weight_based'
      let lineRatePaise: number
      if (jewellerySale) {
        if (!selectedItem.jewellery) {
          throw new Error('This jewellery item is missing its weight and purity details')
        }
        if (!selectedMetalRate) {
          throw new Error(
            `No metal rate is available for ${selectedItem.jewellery.metal} ${selectedItem.jewellery.purity} on or before ${date}`
          )
        }
        lineRatePaise = selectedMetalRate.ratePerGPaise
      } else {
        lineRatePaise = rupeesToPaise(rate)
      }
      const line: DraftLine = {
        item: selectedItem,
        itemId: selectedItem.id,
        qtyMilli: quantityToMilli(quantity),
        ratePaise: lineRatePaise,
        discountBp: Math.round(discount * 100),
        freeQtyMilli: freeQty > 0 ? Math.round(freeQty * 1000) : 0,
        ...(isPurchase && lotNo.trim() ? { lotNo: lotNo.trim() } : {}),
        ...(isPurchase && expiryDate ? { expiryDate } : {})
      }
      setLines((current) => [...current, line])
      setItemId('')
      setQuantity('1')
      setDiscountPercent('0')
      setFreeQuantity('0')
      setLotNo('')
      setExpiryDate('')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to add this line')
    }
  }

  const saveDocument = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      if (lines.length === 0) throw new Error('Add at least one item before saving')
      if (isPurchase && !partyId) throw new Error('Select a supplier for this purchase')
      if (exchangeOldGold && !partyId) {
        throw new Error('Select a customer to record an old-gold exchange')
      }
      if (exchangeOldGold && !oldGoldRate) {
        throw new Error(
          `Set a ${oldGoldMetal} ${oldGoldPurity} metal rate before recording the exchange`
        )
      }
      const result = await window.api.invoke('documents:create', {
        type,
        ...(partyId ? { partyId } : {}),
        date,
        lines: lines.map(toDocumentLine),
        paymentPaise: payment ? rupeesToPaise(payment) : 0,
        paymentMode,
        ...(exchangeOldGold
          ? {
              oldGoldExchange: {
                metal: oldGoldMetal,
                grossWeightMg: gramsToMilligrams(oldGoldGrossWeight),
                netWeightMg: gramsToMilligrams(oldGoldNetWeight),
                purity: oldGoldPurity.trim(),
                ...(oldGoldHuid.trim() ? { huid: oldGoldHuid.trim() } : {}),
                deductionPaise: rupeesToPaise(oldGoldDeduction)
              }
            }
          : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {})
      })
      onCreated(
        `${result.number} finalized · ${money(result.totalPaise)}${
          result.exchangeCreditPaise
            ? ` · old-gold credit ${money(result.exchangeCreditPaise)}`
            : ''
        }`
      )
      setLines([])
      setPartyId('')
      setPayment('')
      setNotes('')
      setExchangeOldGold(false)
      setOldGoldGrossWeight('')
      setOldGoldNetWeight('')
      setOldGoldHuid('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save document')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow={isPurchase ? 'INVENTORY IN' : 'INVENTORY OUT'}
        title={isPurchase ? 'New purchase' : 'New sale'}
        description={
          isPurchase
            ? 'Record a supplier bill and add stock in one step.'
            : 'Build a GST-ready customer invoice and update stock.'
        }
        action={
          <span className="shortcut-hint">
            <kbd>F2</kbd> add line <kbd>F4</kbd> payment <kbd>F9</kbd> save
          </span>
        }
      />
      <form
        className="billing-layout"
        id="document-form"
        onSubmit={(event) => void saveDocument(event)}
      >
        <div className="billing-main">
          <section className="panel form-panel">
            <div className="section-title">
              <span className="step-number">01</span>
              <div>
                <h2>Document details</h2>
                <p>Choose the party and invoice date.</p>
              </div>
            </div>
            <div className="field-grid document-fields">
              <label className="field">
                <span>{isPurchase ? 'Supplier' : 'Customer'}</span>
                <select value={partyId} onChange={(event) => setPartyId(event.target.value)}>
                  <option value="">{isPurchase ? 'Select supplier' : 'Walk-in customer'}</option>
                  {availableParties.map((party) => (
                    <option key={party.id} value={party.id}>
                      {party.name}
                      {party.gstin ? ` · ${party.gstin}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Document date</span>
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </label>
            </div>
          </section>

          <section className="panel form-panel">
            <div className="section-title">
              <span className="step-number">02</span>
              <div>
                <h2>Line items</h2>
                <p>Jewellery sales use the item’s weight and the selected-date metal rate.</p>
              </div>
            </div>
            <div className="line-entry-grid">
              <label className="field item-entry">
                <span>Item</span>
                <select
                  id="line-item-search"
                  value={itemId}
                  onChange={(event) => handleItemChange(event.target.value)}
                >
                  <option value="">Search or select item</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ·{' '}
                      {formatQuantity(Math.max(0, item.stockMilli - item.reservedMilli))}{' '}
                      {item.baseUnit} available
                    </option>
                  ))}
                </select>
              </label>
              <label className="field narrow-field">
                <span>Qty</span>
                <input
                  min="0.001"
                  step="0.001"
                  type="number"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>
              <label className="field narrow-field">
                <span>
                  {!isPurchase && selectedItem?.pricingModel === 'weight_based'
                    ? 'Metal rate (₹/g)'
                    : 'Rate (₹)'}
                </span>
                <input
                  min="0"
                  step="0.01"
                  type="number"
                  value={rate}
                  readOnly={!isPurchase && selectedItem?.pricingModel === 'weight_based'}
                  onChange={(event) => setRate(event.target.value)}
                />
              </label>
              <label className="field narrow-field">
                <span>Disc. %</span>
                <input
                  min="0"
                  max="100"
                  step="0.01"
                  type="number"
                  value={discountPercent}
                  onChange={(event) => setDiscountPercent(event.target.value)}
                />
              </label>
              <button className="add-line-button" onClick={addLine} type="button">
                ＋ Add
              </button>
              {settings?.features.freeQty && (
                <label className="field narrow-field">
                  <span>Free qty</span>
                  <input
                    min="0"
                    step="0.001"
                    type="number"
                    value={freeQuantity}
                    onChange={(event) => setFreeQuantity(event.target.value)}
                  />
                </label>
              )}
              {isPurchase &&
                settings?.features.batches &&
                selectedItem?.trackingMode === 'batch' && (
                  <>
                    <label className="field">
                      <span>Batch / lot no.</span>
                      <input
                        maxLength={100}
                        value={lotNo}
                        onChange={(event) => setLotNo(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Expiry</span>
                      <input
                        type="date"
                        value={expiryDate}
                        onChange={(event) => setExpiryDate(event.target.value)}
                      />
                    </label>
                  </>
                )}
            </div>
            <div className="table-scroll lines-table">
              {lines.length === 0 ? (
                <div className="line-empty">
                  Your invoice is empty. Select an item above to add a line.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>ITEM</th>
                      <th>QTY</th>
                      <th>RATE</th>
                      <th>GST</th>
                      <th className="align-right">AMOUNT</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, index) => {
                      const linePrice = priceDraftLine(
                        line,
                        !isPurchase && line.item.pricingModel === 'weight_based'
                      )
                      return (
                        <tr key={`${line.itemId}-${index}`}>
                          <td>
                            <strong>{line.item.name}</strong>
                            <small className="sub-cell">
                              {line.item.hsn ? `HSN ${line.item.hsn} · ` : ''}
                              {line.item.baseUnit}
                            </small>
                            {line.item.jewellery && (
                              <small className="sub-cell">
                                {line.item.jewellery.metal} · {line.item.jewellery.purity} ·{' '}
                                {line.item.jewellery.netWeightMg / 1000} g net
                                {line.item.jewellery.huid
                                  ? ` · HUID ${line.item.jewellery.huid}`
                                  : ''}
                              </small>
                            )}
                          </td>
                          <td>
                            {formatQuantity(line.qtyMilli)}
                            {line.freeQtyMilli > 0 && (
                              <small className="sub-cell">
                                + {formatQuantity(line.freeQtyMilli)} free
                              </small>
                            )}
                          </td>
                          <td>{money(line.ratePaise)}</td>
                          <td>
                            <span className="tax-pill">{line.item.taxRateBp / 100}%</span>
                          </td>
                          <td className="align-right amount-cell">
                            {money(linePrice.taxablePaise)}
                          </td>
                          <td>
                            <button
                              aria-label={`Remove ${line.item.name}`}
                              className="remove-line"
                              onClick={() =>
                                setLines((current) =>
                                  current.filter((_, lineIndex) => lineIndex !== index)
                                )
                              }
                              type="button"
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {!isPurchase && settings?.features.metalRates && (
            <section className="panel form-panel">
              <div className="section-title">
                <span className="step-number">03</span>
                <div>
                  <h2>Old-gold exchange</h2>
                  <p>
                    Exchange value is recorded as a bill credit; GST is not calculated on the old
                    ornament.
                  </p>
                </div>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={exchangeOldGold}
                  onChange={(event) => setExchangeOldGold(event.target.checked)}
                />
                <span>Apply old gold against this sale</span>
              </label>
              {exchangeOldGold && (
                <>
                  <div className="field-grid">
                    <label className="field">
                      <span>Metal</span>
                      <select
                        value={oldGoldMetal}
                        onChange={(event) =>
                          setOldGoldMetal(event.target.value as MetalRate['metal'])
                        }
                      >
                        <option value="gold">Gold</option>
                        <option value="silver">Silver</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Purity</span>
                      <input
                        list="old-gold-purities"
                        required
                        maxLength={20}
                        value={oldGoldPurity}
                        onChange={(event) => setOldGoldPurity(event.target.value)}
                      />
                      <datalist id="old-gold-purities">
                        {['24K', '22K', '20K', '18K', '14K', '999', '995', '916', '750', '585'].map(
                          (entry) => (
                            <option key={entry} value={entry} />
                          )
                        )}
                      </datalist>
                    </label>
                    <label className="field">
                      <span>Gross weight (g)</span>
                      <input
                        type="number"
                        min="0.001"
                        step="0.001"
                        required
                        value={oldGoldGrossWeight}
                        onChange={(event) => setOldGoldGrossWeight(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Net weight (g)</span>
                      <input
                        type="number"
                        min="0.001"
                        step="0.001"
                        required
                        value={oldGoldNetWeight}
                        onChange={(event) => setOldGoldNetWeight(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Hallmark / HUID</span>
                      <input
                        maxLength={40}
                        value={oldGoldHuid}
                        onChange={(event) => setOldGoldHuid(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Deduction (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={oldGoldDeduction}
                        onChange={(event) => setOldGoldDeduction(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="inline-total">
                    <span>
                      Effective rate{' '}
                      {oldGoldRate ? `${money(oldGoldRate.ratePerGPaise)}/g` : 'not set'}
                    </span>
                    <strong>Exchange credit: {money(oldGoldCreditPaise)}</strong>
                  </div>
                  <p className="muted">
                    Set a matching {oldGoldMetal} {oldGoldPurity || 'purity'} rate for this invoice
                    date in Metal rates. The credit is applied after GST on the new items.
                  </p>
                </>
              )}
            </section>
          )}

          <section className="panel form-panel">
            <div className="section-title">
              <span className="step-number">
                {!isPurchase && settings?.features.metalRates ? '04' : '03'}
              </span>
              <div>
                <h2>Payment & notes</h2>
                <p>Record any amount received or paid now.</p>
              </div>
            </div>
            <div className="field-grid payment-fields">
              <label className="field">
                <span>Paid now (₹)</span>
                <input
                  id="payment-amount"
                  min="0"
                  step="0.01"
                  type="number"
                  value={payment}
                  onChange={(event) => setPayment(event.target.value)}
                  placeholder="0.00"
                />
              </label>
              <label className="field">
                <span>Payment method</span>
                <select
                  value={paymentMode}
                  onChange={(event) => setPaymentMode(event.target.value as typeof paymentMode)}
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="bank">Bank transfer</option>
                  <option value="cheque">Cheque</option>
                </select>
              </label>
              <label className="field notes-field">
                <span>Notes</span>
                <input
                  maxLength={1000}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional note for this document"
                />
              </label>
            </div>
          </section>
        </div>

        <aside className="panel bill-summary">
          <div className="summary-head">
            <span className="summary-icon">{isPurchase ? '↙' : '↗'}</span>
            <div>
              <strong>{isPurchase ? 'Purchase summary' : 'Invoice summary'}</strong>
              <span>{date}</span>
            </div>
          </div>
          <div className="summary-lines">
            <div>
              <span>Line items</span>
              <strong>{lines.length}</strong>
            </div>
            <div>
              <span>Subtotal (before GST)</span>
              <strong>{money(subtotalPaise)}</strong>
            </div>
            {exchangeOldGold && (
              <div>
                <span>Old-gold exchange credit</span>
                <strong>−{money(oldGoldCreditPaise)}</strong>
              </div>
            )}
          </div>
          <div className="summary-total">
            <span>{isPurchase ? 'Estimated total' : 'Estimated taxable'}</span>
            <strong>{money(subtotalPaise)}</strong>
            <small>GST is finalized per line at save</small>
          </div>
          <button
            className="primary-button save-document-button"
            disabled={saving || lines.length === 0}
            type="submit"
          >
            {saving ? 'Saving...' : isPurchase ? 'Finalize purchase' : 'Finalize invoice'}{' '}
            <span>→</span>
          </button>
          <p className="immutable-note">
            <span>▣</span> Finalized documents are immutable. Use a credit or debit note for
            corrections.
          </p>
        </aside>
      </form>
    </>
  )
}

function ReportsPage({
  reports,
  documents,
  canExport,
  onExportGstExcel,
  onExportGstJson,
  onExportStockExcel,
  onExportStockPdf,
  onEditDocument,
  onExportInvoice
}: {
  reports: ReportData | null
  documents: DocumentSummary[]
  canExport: boolean
  onExportGstExcel: (period: string) => void
  onExportGstJson: (period: string) => void
  onExportStockExcel: () => void
  onExportStockPdf: () => void
  onEditDocument: (id: string) => void
  onExportInvoice: (id: string) => void
}): React.JSX.Element {
  const [period, setPeriod] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  return (
    <>
      <PageHeading
        eyebrow="TAX & BUSINESS REPORTING"
        title="Reports"
        description="Review finalized sales, purchases, GST collected and inventory health."
        action={
          canExport && (
            <div className="report-actions">
              <label className="report-period">
                Reporting month
                <input
                  type="month"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                />
              </label>
              <button
                className="secondary-button"
                disabled={!period}
                onClick={() => onExportGstExcel(period)}
                type="button"
              >
                GSTR-1 Excel
              </button>
              <button
                className="secondary-button"
                disabled={!period}
                onClick={() => onExportGstJson(period)}
                type="button"
              >
                GSTR-1 JSON
              </button>
              <button className="secondary-button" onClick={onExportStockExcel} type="button">
                Stock Excel
              </button>
              <button className="secondary-button" onClick={onExportStockPdf} type="button">
                Stock PDF
              </button>
            </div>
          )
        }
      />
      <section className="metric-grid report-metrics">
        <MetricCard
          label="Sales register"
          value={money(reports?.sales.totalPaise ?? 0)}
          detail={`${reports?.sales.count ?? 0} invoices`}
          icon="↗"
          tone="blue"
        />
        <MetricCard
          label="Purchase register"
          value={money(reports?.purchases.totalPaise ?? 0)}
          detail={`${reports?.purchases.count ?? 0} entries`}
          icon="↙"
          tone="violet"
        />
        <MetricCard
          label="CGST + SGST"
          value={money((reports?.sales.cgstPaise ?? 0) + (reports?.sales.sgstPaise ?? 0))}
          detail="Intra-state outward tax"
          icon="₹"
          tone="green"
        />
        <MetricCard
          label="IGST"
          value={money(reports?.sales.igstPaise ?? 0)}
          detail="Inter-state outward tax"
          icon="₹"
          tone="amber"
        />
      </section>
      <div className="panel table-panel report-table-panel">
        <div className="panel-heading">
          <div>
            <h2>Document register</h2>
            <p>Latest sales and purchase documents</p>
          </div>
          <span className="record-count">{documents.length} recent</span>
        </div>
        {documents.length === 0 ? (
          <EmptyState
            title="No documents to report"
            detail="Finalized invoices and purchases will appear here."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>DOCUMENT</th>
                  <th>TYPE</th>
                  <th>PARTY</th>
                  <th>DATE</th>
                  <th className="align-right">TAXABLE + TAX</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {documents.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <strong>{doc.number}</strong>
                    </td>
                    <td>
                      <span className="tracking-pill">{documentTypeLabel(doc.type)}</span>
                    </td>
                    <td>{doc.partyName || 'Walk-in'}</td>
                    <td>{doc.date}</td>
                    <td className="align-right amount-cell">{money(doc.totalPaise)}</td>
                    <td>
                      <button
                        className="text-button"
                        onClick={() => onExportInvoice(doc.id)}
                        type="button"
                      >
                        A5 PDF
                      </button>
                      {canExport && doc.canEdit && (
                        <button
                          className="text-button"
                          onClick={() => onEditDocument(doc.id)}
                          type="button"
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="report-disclaimer">
        <strong>Tax reporting note</strong>
        <span>
          These summaries are generated from finalized local documents. Review GST treatment and
          statutory filings with your tax professional before submission.
        </span>
      </div>
    </>
  )
}

function AdminPage({
  currentUser,
  onRestored,
  setError,
  setNotice
}: {
  currentUser: AuthenticatedUser
  onRestored: () => Promise<void>
  setError: (message: string) => void
  setNotice: (message: string) => void
}): React.JSX.Element {
  const [users, setUsers] = useState<UserAccount[]>([])
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [role, setRole] = useState<UserRole>('staff')
  const [password, setPassword] = useState('')
  const [resetUserId, setResetUserId] = useState('')
  const [resetPassword, setResetPassword] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [updateVersion, setUpdateVersion] = useState('')
  const [updateReady, setUpdateReady] = useState(false)
  const [working, setWorking] = useState(false)

  const refreshUsers = useCallback(async (): Promise<void> => {
    if (currentUser.role === 'owner') {
      try {
        setUsers(await window.api.invoke('users:list'))
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Unable to load user accounts')
      }
    }
  }, [currentUser.role, setError])

  useEffect(() => {
    if (currentUser.role === 'owner') {
      void window.api
        .invoke('users:list')
        .then(setUsers)
        .catch((caught: unknown) => {
          setError(caught instanceof Error ? caught.message : 'Unable to load user accounts')
        })
    }
  }, [currentUser.role, setError])

  const addUser = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setRecoveryCode('')
    setWorking(true)
    try {
      const result = await window.api.invoke('users:create', {
        name: name.trim(),
        username: username.trim(),
        role,
        password
      })
      setRecoveryCode(result.recoveryCode)
      setName('')
      setUsername('')
      setPassword('')
      setNotice(`Account ${result.account.username} created; save its recovery code below.`)
      await refreshUsers()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create user account')
    } finally {
      setWorking(false)
    }
  }

  const updateUser = async (user: UserAccount, changes: Partial<UserAccount>): Promise<void> => {
    setError('')
    try {
      await window.api.invoke('users:update', {
        id: user.id,
        role: changes.role ?? user.role,
        isActive: changes.isActive ?? user.isActive
      })
      await refreshUsers()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to update user account')
    }
  }

  const handleResetPassword = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setRecoveryCode('')
    setWorking(true)
    try {
      const result = await window.api.invoke('users:reset-password', {
        id: resetUserId,
        password: resetPassword
      })
      setRecoveryCode(result.recoveryCode)
      setResetPassword('')
      setNotice('Password reset. Securely give the user their new password and recovery code.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to reset password')
    } finally {
      setWorking(false)
    }
  }

  const handleRecoveryCode = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setRecoveryCode('')
    setWorking(true)
    try {
      const result = await window.api.invoke('auth:recovery-code', {
        password: currentPassword
      })
      setRecoveryCode(result.recoveryCode)
      setCurrentPassword('')
      setNotice('Save this new recovery code. Your previous code is no longer valid.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create a recovery code')
    } finally {
      setWorking(false)
    }
  }

  const handleBackup = async (): Promise<void> => {
    setError('')
    try {
      const result = await window.api.invoke('backup:create')
      if (!result.cancelled) setNotice(`Database backup saved: ${result.filePath}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create a backup')
    }
  }

  const handleRestore = async (): Promise<void> => {
    if (
      !window.confirm(
        'Restore replaces the current business database with the selected backup. A safety copy of the current database will be made first. Continue?'
      )
    ) {
      return
    }
    setError('')
    setWorking(true)
    try {
      const result = await window.api.invoke('backup:restore')
      if (!result.cancelled) await onRestored()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to restore the backup')
    } finally {
      setWorking(false)
    }
  }

  const checkUpdates = async (): Promise<void> => {
    setError('')
    setUpdateReady(false)
    setWorking(true)
    try {
      const result = await window.api.invoke('updates:check')
      if (result.status === 'downloaded') {
        setUpdateVersion(result.version ?? '')
        setUpdateReady(true)
        setNotice(`Update ${result.version ?? ''} downloaded. Restart to install.`)
      } else if (result.status === 'not-configured') {
        setNotice('App updates are not configured yet. A GitHub Releases repository is required.')
      } else if (result.status === 'development') {
        setNotice('App update checks are available in packaged releases, not development mode.')
      } else {
        setNotice('You are using the latest version.')
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to check for updates')
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="ACCESS & MAINTENANCE"
        title="Users & data"
        description="Manage local access, database backups, and application updates."
      />
      <section className="panel admin-panel">
        <div className="panel-heading">
          <div>
            <h2>My password recovery</h2>
            <p>
              Create or replace your one-time recovery code. You must enter your current password.
            </p>
          </div>
        </div>
        <form className="admin-actions" onSubmit={(event) => void handleRecoveryCode(event)}>
          <label className="field recovery-password-field">
            <span>Current password</span>
            <input
              autoComplete="current-password"
              onChange={(event) => setCurrentPassword(event.target.value)}
              required
              type="password"
              value={currentPassword}
            />
          </label>
          <button className="secondary-button" disabled={working} type="submit">
            Generate recovery code
          </button>
        </form>
        {recoveryCode && (
          <div className="recovery-callout">
            <strong>
              One-time recovery code — save privately or share securely with the account holder:
            </strong>
            <code>{recoveryCode}</code>
          </div>
        )}
      </section>
      {currentUser.role === 'owner' && (
        <section className="panel admin-panel">
          <div className="panel-heading">
            <div>
              <h2>User accounts</h2>
              <p>
                Owner manages accounts. Managers can run the business and export reports; staff can
                use billing workflows.
              </p>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>NAME</th>
                  <th>USERNAME</th>
                  <th>ROLE</th>
                  <th>STATUS</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>{user.displayName}</td>
                    <td>{user.username}</td>
                    <td>
                      <select
                        aria-label={`Role for ${user.username}`}
                        disabled={user.id === currentUser.id}
                        onChange={(event) =>
                          void updateUser(user, { role: event.target.value as UserRole })
                        }
                        value={user.role}
                      >
                        <option value="owner">Owner</option>
                        <option value="manager">Manager</option>
                        <option value="staff">Staff</option>
                      </select>
                    </td>
                    <td>{user.isActive ? 'Active' : 'Inactive'}</td>
                    <td>
                      {user.id !== currentUser.id && (
                        <button
                          className="text-button"
                          onClick={() => void updateUser(user, { isActive: !user.isActive })}
                          type="button"
                        >
                          {user.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="modal-form admin-form" onSubmit={(event) => void addUser(event)}>
            <h3>Add account</h3>
            <div className="field-grid">
              <label className="field">
                <span>Display name</span>
                <input
                  maxLength={100}
                  onChange={(event) => setName(event.target.value)}
                  required
                  value={name}
                />
              </label>
              <label className="field">
                <span>Username</span>
                <input
                  maxLength={40}
                  minLength={3}
                  onChange={(event) => setUsername(event.target.value)}
                  pattern="[A-Za-z0-9._-]+"
                  required
                  value={username}
                />
              </label>
            </div>
            <div className="field-grid">
              <label className="field">
                <span>Role</span>
                <select onChange={(event) => setRole(event.target.value as UserRole)} value={role}>
                  <option value="staff">Staff</option>
                  <option value="manager">Manager</option>
                  <option value="owner">Owner</option>
                </select>
              </label>
              <label className="field">
                <span>Temporary password (10+ characters)</span>
                <input
                  maxLength={128}
                  minLength={10}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>
            </div>
            <button className="primary-button" disabled={working} type="submit">
              Add user account
            </button>
          </form>
          {users.length > 1 && (
            <form
              className="modal-form admin-form reset-form"
              onSubmit={(event) => void handleResetPassword(event)}
            >
              <h3>Reset a user password</h3>
              <div className="field-grid">
                <label className="field">
                  <span>User account</span>
                  <select
                    onChange={(event) => setResetUserId(event.target.value)}
                    required
                    value={resetUserId}
                  >
                    <option value="">Select account</option>
                    {users
                      .filter((user) => user.id !== currentUser.id && user.isActive)
                      .map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.displayName} · {user.username}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span>New password (10+ characters)</span>
                  <input
                    maxLength={128}
                    minLength={10}
                    onChange={(event) => setResetPassword(event.target.value)}
                    required
                    type="password"
                    value={resetPassword}
                  />
                </label>
              </div>
              <button className="secondary-button" disabled={working || !resetUserId} type="submit">
                Reset password
              </button>
            </form>
          )}
        </section>
      )}

      <div className="admin-tools-grid">
        {currentUser.role === 'owner' && (
          <section className="panel admin-panel">
            <div className="panel-heading">
              <div>
                <h2>Database backup & restore</h2>
                <p>Backups contain business records and account data. Store them securely.</p>
              </div>
            </div>
            <div className="admin-actions">
              <button
                className="secondary-button"
                onClick={() => void handleBackup()}
                type="button"
              >
                Create backup
              </button>
              <button
                className="secondary-button"
                disabled={working}
                onClick={() => void handleRestore()}
                type="button"
              >
                Restore backup
              </button>
            </div>
            <small className="admin-note">
              Restore validates the selected database and automatically saves a rollback copy before
              replacing the current data.
            </small>
          </section>
        )}
        <section className="panel admin-panel">
          <div className="panel-heading">
            <div>
              <h2>Customer app updates</h2>
              <p>Check GitHub Releases for a newer version of ক্যাশবাক্স.</p>
            </div>
          </div>
          <div className="admin-actions">
            <button
              className="secondary-button"
              disabled={working}
              onClick={() => void checkUpdates()}
              type="button"
            >
              {working ? 'Please wait...' : 'Check for updates'}
            </button>
            {updateReady && (
              <button
                className="primary-button"
                onClick={() => void window.api.invoke('updates:install')}
                type="button"
              >
                Restart to install {updateVersion}
              </button>
            )}
          </div>
          <small className="admin-note">
            Requires a configured GitHub repository and published release artifacts. Development
            builds cannot update.
          </small>
        </section>
      </div>
    </>
  )
}

function SetupScreen({
  onComplete,
  error,
  setError
}: {
  onComplete: () => Promise<void>
  error: string
  setError: (message: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [gstin, setGstin] = useState('')
  const [stateCode, setStateCode] = useState('')
  const [profileKey, setProfileKey] = useState<ProfileKey>('fmcg')
  const [isComposition, setIsComposition] = useState(false)
  const [saving, setSaving] = useState(false)

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await window.api.invoke('app:setup', {
        name: name.trim(),
        ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}),
        stateCode: (gstin.trim().slice(0, 2) || stateCode).trim(),
        profileKey,
        isComposition
      })
      await onComplete()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save business profile')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="setup-shell">
      <div className="setup-aside">
        <div className="brand setup-brand">
          <div className="brand-mark">ক</div>
          <div>
            <strong>ক্যাশবাক্স</strong>
            <span>GST · Billing · Stock</span>
          </div>
        </div>
        <div className="setup-aside-content">
          <span className="eyebrow">YOUR BUSINESS, ORGANIZED</span>
          <h1>A clearer way to run your business.</h1>
          <p>
            Manage GST billing, inventory and parties from one secure workspace on your computer.
          </p>
          <div className="setup-feature-list">
            <span>
              <i>✓</i> GST-ready invoices
            </span>
            <span>
              <i>✓</i> Live stock tracking
            </span>
            <span>
              <i>✓</i> Your data stays local
            </span>
          </div>
        </div>
        <span className="setup-footer">A smarter start for your business.</span>
      </div>
      <main className="setup-main">
        <form className="setup-form" onSubmit={(event) => void submit(event)}>
          <span className="eyebrow">FIRST-TIME SETUP</span>
          <h2>Let’s set up your business</h2>
          <p>These details personalize your GST invoices and workspace.</p>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          <label className="field">
            <span>Business name</span>
            <input
              autoFocus
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Sharma Trading Co."
              required
              value={name}
            />
          </label>
          <div className="field-grid">
            <label className="field">
              <span>
                GSTIN <small>Optional</small>
              </span>
              <input
                maxLength={15}
                onChange={(event) => {
                  const value = event.target.value.toUpperCase()
                  setGstin(value)
                  if (value.length >= 2) setStateCode(value.slice(0, 2))
                }}
                placeholder="15-character GSTIN"
                value={gstin}
              />
            </label>
            <label className="field">
              <span>State code</span>
              <input
                maxLength={2}
                onChange={(event) => setStateCode(event.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 27"
                required
                value={stateCode}
              />
            </label>
          </div>
          <fieldset className="profile-picker">
            <legend>What kind of business do you run?</legend>
            <div className="profile-options">
              {(
                [
                  {
                    key: 'fmcg',
                    title: 'FMCG & retail',
                    description: 'Batches, schemes & cases',
                    icon: '▣'
                  },
                  {
                    key: 'medical',
                    title: 'Pharmacy',
                    description: 'Expiry & schedule tracking',
                    icon: '✚'
                  },
                  {
                    key: 'jeweller',
                    title: 'Jewellery',
                    description: 'Weight, purity & making',
                    icon: '◇'
                  }
                ] as const
              ).map((profile) => (
                <button
                  className={`profile-option ${profileKey === profile.key ? 'selected' : ''}`}
                  key={profile.key}
                  onClick={() => setProfileKey(profile.key)}
                  type="button"
                >
                  <span className="profile-icon">{profile.icon}</span>
                  <strong>{profile.title}</strong>
                  <small>{profile.description}</small>
                  <span className="profile-radio">{profileKey === profile.key ? '✓' : ''}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <label className="composition-toggle">
            <input
              checked={isComposition}
              onChange={(event) => setIsComposition(event.target.checked)}
              type="checkbox"
            />
            <span>
              <strong>Composition scheme</strong>
              <small>Apply composition billing rules to this business.</small>
            </span>
          </label>
          <button className="primary-button setup-submit" disabled={saving} type="submit">
            {saving ? 'Setting up...' : 'Create my workspace'} <span>→</span>
          </button>
          <small className="setup-privacy">
            Your business records are stored in a local SQLite database on this device.
          </small>
        </form>
      </main>
    </div>
  )
}

function Modal({
  title,
  description,
  children,
  onClose
}: {
  title: string
  description: string
  children: React.ReactNode
  onClose: () => void
}): React.JSX.Element {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section aria-labelledby="modal-title" aria-modal="true" className="modal" role="dialog">
        <div className="modal-heading">
          <div>
            <h2 id="modal-title">{title}</h2>
            <p>{description}</p>
          </div>
          <button aria-label="Close dialog" className="modal-close" onClick={onClose} type="button">
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

function MetalRatesPage({
  setError,
  setNotice
}: {
  setError: (message: string) => void
  setNotice: (message: string) => void
}): React.JSX.Element {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [metal, setMetal] = useState<MetalRate['metal']>('gold')
  const [purity, setPurity] = useState('22K')
  const [ratePerGram, setRatePerGram] = useState('')
  const [rates, setRates] = useState<MetalRate[]>([])
  const [saving, setSaving] = useState(false)

  const loadRates = useCallback(
    async (rateDate: string): Promise<void> => {
      try {
        setRates(await window.api.invoke('metal-rates:list', rateDate))
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Unable to load metal rates')
      }
    },
    [setError]
  )

  useEffect(() => {
    let active = true
    window.api
      .invoke('metal-rates:list', date)
      .then((nextRates) => {
        if (active) setRates(nextRates)
      })
      .catch((caught: unknown) => {
        if (active)
          setError(caught instanceof Error ? caught.message : 'Unable to load metal rates')
      })
    return () => {
      active = false
    }
  }, [date, setError])

  const saveRate = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await window.api.invoke('metal-rates:save', {
        date,
        metal,
        purity: purity.trim(),
        ratePerGPaise: rupeesToPaise(ratePerGram)
      })
      setRatePerGram('')
      await loadRates(date)
      setNotice(`${metal === 'gold' ? 'Gold' : 'Silver'} ${purity.trim()} rate saved for ${date}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save metal rate')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="JEWELLERY PRICING"
        title="Daily metal rates"
        description="Rates are effective from their saved date and apply to invoices on or after that date."
      />
      <div className="operations-columns">
        <section className="panel form-panel">
          <div className="panel-heading">
            <div>
              <h2>Set a rate</h2>
              <p>Enter the price per gram for each metal and purity.</p>
            </div>
          </div>
          <form className="operations-form" onSubmit={(event) => void saveRate(event)}>
            <label className="field">
              <span>Effective date</span>
              <input
                required
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <div className="field-grid">
              <label className="field">
                <span>Metal</span>
                <select
                  value={metal}
                  onChange={(event) => setMetal(event.target.value as MetalRate['metal'])}
                >
                  <option value="gold">Gold</option>
                  <option value="silver">Silver</option>
                </select>
              </label>
              <label className="field">
                <span>Purity</span>
                <input
                  list="metal-rate-purities"
                  maxLength={20}
                  required
                  value={purity}
                  onChange={(event) => setPurity(event.target.value)}
                />
                <datalist id="metal-rate-purities">
                  {['24K', '22K', '20K', '18K', '14K', '999', '995', '916', '750', '585'].map(
                    (entry) => (
                      <option key={entry} value={entry} />
                    )
                  )}
                </datalist>
              </label>
            </div>
            <label className="field">
              <span>Rate per gram (₹)</span>
              <input
                min="0.01"
                required
                step="0.01"
                type="number"
                value={ratePerGram}
                onChange={(event) => setRatePerGram(event.target.value)}
              />
            </label>
            <button className="primary-button" disabled={saving} type="submit">
              {saving ? 'Saving...' : 'Save metal rate'}
            </button>
          </form>
        </section>
        <section className="panel table-panel">
          <div className="panel-heading">
            <div>
              <h2>Rates available on {date}</h2>
              <p>Each row shows the latest rate effective on the selected date.</p>
            </div>
            <span className="record-count">{rates.length} rates</span>
          </div>
          {rates.length === 0 ? (
            <EmptyState
              title="No metal rates set"
              detail="Add a rate to enable weight-based jewellery billing."
            />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>METAL</th>
                    <th>PURITY</th>
                    <th>EFFECTIVE DATE</th>
                    <th className="align-right">RATE / G</th>
                  </tr>
                </thead>
                <tbody>
                  {rates.map((entry) => (
                    <tr key={`${entry.metal}-${entry.purity}`}>
                      <td>{entry.metal}</td>
                      <td>{entry.purity}</td>
                      <td>{entry.date}</td>
                      <td className="align-right amount-cell">{money(entry.ratePerGPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}

function ItemForm({
  settings,
  onClose,
  onSaved,
  setError
}: {
  settings: AppSettings | null
  onClose: () => void
  onSaved: () => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [sku, setSku] = useState('')
  const [hsn, setHsn] = useState('')
  const [unit, setUnit] = useState(settings?.defaults.units[0] ?? 'pcs')
  const [salePrice, setSalePrice] = useState('')
  const [purchasePrice, setPurchasePrice] = useState('')
  const [mrp, setMrp] = useState('')
  const [taxRateBp, setTaxRateBp] = useState(1800)
  const [trackingMode, setTrackingMode] = useState<TrackingMode>(
    settings?.defaults.trackingMode ?? 'none'
  )
  const [minStock, setMinStock] = useState('0')
  const [metal, setMetal] = useState<JewelleryDetails['metal']>('gold')
  const [purity, setPurity] = useState('22K')
  const [grossWeight, setGrossWeight] = useState('')
  const [netWeight, setNetWeight] = useState('')
  const [huid, setHuid] = useState('')
  const [makingType, setMakingType] = useState<JewelleryDetails['makingType']>('per_gram')
  const [makingValue, setMakingValue] = useState('')
  const [wastagePercent, setWastagePercent] = useState('0')
  const [stoneCharges, setStoneCharges] = useState('0')
  const [saving, setSaving] = useState(false)
  const isJewellery = Boolean(settings?.features.metalRates)
  const pricingModel = settings?.defaults.pricingModel ?? 'standard'

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      const minStockMilli = minStock === '0' ? 0 : quantityToMilli(minStock)
      await window.api.invoke('items:save', {
        name: name.trim(),
        ...(sku.trim() ? { sku: sku.trim() } : {}),
        ...(hsn.trim() ? { hsn: hsn.trim() } : {}),
        baseUnit: unit,
        trackingMode,
        pricingModel,
        salePricePaise: pricingModel === 'weight_based' ? 0 : rupeesToPaise(salePrice),
        purchasePricePaise: rupeesToPaise(purchasePrice),
        ...(mrp ? { mrpPaise: rupeesToPaise(mrp) } : {}),
        taxRateBp,
        minStockMilli,
        ...(isJewellery
          ? {
              jewellery: {
                metal,
                grossWeightMg: gramsToMilligrams(grossWeight),
                netWeightMg: gramsToMilligrams(netWeight),
                purity: purity.trim(),
                ...(huid.trim() ? { huid: huid.trim() } : {}),
                makingType,
                makingValue: jewelleryMakingValue(makingValue, makingType),
                wastageBp: percentageToBasisPoints(wastagePercent, 'Wastage'),
                stoneChargesPaise: rupeesToPaise(stoneCharges)
              }
            }
          : {})
      })
      await onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save item')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Add an item"
      description="Set the catalog details, prices and tax rate."
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={(event) => void submit(event)}>
        <label className="field">
          <span>Item name</span>
          <input
            autoFocus
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Premium rice 5 kg"
            required
            value={name}
          />
        </label>
        <div className="field-grid">
          <label className="field">
            <span>SKU</span>
            <input onChange={(event) => setSku(event.target.value)} value={sku} />
          </label>
          <label className="field">
            <span>HSN code</span>
            <input maxLength={12} onChange={(event) => setHsn(event.target.value)} value={hsn} />
          </label>
        </div>
        <div className="field-grid">
          <label className="field">
            <span>Base unit</span>
            <input
              list="base-units"
              onChange={(event) => setUnit(event.target.value)}
              required
              value={unit}
            />
            <datalist id="base-units">
              {(settings?.defaults.units ?? ['pcs', 'g', 'kg', 'box']).map((entry) => (
                <option key={entry} value={entry} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Tracking</span>
            <select
              onChange={(event) => setTrackingMode(event.target.value as TrackingMode)}
              value={trackingMode}
            >
              <option value="none">No tracking</option>
              <option value="batch">Batch / expiry</option>
              <option value="serial">Serial / tag</option>
              <option value="weight">Weight</option>
            </select>
          </label>
        </div>
        {isJewellery && (
          <section className="jewellery-item-fields">
            <h3>Jewellery details</h3>
            <div className="field-grid">
              <label className="field">
                <span>Metal</span>
                <select
                  value={metal}
                  onChange={(event) => setMetal(event.target.value as JewelleryDetails['metal'])}
                >
                  <option value="gold">Gold</option>
                  <option value="silver">Silver</option>
                </select>
              </label>
              <label className="field">
                <span>Purity</span>
                <input
                  list="jewellery-purities"
                  maxLength={20}
                  onChange={(event) => setPurity(event.target.value)}
                  required
                  value={purity}
                />
                <datalist id="jewellery-purities">
                  {['24K', '22K', '20K', '18K', '14K', '999', '995', '916', '750', '585'].map(
                    (entry) => (
                      <option key={entry} value={entry} />
                    )
                  )}
                </datalist>
              </label>
              <label className="field">
                <span>Gross weight (g)</span>
                <input
                  min="0.001"
                  step="0.001"
                  onChange={(event) => setGrossWeight(event.target.value)}
                  required
                  type="number"
                  value={grossWeight}
                />
              </label>
              <label className="field">
                <span>Net metal weight (g)</span>
                <input
                  min="0.001"
                  step="0.001"
                  onChange={(event) => setNetWeight(event.target.value)}
                  required
                  type="number"
                  value={netWeight}
                />
              </label>
              <label className="field">
                <span>Hallmark / HUID</span>
                <input
                  maxLength={40}
                  onChange={(event) => setHuid(event.target.value)}
                  value={huid}
                />
              </label>
            </div>
            <div className="field-grid">
              <label className="field">
                <span>Making charge type</span>
                <select
                  value={makingType}
                  onChange={(event) =>
                    setMakingType(event.target.value as JewelleryDetails['makingType'])
                  }
                >
                  <option value="per_gram">Per gram (₹/g)</option>
                  <option value="percent">Percentage of metal value</option>
                  <option value="fixed">Fixed per piece (₹)</option>
                </select>
              </label>
              <label className="field">
                <span>{makingType === 'percent' ? 'Making charge (%)' : 'Making charge (₹)'}</span>
                <input
                  min="0"
                  step={makingType === 'percent' ? '0.01' : '0.01'}
                  onChange={(event) => setMakingValue(event.target.value)}
                  required
                  type="number"
                  value={makingValue}
                />
              </label>
              <label className="field">
                <span>Wastage (%)</span>
                <input
                  min="0"
                  max="100"
                  step="0.01"
                  onChange={(event) => setWastagePercent(event.target.value)}
                  type="number"
                  value={wastagePercent}
                />
              </label>
              <label className="field">
                <span>Stone charges per piece (₹)</span>
                <input
                  min="0"
                  step="0.01"
                  onChange={(event) => setStoneCharges(event.target.value)}
                  type="number"
                  value={stoneCharges}
                />
              </label>
            </div>
            <p className="muted">
              Sale value is calculated from this item’s net weight and the selected daily metal
              rate.
            </p>
          </section>
        )}
        <div className={`field-grid ${isJewellery ? '' : 'three-fields'}`}>
          {!isJewellery && (
            <label className="field">
              <span>Sale price (₹)</span>
              <input
                min="0"
                onChange={(event) => setSalePrice(event.target.value)}
                required
                step="0.01"
                type="number"
                value={salePrice}
              />
            </label>
          )}
          <label className="field">
            <span>{isJewellery ? 'Purchase cost per piece (₹)' : 'Purchase (₹)'}</span>
            <input
              min="0"
              onChange={(event) => setPurchasePrice(event.target.value)}
              required
              step="0.01"
              type="number"
              value={purchasePrice}
            />
          </label>
          <label className="field">
            <span>MRP (₹)</span>
            <input
              min="0"
              onChange={(event) => setMrp(event.target.value)}
              step="0.01"
              type="number"
              value={mrp}
            />
          </label>
        </div>
        <div className="field-grid">
          <label className="field">
            <span>GST rate</span>
            <select
              onChange={(event) => setTaxRateBp(Number(event.target.value))}
              value={taxRateBp}
            >
              <option value={0}>0%</option>
              <option value={500}>5%</option>
              <option value={1200}>12%</option>
              <option value={1800}>18%</option>
              <option value={2800}>28%</option>
            </select>
          </label>
          <label className="field">
            <span>Minimum stock</span>
            <input
              min="0"
              onChange={(event) => setMinStock(event.target.value)}
              step="0.001"
              type="number"
              value={minStock}
            />
          </label>
        </div>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose} type="button">
            Cancel
          </button>
          <button className="primary-button" disabled={saving} type="submit">
            {saving ? 'Saving...' : 'Save item'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function PartyForm({
  onClose,
  onSaved,
  setError
}: {
  onClose: () => void
  onSaved: () => Promise<void>
  setError: (message: string) => void
}): React.JSX.Element {
  const [kind, setKind] = useState<Party['kind']>('customer')
  const [name, setName] = useState('')
  const [gstin, setGstin] = useState('')
  const [stateCode, setStateCode] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [openingBalance, setOpeningBalance] = useState('0')
  const [saving, setSaving] = useState(false)
  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await window.api.invoke('parties:save', {
        kind,
        name: name.trim(),
        ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}),
        ...(stateCode ? { stateCode } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(address.trim() ? { address: address.trim() } : {}),
        openingBalancePaise: signedRupeesToPaise(openingBalance)
      })
      await onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save party')
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal title="Add a party" description="Add a customer, supplier or both." onClose={onClose}>
      <form className="modal-form" onSubmit={(event) => void submit(event)}>
        <label className="field">
          <span>Party name</span>
          <input
            autoFocus
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
        <div className="field-grid">
          <label className="field">
            <span>Type</span>
            <select onChange={(event) => setKind(event.target.value as Party['kind'])} value={kind}>
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
              <option value="both">Both</option>
            </select>
          </label>
          <label className="field">
            <span>
              GSTIN <small>Optional</small>
            </span>
            <input
              maxLength={15}
              onChange={(event) => {
                const value = event.target.value.toUpperCase()
                setGstin(value)
                if (value.length >= 2) setStateCode(value.slice(0, 2))
              }}
              value={gstin}
            />
          </label>
        </div>
        <div className="field-grid">
          <label className="field">
            <span>State code</span>
            <input
              maxLength={2}
              onChange={(event) => setStateCode(event.target.value.replace(/\D/g, ''))}
              value={stateCode}
            />
          </label>
          <label className="field">
            <span>Phone</span>
            <input
              maxLength={30}
              onChange={(event) => setPhone(event.target.value)}
              value={phone}
            />
          </label>
        </div>
        <label className="field">
          <span>Address</span>
          <textarea
            maxLength={500}
            onChange={(event) => setAddress(event.target.value)}
            rows={2}
            value={address}
          />
        </label>
        <label className="field">
          <span>Opening balance (₹)</span>
          <input
            onChange={(event) => setOpeningBalance(event.target.value)}
            step="0.01"
            type="number"
            value={openingBalance}
          />
        </label>
        <div className="modal-actions">
          <button className="secondary-button" onClick={onClose} type="button">
            Cancel
          </button>
          <button className="primary-button" disabled={saving} type="submit">
            {saving ? 'Saving...' : 'Save party'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default App
