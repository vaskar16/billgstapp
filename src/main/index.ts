import { app, shell, BrowserWindow, dialog, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import { z } from 'zod'
import icon from '../../resources/icon.png?asset'
import {
  createDocument,
  updateDocument,
  getDocumentForEdit,
  getDocumentEditHistory,
  createStockAdjustment,
  listStockAdjustments,
  listStockAdjustmentLots,
  createCustomOrder,
  cancelCustomOrder,
  fulfillCustomOrder,
  createRepair,
  updateRepair,
  collectRepairPayment,
  createExpense,
  createOperationsPayment,
  createReturn,
  closeDatabase,
  authenticateUser,
  backupDatabase,
  createOwnerAccount,
  createUserAccount,
  getUserAccountCount,
  listUserAccounts,
  regenerateRecoveryCode,
  recoverUserAccount,
  resetUserPassword,
  restoreDatabase,
  updateUserAccount,
  getAppState,
  getReports,
  getOperationsData,
  getJewelleryData,
  getPartyStatement,
  initializeDatabase,
  listDocuments,
  listItems,
  listParties,
  saveItem,
  saveMetalRate,
  listMetalRates,
  saveParty,
  setupBusiness
} from './db'
import {
  exportExpenseVoucherPdf,
  exportGstExcel,
  exportGstJson,
  exportInvoicePdf,
  exportPaymentVoucherPdf,
  exportStockExcel,
  exportStockPdf,
  exportRepairSlipPdf
} from './exports'

declare const __KASHBAKSH_GITHUB_REPOSITORY__: string

const stateCodeSchema = z.string().regex(/^(0[1-9]|[1-2][0-9]|3[0-8]|97)$/)
const moneySchema = z.number().int().safe().nonnegative()
const quantitySchema = z.number().int().safe().positive().max(1_000_000_000)
const gstinSchema = z
  .string()
  .regex(/^(0[1-9]|[1-2][0-9]|3[0-8]|97)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
const itemSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(200),
    sku: z.string().trim().max(80).optional(),
    barcode: z.string().trim().max(100).optional(),
    hsn: z.string().trim().max(12).optional(),
    baseUnit: z.string().trim().min(1).max(20),
    trackingMode: z.enum(['none', 'batch', 'serial', 'weight']),
    pricingModel: z.enum(['standard', 'weight_based']),
    salePricePaise: moneySchema,
    purchasePricePaise: moneySchema,
    mrpPaise: moneySchema.optional(),
    taxRateBp: z.number().int().safe().min(0).max(10000),
    minStockMilli: z.number().int().safe().nonnegative(),
    jewellery: z
      .object({
        metal: z.enum(['gold', 'silver']),
        grossWeightMg: quantitySchema,
        netWeightMg: quantitySchema,
        purity: z.string().trim().min(1).max(20),
        huid: z.string().trim().max(40).optional(),
        makingType: z.enum(['per_gram', 'percent', 'fixed']),
        makingValue: moneySchema,
        wastageBp: z.number().int().safe().min(0).max(10000),
        stoneChargesPaise: moneySchema
      })
      .strict()
      .optional()
  })
  .strict()
  .superRefine((item, context) => {
    if (item.pricingModel === 'weight_based' && !item.jewellery) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Jewellery details are required for weight-based pricing',
        path: ['jewellery']
      })
    }
    if (item.jewellery && item.jewellery.netWeightMg > item.jewellery.grossWeightMg) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Net weight cannot exceed gross weight',
        path: ['jewellery', 'netWeightMg']
      })
    }
    if (item.jewellery?.makingType === 'percent' && item.jewellery.makingValue > 10000) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Percentage making charge cannot exceed 100%',
        path: ['jewellery', 'makingValue']
      })
    }
  })
const recoveryRefreshSchema = z.object({ password: z.string().min(1).max(128) }).strict()
const partySchema = z
  .object({
    id: z.string().uuid().optional(),
    kind: z.enum(['customer', 'supplier', 'both']),
    name: z.string().trim().min(1).max(200),
    gstin: gstinSchema.optional(),
    stateCode: stateCodeSchema.optional(),
    phone: z.string().trim().max(30).optional(),
    address: z.string().trim().max(500).optional(),
    openingBalancePaise: z.number().int().safe()
  })
  .strict()
const businessSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    gstin: gstinSchema.optional(),
    stateCode: stateCodeSchema,
    profileKey: z.enum(['fmcg', 'medical', 'jeweller']),
    isComposition: z.boolean()
  })
  .strict()
  .refine((value) => !value.gstin || value.gstin.startsWith(value.stateCode), {
    message: 'Business state code must match the GSTIN',
    path: ['stateCode']
  })
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  })
const oldGoldExchangeSchema = z
  .object({
    metal: z.enum(['gold', 'silver']),
    grossWeightMg: quantitySchema,
    netWeightMg: quantitySchema,
    purity: z.string().trim().min(1).max(20),
    huid: z.string().trim().max(40).optional(),
    deductionPaise: moneySchema
  })
  .strict()
  .refine((value) => value.netWeightMg <= value.grossWeightMg, {
    message: 'Net weight cannot exceed gross weight',
    path: ['netWeightMg']
  })
const documentSchema = z
  .object({
    type: z.enum(['sale', 'purchase']),
    partyId: z.string().uuid().optional(),
    date: dateSchema,
    lines: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            qtyMilli: quantitySchema,
            ratePaise: moneySchema,
            discountBp: z.number().int().safe().min(0).max(10000),
            freeQtyMilli: z.number().int().safe().nonnegative().max(1_000_000_000),
            lotNo: z.string().trim().max(100).optional(),
            expiryDate: dateSchema.optional()
          })
          .strict()
      )
      .min(1)
      .max(250),
    paymentPaise: moneySchema,
    paymentMode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque']),
    oldGoldExchange: oldGoldExchangeSchema.optional(),
    customOrderId: z.string().uuid().optional(),
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
const documentEditSchema = z
  .object({
    id: z.string().uuid(),
    expectedVersion: z.number().int().safe().positive(),
    date: dateSchema,
    partyId: z.string().uuid().nullable(),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            qtyMilli: quantitySchema,
            ratePaise: moneySchema,
            discountBp: z.number().int().safe().min(0).max(10000),
            freeQtyMilli: z.number().int().safe().nonnegative().max(1_000_000_000),
            lotNo: z.string().trim().max(100).optional(),
            expiryDate: dateSchema.optional()
          })
          .strict()
      )
      .min(1)
      .max(100),
    notes: z.string().trim().max(1000).optional(),
    reason: z.string().trim().min(1).max(1000)
  })
  .strict()
const stockAdjustmentSchema = z
  .object({
    itemId: z.string().uuid(),
    date: dateSchema,
    direction: z.enum(['increase', 'decrease']),
    quantityMilli: quantitySchema,
    lotId: z.string().uuid().optional(),
    lotNo: z.string().trim().max(100).optional(),
    expiryDate: dateSchema.optional(),
    reason: z.string().trim().min(1).max(1000)
  })
  .strict()
const createAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9._-]+$/),
    password: z.string().min(10).max(128)
  })
  .strict()
const loginSchema = z
  .object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(128) })
  .strict()
const recoverySchema = z
  .object({
    username: z.string().trim().min(1).max(100),
    recoveryCode: z.string().trim().min(1).max(64),
    newPassword: z.string().min(10).max(128)
  })
  .strict()
const userSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9._-]+$/),
    role: z.enum(['owner', 'manager', 'staff']),
    password: z.string().min(10).max(128)
  })
  .strict()
const updateUserSchema = z
  .object({
    id: z.string().min(1).max(64),
    role: z.enum(['owner', 'manager', 'staff']),
    isActive: z.boolean()
  })
  .strict()
const resetPasswordSchema = z
  .object({ id: z.string().min(1).max(64), password: z.string().min(10).max(128) })
  .strict()
const documentIdSchema = z.string().uuid()
const metalRateSchema = z
  .object({
    date: dateSchema,
    metal: z.enum(['gold', 'silver']),
    purity: z.string().trim().min(1).max(20),
    ratePerGPaise: moneySchema.positive()
  })
  .strict()
const expenseSchema = z
  .object({
    date: dateSchema,
    category: z.string().trim().min(1).max(100),
    amountPaise: moneySchema.positive(),
    mode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque']),
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
const operationsPaymentSchema = z
  .object({
    direction: z.enum(['receipt', 'payment']),
    partyId: z.string().uuid(),
    documentId: z.string().uuid().optional(),
    date: dateSchema,
    amountPaise: moneySchema.positive(),
    mode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque']),
    reference: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
const returnSchema = z
  .object({
    sourceDocumentId: z.string().uuid(),
    date: dateSchema,
    lines: z
      .array(
        z
          .object({
            sourceLineId: z.string().uuid(),
            qtyMilli: quantitySchema
          })
          .strict()
      )
      .min(1)
      .max(100),
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
const paymentModeSchema = z.enum(['cash', 'upi', 'card', 'bank', 'cheque'])
const customOrderSchema = z
  .object({
    partyId: z.string().uuid(),
    date: dateSchema,
    promisedDate: dateSchema,
    itemId: z.string().uuid(),
    description: z.string().trim().min(1).max(500),
    qtyMilli: quantitySchema,
    ratePaise: moneySchema,
    estimatedTotalPaise: moneySchema.positive(),
    advancePaise: moneySchema,
    paymentMode: paymentModeSchema,
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
  .refine((value) => value.promisedDate >= value.date, {
    message: 'Promised date cannot be before the order date',
    path: ['promisedDate']
  })
const fulfillOrderSchema = z.object({ id: z.string().uuid(), date: dateSchema }).strict()
const repairSchema = z
  .object({
    partyId: z.string().uuid(),
    receivedDate: dateSchema,
    promisedDate: dateSchema,
    description: z.string().trim().min(1).max(500),
    metal: z.enum(['gold', 'silver']),
    weightInMg: quantitySchema,
    purity: z.string().trim().min(1).max(20),
    chargePaise: moneySchema,
    advancePaise: moneySchema,
    paymentMode: paymentModeSchema,
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
  .refine((value) => value.promisedDate >= value.receivedDate, {
    message: 'Promised date cannot be before repair receipt',
    path: ['promisedDate']
  })
  .refine((value) => value.advancePaise <= value.chargePaise, {
    message: 'Advance cannot exceed the estimated repair charge',
    path: ['advancePaise']
  })
const repairUpdateSchema = z
  .object({
    id: z.string().uuid(),
    status: z.enum(['received', 'with_karigar', 'ready', 'delivered']),
    karigar: z.string().trim().max(100).optional(),
    weightOutMg: quantitySchema.optional(),
    chargePaise: moneySchema,
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
const repairPaymentSchema = z
  .object({
    repairId: z.string().uuid(),
    date: dateSchema,
    amountPaise: moneySchema.positive(),
    mode: paymentModeSchema,
    notes: z.string().trim().max(1000).optional()
  })
  .strict()
type Access = 'authenticated' | 'manager' | 'owner'
type SessionUser = Awaited<ReturnType<typeof authenticateUser>>
const managerRoles: SessionUser['role'][] = ['owner', 'manager']
let authenticatedUser: SessionUser | null = null
let mainWindow: BrowserWindow | undefined

async function checkForUpdates(): Promise<{
  status: 'development' | 'not-configured' | 'current' | 'downloaded'
  version?: string
}> {
  if (!app.isPackaged) return { status: 'development' }
  const repository = __KASHBAKSH_GITHUB_REPOSITORY__.trim()
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/.exec(repository)
  if (!match) return { status: 'not-configured' }

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.setFeedURL({ provider: 'github', owner: match[1], repo: match[2] })
  const result = await autoUpdater.checkForUpdates()
  if (!result?.isUpdateAvailable) return { status: 'current' }
  await autoUpdater.downloadUpdate()
  return { status: 'downloaded', version: result.updateInfo.version }
}

function registerHandler<T>(
  channel: string,
  schema: z.ZodType<T>,
  handler: (payload: T) => unknown,
  access?: Access
): void {
  ipcMain.handle(channel, (_event, payload: unknown) => {
    if (access === 'authenticated' && !authenticatedUser) throw new Error('Sign in to continue')
    if (
      access === 'manager' &&
      (!authenticatedUser || !managerRoles.includes(authenticatedUser.role))
    ) {
      throw new Error('Manager or owner access is required')
    }
    if (access === 'owner' && authenticatedUser?.role !== 'owner') {
      throw new Error('Owner access is required')
    }
    return handler(schema.parse(payload))
  })
}

function registerIpcHandlers(): void {
  registerHandler('auth:status', z.undefined(), () => ({
    accountExists: getUserAccountCount() > 0,
    authenticated: authenticatedUser !== null,
    currentUser: authenticatedUser
  }))
  registerHandler('auth:create', createAccountSchema, async ({ name, username, password }) => {
    if (getUserAccountCount() > 0) throw new Error('An owner account has already been created')
    const result = await createOwnerAccount(name, username, password)
    authenticatedUser = result.user
    return result
  })
  registerHandler('auth:login', loginSchema, async ({ username, password }) => {
    authenticatedUser = await authenticateUser(username, password)
    return authenticatedUser
  })
  registerHandler(
    'auth:recover',
    recoverySchema,
    async ({ username, recoveryCode, newPassword }) => {
      const result = await recoverUserAccount(username, recoveryCode, newPassword)
      authenticatedUser = result.user
      return result
    }
  )
  registerHandler(
    'auth:recovery-code',
    recoveryRefreshSchema,
    ({ password }) =>
      regenerateRecoveryCode(authenticatedUser!.id, password).then((recoveryCode) => ({
        recoveryCode
      })),
    'authenticated'
  )
  registerHandler('auth:logout', z.undefined(), () => {
    authenticatedUser = null
  })
  registerHandler('users:list', z.undefined(), () => listUserAccounts(), 'owner')
  registerHandler('users:create', userSchema, (payload) => createUserAccount(payload), 'owner')
  registerHandler(
    'users:update',
    updateUserSchema,
    ({ id, role, isActive }) => updateUserAccount(id, role, isActive, authenticatedUser?.id ?? ''),
    'owner'
  )
  registerHandler(
    'users:reset-password',
    resetPasswordSchema,
    (payload) =>
      resetUserPassword(payload.id, payload.password).then((recoveryCode) => ({ recoveryCode })),
    'owner'
  )
  registerHandler('app:get', z.undefined(), () => getAppState(), 'authenticated')
  registerHandler('app:setup', businessSchema, (payload) => setupBusiness(payload), 'owner')
  registerHandler('items:list', z.undefined(), () => listItems(), 'authenticated')
  registerHandler('items:save', itemSchema, (payload) => saveItem(payload), 'authenticated')
  registerHandler('metal-rates:list', dateSchema, (date) => listMetalRates(date), 'authenticated')
  registerHandler(
    'metal-rates:save',
    metalRateSchema,
    (payload) => saveMetalRate(payload),
    'authenticated'
  )
  registerHandler('parties:list', z.undefined(), () => listParties(), 'authenticated')
  registerHandler('parties:save', partySchema, (payload) => saveParty(payload), 'authenticated')
  registerHandler('documents:list', z.undefined(), () => listDocuments(), 'authenticated')
  registerHandler(
    'documents:get-editable',
    documentIdSchema,
    (id) => getDocumentForEdit(id),
    'manager'
  )
  registerHandler(
    'documents:edit-history',
    documentIdSchema,
    (id) => getDocumentEditHistory(id),
    'manager'
  )
  registerHandler(
    'documents:update',
    documentEditSchema,
    (payload) => {
      const user = authenticatedUser
      if (!user) throw new Error('Sign in to continue')
      return updateDocument(payload, { userId: user.id, name: user.displayName })
    },
    'manager'
  )
  registerHandler(
    'documents:create',
    documentSchema,
    (payload) => createDocument(payload),
    'authenticated'
  )
  registerHandler('stock-adjustments:list', z.undefined(), () => listStockAdjustments(), 'manager')
  registerHandler(
    'stock-adjustments:lots',
    documentIdSchema,
    (itemId) => listStockAdjustmentLots(itemId),
    'manager'
  )
  registerHandler(
    'stock-adjustments:create',
    stockAdjustmentSchema,
    (payload) => {
      const user = authenticatedUser
      if (!user) throw new Error('Sign in to continue')
      return createStockAdjustment(payload, { userId: user.id, name: user.displayName })
    },
    'manager'
  )
  registerHandler('jewellery:get', z.undefined(), () => getJewelleryData(), 'authenticated')
  registerHandler(
    'jewellery:orders:create',
    customOrderSchema,
    (payload) => createCustomOrder(payload),
    'authenticated'
  )
  registerHandler(
    'jewellery:orders:cancel',
    documentIdSchema,
    (id) => cancelCustomOrder(id),
    'authenticated'
  )
  registerHandler(
    'jewellery:orders:fulfill',
    fulfillOrderSchema,
    ({ id, date }) => fulfillCustomOrder(id, date),
    'authenticated'
  )
  registerHandler(
    'jewellery:repairs:create',
    repairSchema,
    (payload) => createRepair(payload),
    'authenticated'
  )
  registerHandler(
    'jewellery:repairs:update',
    repairUpdateSchema,
    (payload) => updateRepair(payload),
    'authenticated'
  )
  registerHandler(
    'jewellery:repairs:collect',
    repairPaymentSchema,
    (payload) => collectRepairPayment(payload),
    'authenticated'
  )
  registerHandler(
    'jewellery:repairs:export-slip',
    documentIdSchema,
    (id) => exportRepairSlipPdf(id, mainWindow),
    'authenticated'
  )
  registerHandler(
    'documents:export-pdf',
    documentIdSchema,
    (id) => exportInvoicePdf(id, mainWindow),
    'authenticated'
  )
  registerHandler(
    'operations:export-payment-pdf',
    documentIdSchema,
    (id) => exportPaymentVoucherPdf(id, mainWindow),
    'authenticated'
  )
  registerHandler(
    'operations:export-expense-pdf',
    documentIdSchema,
    (id) => exportExpenseVoucherPdf(id, mainWindow),
    'authenticated'
  )
  registerHandler('reports:get', z.undefined(), () => getReports(), 'authenticated')
  registerHandler('operations:get', z.undefined(), () => getOperationsData(), 'authenticated')
  registerHandler(
    'operations:party-statement',
    documentIdSchema,
    (partyId) => getPartyStatement(partyId),
    'authenticated'
  )
  registerHandler(
    'operations:create-expense',
    expenseSchema,
    (payload) => createExpense(payload),
    'authenticated'
  )
  registerHandler(
    'operations:create-payment',
    operationsPaymentSchema,
    (payload) => createOperationsPayment(payload),
    'authenticated'
  )
  registerHandler(
    'operations:create-return',
    returnSchema,
    (payload) => createReturn(payload),
    'authenticated'
  )
  const gstReportPeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  registerHandler(
    'reports:export-gst',
    gstReportPeriodSchema,
    (period) => exportGstExcel(mainWindow, period),
    'manager'
  )
  registerHandler(
    'reports:export-gst-json',
    gstReportPeriodSchema,
    (period) => exportGstJson(mainWindow, period),
    'manager'
  )
  registerHandler(
    'reports:export-stock-xlsx',
    z.undefined(),
    () => exportStockExcel(mainWindow),
    'manager'
  )
  registerHandler(
    'reports:export-stock-pdf',
    z.undefined(),
    () => exportStockPdf(mainWindow),
    'manager'
  )
  registerHandler(
    'backup:create',
    z.undefined(),
    async () => {
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, {
            title: 'Save database backup',
            defaultPath: `cashbox-backup-${new Date().toISOString().slice(0, 10)}.db`,
            filters: [{ name: 'SQLite backup', extensions: ['db'] }]
          })
        : await dialog.showSaveDialog({
            title: 'Save database backup',
            filters: [{ name: 'SQLite backup', extensions: ['db'] }]
          })
      if (result.canceled || !result.filePath) return { cancelled: true }
      await backupDatabase(result.filePath)
      return { cancelled: false, filePath: result.filePath }
    },
    'owner'
  )
  registerHandler(
    'backup:restore',
    z.undefined(),
    async () => {
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, {
            title: 'Choose a database backup',
            properties: ['openFile'],
            filters: [{ name: 'SQLite backup', extensions: ['db'] }]
          })
        : await dialog.showOpenDialog({
            title: 'Choose a database backup',
            properties: ['openFile'],
            filters: [{ name: 'SQLite backup', extensions: ['db'] }]
          })
      if (result.canceled || !result.filePaths[0]) return { cancelled: true }
      await restoreDatabase(result.filePaths[0])
      return { cancelled: false }
    },
    'owner'
  )
  registerHandler('updates:check', z.undefined(), async () => checkForUpdates(), 'manager')
  registerHandler(
    'updates:install',
    z.undefined(),
    () => {
      autoUpdater.quitAndInstall()
    },
    'manager'
  )
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 650,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })
  mainWindow.on('closed', () => {
    mainWindow = undefined
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app
  .whenReady()
  .then(() => {
    app.setPath('userData', join(app.getPath('appData'), 'billing-app'))
    app.setName('ক্যাশবাক্স')
    initializeDatabase(app.getPath('userData'))

    // Set app user model id for windows
    electronApp.setAppUserModelId('com.cashbox.billing')

    // Default open or close DevTools by F12 in development
    // and ignore CommandOrControl + R in production.
    // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    registerIpcHandlers()

    createWindow()

    app.on('activate', function () {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  .catch((error: unknown) => {
    console.error('Failed to initialize the GST billing application', error)
    app.quit()
  })

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  closeDatabase()
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
