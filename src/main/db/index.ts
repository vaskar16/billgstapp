import { copyFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'fs'
import { randomBytes, scrypt, timingSafeEqual } from 'crypto'
import { join } from 'path'
import Database from 'better-sqlite3'
import { v7 as uuidv7 } from 'uuid'
import { z } from 'zod'
import fmcgProfile from '../profiles/fmcg.json'
import medicalProfile from '../profiles/medical.json'
import jewellerProfile from '../profiles/jeweller.json'
import { computeTax } from '../pricing/tax'
import { calculatePrice } from '../pricing/strategies'

const migrationFiles = import.meta.glob<string>('./migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default'
})
const profileSchema = z.object({
  key: z.enum(['fmcg', 'medical', 'jeweller']),
  labels: z.record(z.string(), z.string()),
  features: z.record(z.string(), z.boolean()),
  defaults: z.object({
    trackingMode: z.enum(['none', 'batch', 'serial', 'weight']),
    pricingModel: z.enum(['standard', 'weight_based']),
    units: z.array(z.string())
  }),
  billingGrid: z.array(z.string()),
  invoiceTemplate: z.string(),
  customFields: z.array(
    z.object({
      entity: z.string(),
      key: z.string(),
      label: z.string(),
      type: z.string(),
      options: z.array(z.string()).optional(),
      showInPrint: z.boolean().optional()
    })
  )
})

const profiles = [fmcgProfile, medicalProfile, jewellerProfile].map((profile) =>
  profileSchema.parse(profile)
)
const deviceId = uuidv7()
let database: Database.Database | undefined
let databaseDirectory = ''

function now(): string {
  return new Date().toISOString()
}

function sumSafePaise(values: number[]): number {
  const total = values.reduce((sum, value) => sum + BigInt(value), 0n)
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Document total exceeds the safe integer range')
  }
  return Number(total)
}

function backupBeforeMigration(dbPath: string): void {
  if (!existsSync(dbPath) || statSync(dbPath).size === 0) return

  const backupDirectory = join(dbPath, '..', 'backups')
  mkdirSync(backupDirectory, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  copyFileSync(dbPath, join(backupDirectory, `billing-before-migration-${timestamp}.db`))
}

function migrate(db: Database.Database, dbPath: string): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
  )

  const migrations = Object.entries(migrationFiles)
    .map(([path, sql]) => ({ name: path.split('/').pop() ?? path, sql }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const applied = new Set(
    (db.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map(
      (migration) => migration.name
    )
  )

  for (const migration of migrations) {
    if (applied.has(migration.name)) continue
    db.pragma('wal_checkpoint(TRUNCATE)')
    backupBeforeMigration(dbPath)
    db.transaction(() => {
      db.exec(migration.sql)
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        migration.name,
        now()
      )
    })()
  }
}

function derivePasswordHash(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export interface AuthenticatedUser {
  id: string
  username: string
  displayName: string
  role: 'owner' | 'manager' | 'staff'
}

export interface UserAccount extends AuthenticatedUser {
  isActive: boolean
}

function createRecoveryCode(): string {
  return randomBytes(16).toString('hex').toUpperCase()
}

export async function createOwnerAccount(
  name: string,
  username: string,
  password: string
): Promise<{ user: AuthenticatedUser; recoveryCode: string }> {
  const db = getDatabase()
  const salt = randomBytes(16)
  const passwordHash = await derivePasswordHash(password, salt)
  const recoveryCode = createRecoveryCode()
  const recoverySalt = randomBytes(16)
  const recoveryHash = await derivePasswordHash(recoveryCode, recoverySalt)
  const user = {
    id: uuidv7(),
    username: username.trim(),
    displayName: name.trim(),
    role: 'owner' as const
  }

  db.transaction(() => {
    const existing = db.prepare('SELECT id FROM user_account LIMIT 1').get()
    if (existing) throw new Error('An owner account has already been created')
    db.prepare(
      `INSERT INTO user_account
       (id, username, display_name, role, password_salt, password_hash,
        recovery_salt, recovery_hash, created_at)
       VALUES (?, ?, ?, 'owner', ?, ?, ?, ?, ?)`
    ).run(
      user.id,
      user.username,
      user.displayName,
      salt.toString('hex'),
      passwordHash.toString('hex'),
      recoverySalt.toString('hex'),
      recoveryHash.toString('hex'),
      now()
    )
  })()

  return { user, recoveryCode }
}

export async function authenticateUser(
  username: string,
  password: string
): Promise<AuthenticatedUser> {
  const account = getDatabase()
    .prepare(
      `SELECT id, username, display_name AS displayName, role,
              password_salt AS passwordSalt, password_hash AS passwordHash
       FROM user_account WHERE username = ? COLLATE NOCASE AND is_active = 1`
    )
    .get(username.trim()) as
    (AuthenticatedUser & { passwordSalt: string; passwordHash: string }) | undefined
  if (!account) throw new Error('Account not found or inactive')

  const actualHash = await derivePasswordHash(password, Buffer.from(account.passwordSalt, 'hex'))
  const expectedHash = Buffer.from(account.passwordHash, 'hex')
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new Error('Incorrect password')
  }
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role
  }
}

export async function recoverUserAccount(
  username: string,
  recoveryCode: string,
  newPassword: string
): Promise<{ user: AuthenticatedUser; recoveryCode: string }> {
  const db = getDatabase()
  const account = db
    .prepare(
      `SELECT id, username, display_name AS displayName, role,
              recovery_salt AS recoverySalt, recovery_hash AS recoveryHash
       FROM user_account WHERE username = ? COLLATE NOCASE AND is_active = 1`
    )
    .get(username.trim()) as
    (AuthenticatedUser & { recoverySalt: string | null; recoveryHash: string | null }) | undefined
  if (!account || !account.recoverySalt || !account.recoveryHash) {
    throw new Error('This account has no recovery code. Ask an owner to reset its password.')
  }

  const actualHash = await derivePasswordHash(
    recoveryCode.trim().replace(/\s/g, '').toUpperCase(),
    Buffer.from(account.recoverySalt, 'hex')
  )
  const expectedHash = Buffer.from(account.recoveryHash, 'hex')
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new Error('Incorrect recovery code')
  }

  const passwordSalt = randomBytes(16)
  const passwordHash = await derivePasswordHash(newPassword, passwordSalt)
  const nextRecoveryCode = createRecoveryCode()
  const recoverySalt = randomBytes(16)
  const recoveryHash = await derivePasswordHash(nextRecoveryCode, recoverySalt)
  db.prepare(
    `UPDATE user_account
     SET password_salt = ?, password_hash = ?, recovery_salt = ?, recovery_hash = ?
     WHERE id = ?`
  ).run(
    passwordSalt.toString('hex'),
    passwordHash.toString('hex'),
    recoverySalt.toString('hex'),
    recoveryHash.toString('hex'),
    account.id
  )
  return {
    user: {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role
    },
    recoveryCode: nextRecoveryCode
  }
}

export function listUserAccounts(): UserAccount[] {
  return getDatabase()
    .prepare(
      `SELECT id, username, display_name AS displayName, role, is_active AS isActive
       FROM user_account ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END,
         username COLLATE NOCASE`
    )
    .all()
    .map((row) => {
      const user = row as Omit<UserAccount, 'isActive'> & { isActive: number }
      return { ...user, isActive: Boolean(user.isActive) }
    })
}

export async function createUserAccount(input: {
  name: string
  username: string
  role: AuthenticatedUser['role']
  password: string
}): Promise<{ account: UserAccount; recoveryCode: string }> {
  const id = uuidv7()
  const salt = randomBytes(16)
  const passwordHash = await derivePasswordHash(input.password, salt)
  const recoveryCode = createRecoveryCode()
  const recoverySalt = randomBytes(16)
  const recoveryHash = await derivePasswordHash(recoveryCode, recoverySalt)
  getDatabase()
    .prepare(
      `INSERT INTO user_account
       (id, username, display_name, role, password_salt, password_hash,
        recovery_salt, recovery_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.username.trim(),
      input.name.trim(),
      input.role,
      salt.toString('hex'),
      passwordHash.toString('hex'),
      recoverySalt.toString('hex'),
      recoveryHash.toString('hex'),
      now()
    )
  return {
    account: {
      id,
      username: input.username.trim(),
      displayName: input.name.trim(),
      role: input.role,
      isActive: true
    },
    recoveryCode
  }
}

export function updateUserAccount(
  id: string,
  role: AuthenticatedUser['role'],
  isActive: boolean,
  currentUserId: string
): void {
  if (id === currentUserId && !isActive) throw new Error('You cannot deactivate your own account')
  const db = getDatabase()
  const existing = db
    .prepare('SELECT role, is_active AS isActive FROM user_account WHERE id = ?')
    .get(id) as { role: string; isActive: number } | undefined
  if (!existing) throw new Error('Account not found')
  if (existing.role === 'owner' && (role !== 'owner' || !isActive)) {
    const activeOwners = db
      .prepare("SELECT COUNT(*) AS count FROM user_account WHERE role = 'owner' AND is_active = 1")
      .get() as { count: number }
    if (activeOwners.count <= 1) throw new Error('At least one active owner account is required')
  }
  db.prepare('UPDATE user_account SET role = ?, is_active = ? WHERE id = ?').run(
    role,
    Number(isActive),
    id
  )
}

export async function resetUserPassword(id: string, password: string): Promise<string> {
  const db = getDatabase()
  const account = db.prepare('SELECT id FROM user_account WHERE id = ?').get(id) as
    { id: string } | undefined
  if (!account) throw new Error('Account not found')
  const salt = randomBytes(16)
  const passwordHash = await derivePasswordHash(password, salt)
  const recoveryCode = createRecoveryCode()
  const recoverySalt = randomBytes(16)
  const recoveryHash = await derivePasswordHash(recoveryCode, recoverySalt)
  db.prepare(
    `UPDATE user_account
     SET password_salt = ?, password_hash = ?, recovery_salt = ?, recovery_hash = ?
     WHERE id = ?`
  ).run(
    salt.toString('hex'),
    passwordHash.toString('hex'),
    recoverySalt.toString('hex'),
    recoveryHash.toString('hex'),
    id
  )
  return recoveryCode
}

export async function regenerateRecoveryCode(id: string, password: string): Promise<string> {
  const db = getDatabase()
  const account = db
    .prepare(
      'SELECT password_salt AS passwordSalt, password_hash AS passwordHash FROM user_account WHERE id = ? AND is_active = 1'
    )
    .get(id) as { passwordSalt: string; passwordHash: string } | undefined
  if (!account) throw new Error('Account not found or inactive')
  const actualHash = await derivePasswordHash(password, Buffer.from(account.passwordSalt, 'hex'))
  const expectedHash = Buffer.from(account.passwordHash, 'hex')
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new Error('Incorrect password')
  }
  const recoveryCode = createRecoveryCode()
  const recoverySalt = randomBytes(16)
  const recoveryHash = await derivePasswordHash(recoveryCode, recoverySalt)
  db.prepare('UPDATE user_account SET recovery_salt = ?, recovery_hash = ? WHERE id = ?').run(
    recoverySalt.toString('hex'),
    recoveryHash.toString('hex'),
    id
  )
  return recoveryCode
}

export function getUserAccountCount(): number {
  const row = getDatabase().prepare('SELECT COUNT(*) AS count FROM user_account').get() as {
    count: number
  }
  return row.count
}

export function initializeDatabase(userDataPath: string): void {
  databaseDirectory = userDataPath
  const dbPath = join(userDataPath, 'billing.db')
  database = new Database(dbPath)
  database.pragma('journal_mode = WAL')
  database.pragma('foreign_keys = ON')
  migrate(database, dbPath)
}

export function closeDatabase(): void {
  database?.close()
  database = undefined
}

export async function backupDatabase(destinationPath: string): Promise<void> {
  if (!destinationPath.toLowerCase().endsWith('.db')) {
    throw new Error('Choose a backup file with the .db extension')
  }
  await getDatabase().backup(destinationPath)
}

function assertValidBackup(path: string): void {
  const backup = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const result = backup.pragma('integrity_check') as { integrity_check: string }[]
    if (result.length !== 1 || result[0].integrity_check !== 'ok') {
      throw new Error('The selected file is not a valid database backup')
    }
    if (
      !backup
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'business'")
        .get() ||
      !backup
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
        )
        .get()
    ) {
      throw new Error('The selected database is not a ক্যাশবাক্স backup')
    }
  } finally {
    backup.close()
  }
}

export async function restoreDatabase(sourcePath: string): Promise<void> {
  const currentPath = join(databaseDirectory, 'billing.db')
  if (sourcePath.toLowerCase() === currentPath.toLowerCase()) {
    throw new Error('Select a backup file, not the database currently in use')
  }
  assertValidBackup(sourcePath)

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDirectory = join(databaseDirectory, 'backups')
  mkdirSync(backupDirectory, { recursive: true })
  const rollbackPath = join(backupDirectory, `billing-before-restore-${timestamp}.db`)
  const restorePath = `${currentPath}.restore`
  const db = getDatabase()
  db.pragma('wal_checkpoint(TRUNCATE)')
  await db.backup(rollbackPath)
  db.close()
  database = undefined
  try {
    copyFileSync(sourcePath, restorePath)
    assertValidBackup(restorePath)
    copyFileSync(restorePath, currentPath)
    unlinkSync(restorePath)
    initializeDatabase(databaseDirectory)
  } catch (error) {
    if (existsSync(restorePath)) unlinkSync(restorePath)
    try {
      closeDatabase()
      copyFileSync(rollbackPath, currentPath)
      initializeDatabase(databaseDirectory)
    } catch (restoreError) {
      throw new Error(
        `Restore failed (${error instanceof Error ? error.message : String(error)}); ` +
          `automatic rollback also failed (${restoreError instanceof Error ? restoreError.message : String(restoreError)})`,
        { cause: restoreError }
      )
    }
    throw error
  }
}

function getDatabase(): Database.Database {
  if (!database) throw new Error('Database has not been initialized')
  return database
}

function writeChange(tableName: string, rowId: string, operation = 'upsert'): void {
  getDatabase()
    .prepare('INSERT INTO change_log (table_name, row_id, op, created_at) VALUES (?, ?, ?, ?)')
    .run(tableName, rowId, operation, now())
}

export interface BusinessSetup {
  name: string
  gstin?: string
  stateCode: string
  profileKey: 'fmcg' | 'medical' | 'jeweller'
  isComposition: boolean
}

export function getAppState(): Record<string, unknown> {
  const db = getDatabase()
  const business = db
    .prepare(
      `SELECT id, name, gstin, state_code AS stateCode, is_composition AS isComposition,
              profile_key AS profileKey
       FROM business WHERE deleted_at IS NULL LIMIT 1`
    )
    .get() as
    | {
        id: string
        name: string
        gstin: string | null
        stateCode: string
        isComposition: number
        profileKey: string
      }
    | undefined

  if (!business) return { business: null }

  const settings = Object.fromEntries(
    (db.prepare('SELECT key, value FROM setting').all() as { key: string; value: string }[]).map(
      ({ key, value }) => [key, JSON.parse(value)]
    )
  )
  return {
    business: { ...business, isComposition: Boolean(business.isComposition) },
    settings
  }
}

export function setupBusiness(input: BusinessSetup): void {
  const db = getDatabase()
  const profile = profiles.find(({ key }) => key === input.profileKey)
  if (!profile) throw new Error('Unsupported business profile')

  db.transaction(() => {
    const existingBusiness = db
      .prepare('SELECT id FROM business WHERE deleted_at IS NULL LIMIT 1')
      .get()
    if (existingBusiness) throw new Error('A business profile has already been created')

    const businessId = uuidv7()
    db.prepare(
      `INSERT INTO business
       (id, name, gstin, state_code, is_composition, profile_key, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      businessId,
      input.name.trim(),
      input.gstin?.toUpperCase() ?? null,
      input.stateCode,
      Number(input.isComposition),
      profile.key,
      now(),
      deviceId
    )
    writeChange('business', businessId)

    const settings = {
      labels: profile.labels,
      features: profile.features,
      defaults: profile.defaults,
      billingGrid: profile.billingGrid,
      invoiceTemplate: profile.invoiceTemplate
    }
    const addSetting = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)')
    for (const [key, value] of Object.entries(settings)) addSetting.run(key, JSON.stringify(value))

    const addField = db.prepare(
      `INSERT INTO custom_field_def
       (id, entity, key, label, type, options, show_in_print, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const field of profile.customFields) {
      addField.run(
        uuidv7(),
        field.entity,
        field.key,
        field.label,
        field.type,
        field.options ? JSON.stringify(field.options) : null,
        Number(field.showInPrint ?? false),
        now(),
        deviceId
      )
    }

    const addRate = db.prepare(
      `INSERT INTO tax_rate (id, name, rate_bp, effective_from, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    for (const rateBp of [0, 500, 1200, 1800, 2800]) {
      addRate.run(uuidv7(), `${rateBp / 100}%`, rateBp, '2017-07-01', now(), deviceId)
    }
  })()
}

export interface ItemInput {
  id?: string
  name: string
  sku?: string
  barcode?: string
  hsn?: string
  baseUnit: string
  trackingMode: 'none' | 'batch' | 'serial' | 'weight'
  pricingModel: 'standard' | 'weight_based'
  salePricePaise: number
  purchasePricePaise: number
  mrpPaise?: number
  taxRateBp: number
  minStockMilli: number
  jewellery?: JewelleryItemInput
}

export interface JewelleryItemInput {
  metal: 'gold' | 'silver'
  grossWeightMg: number
  netWeightMg: number
  purity: string
  huid?: string
  makingType: 'per_gram' | 'percent' | 'fixed'
  makingValue: number
  wastageBp: number
  stoneChargesPaise: number
}

export function listItems(): Record<string, unknown>[] {
  const rows = getDatabase()
    .prepare(
      `SELECT i.id, i.name, i.sku, i.barcode, i.hsn, i.base_unit AS baseUnit,
              i.tracking_mode AS trackingMode, i.pricing_model AS pricingModel,
              i.sale_price_paise AS salePricePaise, i.purchase_price_paise AS purchasePricePaise,
              i.mrp_paise AS mrpPaise, i.min_stock_milli AS minStockMilli,
              COALESCE(t.rate_bp, 0) AS taxRateBp,
              j.metal, j.gross_weight_mg AS grossWeightMg, j.net_weight_mg AS netWeightMg,
              j.purity, j.huid, j.making_type AS makingType, j.making_value AS makingValue,
              j.wastage_bp AS wastageBp, j.stone_charges_paise AS stoneChargesPaise,
              COALESCE(SUM(sm.qty_milli), 0) AS stockMilli,
              COALESCE((
                SELECT SUM(reservation.qty_milli)
                FROM custom_order_reservation reservation
                JOIN custom_order order_row ON order_row.id = reservation.order_id
                WHERE reservation.item_id = i.id AND reservation.deleted_at IS NULL
                  AND order_row.status = 'placed' AND order_row.deleted_at IS NULL
              ), 0) AS reservedMilli
       FROM item i
       LEFT JOIN tax_rate t ON t.id = i.tax_rate_id
       LEFT JOIN jewellery_item j ON j.item_id = i.id
       LEFT JOIN stock_movement sm ON sm.item_id = i.id AND sm.deleted_at IS NULL
       WHERE i.deleted_at IS NULL AND i.is_active = 1
       GROUP BY i.id ORDER BY i.name COLLATE NOCASE`
    )
    .all() as (Record<string, unknown> & {
    metal: 'gold' | 'silver' | null
    grossWeightMg: number | null
    netWeightMg: number | null
    purity: string | null
    huid: string | null
    makingType: JewelleryItemInput['makingType'] | null
    makingValue: number | null
    wastageBp: number | null
    stoneChargesPaise: number | null
  })[]
  return rows.map(
    ({
      metal,
      grossWeightMg,
      netWeightMg,
      purity,
      huid,
      makingType,
      makingValue,
      wastageBp,
      stoneChargesPaise,
      ...item
    }) => ({
      ...item,
      jewellery: metal
        ? {
            metal,
            grossWeightMg,
            netWeightMg,
            purity,
            huid,
            makingType,
            makingValue,
            wastageBp,
            stoneChargesPaise
          }
        : null
    })
  )
}

export function saveItem(input: ItemInput): void {
  const db = getDatabase()
  const timestamp = now()
  const id = input.id ?? uuidv7()
  const jewelleryPurity = input.jewellery?.purity.trim().toUpperCase()
  const taxRate = db
    .prepare('SELECT id FROM tax_rate WHERE rate_bp = ? AND effective_to IS NULL LIMIT 1')
    .get(input.taxRateBp) as { id: string } | undefined
  if (!taxRate) throw new Error(`Tax rate ${input.taxRateBp / 100}% is not configured`)
  if (input.pricingModel === 'weight_based' && !input.jewellery) {
    throw new Error('Jewellery details are required for weight-based pricing')
  }
  if (
    input.jewellery &&
    (input.jewellery.netWeightMg > input.jewellery.grossWeightMg || !input.jewellery.purity.trim())
  ) {
    throw new Error('Jewellery net weight must not exceed gross weight and purity is required')
  }

  db.transaction(() => {
    db.prepare(
      `INSERT INTO item
       (id, sku, barcode, name, hsn, tax_rate_id, base_unit, tracking_mode, pricing_model,
        mrp_paise, sale_price_paise, purchase_price_paise, min_stock_milli, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        sku = excluded.sku, barcode = excluded.barcode, name = excluded.name, hsn = excluded.hsn,
        tax_rate_id = excluded.tax_rate_id, base_unit = excluded.base_unit,
        tracking_mode = excluded.tracking_mode, pricing_model = excluded.pricing_model,
        mrp_paise = excluded.mrp_paise, sale_price_paise = excluded.sale_price_paise,
        purchase_price_paise = excluded.purchase_price_paise, min_stock_milli = excluded.min_stock_milli,
        updated_at = excluded.updated_at, version = item.version + 1`
    ).run(
      id,
      input.sku ?? null,
      input.barcode ?? null,
      input.name.trim(),
      input.hsn ?? null,
      taxRate.id,
      input.baseUnit,
      input.trackingMode,
      input.pricingModel,
      input.mrpPaise ?? null,
      input.salePricePaise,
      input.purchasePricePaise,
      input.minStockMilli,
      timestamp,
      deviceId
    )
    if (input.jewellery) {
      db.prepare(
        `INSERT INTO jewellery_item
         (item_id, metal, gross_weight_mg, net_weight_mg, purity, huid, making_type,
          making_value, wastage_bp, stone_charges_paise, updated_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET
          metal = excluded.metal, gross_weight_mg = excluded.gross_weight_mg,
          net_weight_mg = excluded.net_weight_mg, purity = excluded.purity,
          huid = excluded.huid, making_type = excluded.making_type,
          making_value = excluded.making_value, wastage_bp = excluded.wastage_bp,
          stone_charges_paise = excluded.stone_charges_paise, updated_at = excluded.updated_at`
      ).run(
        id,
        input.jewellery.metal,
        input.jewellery.grossWeightMg,
        input.jewellery.netWeightMg,
        jewelleryPurity,
        input.jewellery.huid?.trim() || null,
        input.jewellery.makingType,
        input.jewellery.makingValue,
        input.jewellery.wastageBp,
        input.jewellery.stoneChargesPaise,
        timestamp,
        deviceId
      )
      writeChange('jewellery_item', id)
    } else {
      db.prepare('DELETE FROM jewellery_item WHERE item_id = ?').run(id)
    }
    writeChange('item', id)
  })()
}

export interface MetalRateInput {
  date: string
  metal: 'gold' | 'silver'
  purity: string
  ratePerGPaise: number
}

export function saveMetalRate(input: MetalRateInput): void {
  const purity = input.purity.trim().toUpperCase()
  if (!purity) throw new Error('Enter a purity for this metal rate')
  if (!Number.isSafeInteger(input.ratePerGPaise) || input.ratePerGPaise <= 0) {
    throw new Error('Metal rate must be a positive amount in paise per gram')
  }
  const db = getDatabase()
  const timestamp = now()
  const existing = db
    .prepare('SELECT id FROM metal_rate WHERE rate_date = ? AND metal = ? AND purity = ?')
    .get(input.date, input.metal, purity) as { id: string } | undefined
  const id = existing?.id ?? uuidv7()
  db.prepare(
    `INSERT INTO metal_rate (id, rate_date, metal, purity, rate_per_g_paise, updated_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(rate_date, metal, purity) DO UPDATE SET
       rate_per_g_paise = excluded.rate_per_g_paise, updated_at = excluded.updated_at,
       version = metal_rate.version + 1, deleted_at = NULL`
  ).run(id, input.date, input.metal, purity, input.ratePerGPaise, timestamp, deviceId)
  writeChange('metal_rate', id)
}

export function listMetalRates(rateDate: string): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT mr.rate_date AS date, mr.metal, mr.purity,
              mr.rate_per_g_paise AS ratePerGPaise
       FROM metal_rate mr
       WHERE mr.deleted_at IS NULL AND mr.rate_date = (
         SELECT MAX(effective.rate_date) FROM metal_rate effective
         WHERE effective.metal = mr.metal AND effective.purity = mr.purity
           AND effective.rate_date <= ? AND effective.deleted_at IS NULL
       )
       ORDER BY mr.metal, mr.purity`
    )
    .all(rateDate) as Record<string, unknown>[]
}

export interface PartyInput {
  id?: string
  kind: 'customer' | 'supplier' | 'both'
  name: string
  gstin?: string
  stateCode?: string
  phone?: string
  address?: string
  openingBalancePaise: number
}

export function listParties(): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT id, kind, name, gstin, state_code AS stateCode, phone, address,
              opening_balance_paise AS openingBalancePaise
       FROM party WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE`
    )
    .all() as Record<string, unknown>[]
}

export function saveParty(input: PartyInput): void {
  const db = getDatabase()
  const id = input.id ?? uuidv7()
  const stateCode = input.gstin ? input.gstin.slice(0, 2) : (input.stateCode ?? null)
  if (input.gstin && input.stateCode && input.stateCode !== stateCode) {
    throw new Error('Party state code must match the GSTIN')
  }

  db.prepare(
    `INSERT INTO party
     (id, kind, name, gstin, state_code, phone, address, opening_balance_paise, updated_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind, name = excluded.name, gstin = excluded.gstin,
       state_code = excluded.state_code, phone = excluded.phone, address = excluded.address,
       opening_balance_paise = excluded.opening_balance_paise,
       updated_at = excluded.updated_at, version = party.version + 1`
  ).run(
    id,
    input.kind,
    input.name.trim(),
    input.gstin?.toUpperCase() ?? null,
    stateCode,
    input.phone ?? null,
    input.address ?? null,
    input.openingBalancePaise,
    now(),
    deviceId
  )
  writeChange('party', id)
}

export interface DocumentLineInput {
  itemId: string
  qtyMilli: number
  ratePaise: number
  discountBp: number
  freeQtyMilli: number
  lotNo?: string
  expiryDate?: string
}

export interface DocumentInput {
  type: 'sale' | 'purchase'
  partyId?: string
  date: string
  lines: DocumentLineInput[]
  paymentPaise: number
  paymentMode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  oldGoldExchange?: OldGoldExchangeInput
  customOrderId?: string
  notes?: string
}

export interface OldGoldExchangeInput {
  metal: 'gold' | 'silver'
  grossWeightMg: number
  netWeightMg: number
  purity: string
  huid?: string
  deductionPaise: number
}

export interface OperationsPaymentInput {
  direction: 'receipt' | 'payment'
  partyId: string
  documentId?: string
  date: string
  amountPaise: number
  mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  reference?: string
  notes?: string
}

export interface ExpenseInput {
  date: string
  category: string
  amountPaise: number
  mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  notes?: string
}

export interface ReturnInput {
  sourceDocumentId: string
  date: string
  lines: { sourceLineId: string; qtyMilli: number }[]
  notes?: string
}

export interface CustomOrderInput {
  partyId: string
  date: string
  promisedDate: string
  itemId: string
  description: string
  qtyMilli: number
  ratePaise: number
  estimatedTotalPaise: number
  advancePaise: number
  paymentMode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  notes?: string
}

export interface RepairInput {
  partyId: string
  receivedDate: string
  promisedDate: string
  description: string
  metal: 'gold' | 'silver'
  weightInMg: number
  purity: string
  chargePaise: number
  advancePaise: number
  paymentMode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  notes?: string
}

export interface RepairUpdateInput {
  id: string
  status: 'received' | 'with_karigar' | 'ready' | 'delivered'
  karigar?: string
  weightOutMg?: number
  chargePaise: number
  notes?: string
}

export interface RepairPaymentInput {
  repairId: string
  date: string
  amountPaise: number
  mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
  notes?: string
}

function requireJewellerProfile(): void {
  const profile = getDatabase()
    .prepare('SELECT profile_key AS profileKey FROM business WHERE deleted_at IS NULL LIMIT 1')
    .get() as { profileKey: string } | undefined
  if (profile?.profileKey !== 'jeweller') {
    throw new Error('This workflow is available only in the jewellery profile')
  }
}

function multiplyMilliByPaise(qtyMilli: number, ratePaise: number): number {
  const amount = (BigInt(qtyMilli) * BigInt(ratePaise) + 500n) / 1000n
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Line amount is too large')
  return Number(amount)
}

function proportionalAmount(
  totalPaise: number,
  quantityMilli: number,
  totalQuantityMilli: number
): number {
  const amount =
    (BigInt(totalPaise) * BigInt(quantityMilli) + BigInt(totalQuantityMilli) / 2n) /
    BigInt(totalQuantityMilli)
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Calculated amount is too large')
  return Number(amount)
}

function nextSeriesNumber(
  docType: string,
  prefix: string,
  date: string,
  timestamp: string
): { seriesId: string; number: string } {
  const fiscalYearStart =
    Number(date.slice(5, 7)) >= 4 ? date.slice(0, 4) : String(Number(date.slice(0, 4)) - 1)
  const fiscalYear = `${fiscalYearStart}-${String(Number(fiscalYearStart) + 1).slice(-2)}`
  const db = getDatabase()
  db.prepare(
    `INSERT INTO doc_series (id, doc_type, prefix, fy, updated_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(doc_type, prefix, fy) DO NOTHING`
  ).run(uuidv7(), docType, prefix, fiscalYear, timestamp, deviceId)
  const series = db
    .prepare('SELECT id, next_no FROM doc_series WHERE doc_type = ? AND prefix = ? AND fy = ?')
    .get(docType, prefix, fiscalYear) as { id: string; next_no: number }
  db.prepare(
    `UPDATE doc_series SET next_no = next_no + 1, updated_at = ?, version = version + 1
     WHERE id = ?`
  ).run(timestamp, series.id)
  return {
    seriesId: series.id,
    number: `${prefix}-${fiscalYearStart}-${String(series.next_no).padStart(5, '0')}`
  }
}

function createLot(
  itemId: string,
  line: DocumentLineInput,
  item: {
    tracking_mode: string
    purchase_price_paise: number
    gross_weight_mg: number | null
    net_weight_mg: number | null
    metal: string | null
    purity: string | null
    huid: string | null
  },
  movementDate: string
): string | null {
  if (item.tracking_mode === 'none') return null
  const lotId = uuidv7()
  getDatabase()
    .prepare(
      `INSERT INTO stock_lot
       (id, item_id, lot_no, expiry_date, purchase_price_paise, net_weight_mg, purity,
        attrs, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      lotId,
      itemId,
      line.lotNo ?? null,
      line.expiryDate ?? null,
      item.purchase_price_paise,
      item.net_weight_mg,
      item.purity,
      JSON.stringify({
        ...(item.metal ? { metal: item.metal } : {}),
        ...(item.gross_weight_mg ? { grossWeightMg: item.gross_weight_mg } : {}),
        ...(item.huid ? { huid: item.huid } : {})
      }),
      movementDate,
      deviceId
    )
  return lotId
}

function allocateSaleLots(
  itemId: string,
  qtyMilli: number,
  isBatchTracked: boolean,
  movementDate: string
): { lotId: string | null; qtyMilli: number }[] {
  const db = getDatabase()
  if (!isBatchTracked) {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(movement.qty_milli), 0) -
                COALESCE((
                  SELECT SUM(reservation.qty_milli)
                  FROM custom_order_reservation reservation
                  JOIN custom_order order_row ON order_row.id = reservation.order_id
                  WHERE reservation.item_id = movement.item_id AND reservation.lot_id IS NULL
                    AND reservation.deleted_at IS NULL AND order_row.status = 'placed'
                    AND order_row.deleted_at IS NULL
                ), 0) AS qty
         FROM stock_movement movement
         WHERE movement.item_id = ? AND movement.lot_id IS NULL AND movement.deleted_at IS NULL`
      )
      .get(itemId) as { qty: number }
    if (row.qty < qtyMilli) throw new Error('Insufficient stock')
    return [{ lotId: null, qtyMilli }]
  }

  const lots = db
    .prepare(
      `SELECT l.id, l.expiry_date,
              COALESCE(SUM(m.qty_milli), 0) - COALESCE((
                SELECT SUM(reservation.qty_milli)
                FROM custom_order_reservation reservation
                JOIN custom_order order_row ON order_row.id = reservation.order_id
                WHERE reservation.lot_id = l.id AND reservation.deleted_at IS NULL
                  AND order_row.status = 'placed' AND order_row.deleted_at IS NULL
              ), 0) AS qty
       FROM stock_lot l
       LEFT JOIN stock_movement m ON m.lot_id = l.id AND m.deleted_at IS NULL
       WHERE l.item_id = ? AND l.deleted_at IS NULL
         AND (l.expiry_date IS NULL OR l.expiry_date >= ?)
       GROUP BY l.id
       HAVING qty > 0
       ORDER BY l.expiry_date IS NULL, l.expiry_date, l.rowid`
    )
    .all(itemId, movementDate) as { id: string; qty: number }[]

  let remaining = qtyMilli
  const allocations: { lotId: string; qtyMilli: number }[] = []
  for (const lot of lots) {
    const allocated = Math.min(remaining, lot.qty)
    if (allocated > 0) allocations.push({ lotId: lot.id, qtyMilli: allocated })
    remaining -= allocated
    if (remaining === 0) break
  }
  if (remaining > 0) throw new Error('Insufficient unexpired batch stock')
  return allocations
}

export function createDocument(input: DocumentInput): {
  id: string
  number: string
  totalPaise: number
  exchangeCreditPaise?: number
} {
  const db = getDatabase()
  const business = db
    .prepare(
      'SELECT state_code, is_composition, profile_key AS profileKey FROM business WHERE deleted_at IS NULL LIMIT 1'
    )
    .get() as { state_code: string; is_composition: number; profileKey: string } | undefined
  if (!business) throw new Error('Complete business setup before creating documents')
  const party = input.partyId
    ? (db
        .prepare('SELECT state_code, kind FROM party WHERE id = ? AND deleted_at IS NULL')
        .get(input.partyId) as { state_code: string | null; kind: PartyInput['kind'] } | undefined)
    : undefined
  if (input.partyId && !party) throw new Error('Selected party does not exist')
  if (
    party &&
    ((input.type === 'sale' && party.kind === 'supplier') ||
      (input.type === 'purchase' && party.kind === 'customer'))
  ) {
    throw new Error(`Selected party is not valid for a ${input.type}`)
  }
  let exchange:
    | (OldGoldExchangeInput & {
        purity: string
        ratePerGPaise: number
        creditPaise: number
      })
    | undefined
  if (input.oldGoldExchange) {
    if (input.type !== 'sale' || !input.partyId || party?.kind === 'supplier') {
      throw new Error('Old-gold exchange requires a customer sale')
    }
    if (business.profileKey !== 'jeweller') {
      throw new Error('Old-gold exchange is available only in the jewellery profile')
    }
    const purity = input.oldGoldExchange.purity.trim().toUpperCase()
    const { grossWeightMg, netWeightMg, deductionPaise } = input.oldGoldExchange
    if (
      !purity ||
      !Number.isSafeInteger(grossWeightMg) ||
      grossWeightMg <= 0 ||
      !Number.isSafeInteger(netWeightMg) ||
      netWeightMg <= 0 ||
      netWeightMg > grossWeightMg ||
      !Number.isSafeInteger(deductionPaise) ||
      deductionPaise < 0
    ) {
      throw new Error('Old-gold weights, purity, and deductions are invalid')
    }
    const metalRate = db
      .prepare(
        `SELECT rate_per_g_paise AS ratePerGPaise FROM metal_rate
         WHERE metal = ? AND purity = ? AND rate_date <= ? AND deleted_at IS NULL
         ORDER BY rate_date DESC LIMIT 1`
      )
      .get(input.oldGoldExchange.metal, purity, input.date) as { ratePerGPaise: number } | undefined
    if (!metalRate) {
      throw new Error(
        `Set a ${input.oldGoldExchange.metal} ${purity} rate before exchanging old gold`
      )
    }
    const metalValue = (BigInt(netWeightMg) * BigInt(metalRate.ratePerGPaise) + 500n) / 1000n
    if (metalValue > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Old-gold metal value exceeds the safe amount range')
    }
    const metalValuePaise = Number(metalValue)
    const creditPaise = metalValuePaise - deductionPaise
    if (creditPaise <= 0) throw new Error('Old-gold deductions must be less than its metal value')
    exchange = {
      ...input.oldGoldExchange,
      purity,
      ratePerGPaise: metalRate.ratePerGPaise,
      creditPaise
    }
  }
  let customOrder:
    | {
        id: string
        partyId: string
        itemId: string
        qtyMilli: number
        ratePaise: number
        createdDate: string
        status: 'placed' | 'fulfilled' | 'cancelled'
      }
    | undefined
  if (input.customOrderId) {
    if (input.type !== 'sale' || business.profileKey !== 'jeweller') {
      throw new Error('Custom-order fulfillment requires a jewellery sale')
    }
    customOrder = db
      .prepare(
        `SELECT id, party_id AS partyId, item_id AS itemId, qty_milli AS qtyMilli,
                rate_paise AS ratePaise, created_date AS createdDate, status
         FROM custom_order WHERE id = ? AND deleted_at IS NULL`
      )
      .get(input.customOrderId) as typeof customOrder
    if (
      !customOrder ||
      customOrder.status !== 'placed' ||
      customOrder.partyId !== input.partyId ||
      input.date < customOrder.createdDate ||
      input.lines.length !== 1 ||
      input.lines[0].itemId !== customOrder.itemId ||
      input.lines[0].qtyMilli !== customOrder.qtyMilli ||
      input.lines[0].ratePaise !== customOrder.ratePaise ||
      input.lines[0].discountBp !== 0 ||
      input.lines[0].freeQtyMilli !== 0
    ) {
      throw new Error('The custom order is no longer available for this customer and sale')
    }
  }
  const placeOfSupply = party?.state_code ?? business.state_code
  const preparedLines = input.lines.map((line) => {
    const item = db
      .prepare(
        `SELECT i.id, i.name, i.hsn, i.base_unit, i.tracking_mode, i.pricing_model,
                i.sale_price_paise, i.purchase_price_paise,
                COALESCE(t.rate_bp, 0) AS rate_bp, COALESCE(t.cess_bp, 0) AS cess_bp,
                j.metal, j.gross_weight_mg, j.net_weight_mg, j.purity, j.huid,
                j.making_type, j.making_value, j.wastage_bp, j.stone_charges_paise
         FROM item i LEFT JOIN tax_rate t ON t.id = i.tax_rate_id
         LEFT JOIN jewellery_item j ON j.item_id = i.id
         WHERE i.id = ? AND i.deleted_at IS NULL AND i.is_active = 1`
      )
      .get(line.itemId) as
      | {
          id: string
          name: string
          hsn: string | null
          base_unit: string
          tracking_mode: string
          pricing_model: 'standard' | 'weight_based'
          sale_price_paise: number
          purchase_price_paise: number
          rate_bp: number
          cess_bp: number
          metal: 'gold' | 'silver' | null
          gross_weight_mg: number | null
          net_weight_mg: number | null
          purity: string | null
          huid: string | null
          making_type: JewelleryItemInput['makingType'] | null
          making_value: number | null
          wastage_bp: number | null
          stone_charges_paise: number | null
        }
      | undefined
    if (!item) throw new Error('An item on this document is no longer available')
    if (input.type === 'sale' && item.pricing_model === 'weight_based') {
      if (
        !item.metal ||
        !item.gross_weight_mg ||
        !item.net_weight_mg ||
        !item.purity ||
        !item.making_type ||
        item.making_value === null ||
        item.wastage_bp === null ||
        item.stone_charges_paise === null
      ) {
        throw new Error(`${item.name} is missing its jewellery pricing details`)
      }
      const metalRate = db
        .prepare(
          `SELECT rate_per_g_paise AS ratePerGPaise FROM metal_rate
           WHERE metal = ? AND purity = ? AND rate_date <= ? AND deleted_at IS NULL
           ORDER BY rate_date DESC LIMIT 1`
        )
        .get(item.metal, item.purity, input.date) as { ratePerGPaise: number } | undefined
      if (!metalRate) {
        throw new Error(`Set a ${item.metal} ${item.purity} rate before billing ${item.name}`)
      }
      const pricing = calculatePrice({
        pricingModel: 'weight_based',
        qtyMilli: line.qtyMilli,
        salePricePaise: item.sale_price_paise,
        discountBp: line.discountBp,
        netWeightMg: item.net_weight_mg,
        metalRatePaise: metalRate.ratePerGPaise,
        makingType: item.making_type,
        makingValue: item.making_value,
        wastageBp: item.wastage_bp,
        stoneChargesPaise: item.stone_charges_paise
      })
      const discountPaise = pricing.calc.discountPaise
      return {
        ...line,
        ratePaise: metalRate.ratePerGPaise,
        item,
        gross: pricing.taxablePaise + discountPaise,
        discountPaise,
        taxablePaise: pricing.taxablePaise,
        calc: { ...pricing.calc, metalRatePaise: metalRate.ratePerGPaise },
        attrs: {
          metal: item.metal,
          purity: item.purity,
          huid: item.huid,
          grossWeightMg: item.gross_weight_mg,
          netWeightMg: item.net_weight_mg
        }
      }
    }
    const gross = multiplyMilliByPaise(line.qtyMilli, line.ratePaise)
    const discountPaise = Number((BigInt(gross) * BigInt(line.discountBp) + 5000n) / 10000n)
    return {
      ...line,
      item,
      gross,
      discountPaise,
      taxablePaise: gross - discountPaise,
      calc: { grossPaise: gross, discountPaise },
      attrs: {}
    }
  })

  const tax = computeTax(
    preparedLines.map(({ item, taxablePaise }) => ({
      taxablePaise,
      rateBp: item.rate_bp,
      cessBp: item.cess_bp
    })),
    business.state_code,
    placeOfSupply,
    Boolean(business.is_composition)
  )
  if (!Number.isSafeInteger(input.paymentPaise) || input.paymentPaise < 0) {
    throw new Error('Payment amount must be a non-negative safe integer in paise')
  }
  const totalCreditPaise = input.paymentPaise + (exchange?.creditPaise ?? 0)
  if (!Number.isSafeInteger(totalCreditPaise) || totalCreditPaise > tax.grandTotalPaise) {
    throw new Error('Payment cannot exceed the document total; record the excess as an advance')
  }
  const docId = uuidv7()
  const timestamp = now()
  const fiscalYearStart =
    Number(input.date.slice(5, 7)) >= 4
      ? input.date.slice(0, 4)
      : String(Number(input.date.slice(0, 4)) - 1)
  const fiscalYear = `${fiscalYearStart}-${String(Number(fiscalYearStart) + 1).slice(-2)}`
  const prefix = input.type === 'sale' ? 'INV' : 'PUR'
  db.prepare(
    `INSERT INTO doc_series (id, doc_type, prefix, fy, updated_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(doc_type, prefix, fy) DO NOTHING`
  ).run(uuidv7(), input.type, prefix, fiscalYear, timestamp, deviceId)
  const docSeries = db
    .prepare('SELECT id, next_no FROM doc_series WHERE doc_type = ? AND prefix = ? AND fy = ?')
    .get(input.type, prefix, fiscalYear) as { id: string; next_no: number }
  const docNumber = `${prefix}-${fiscalYearStart}-${String(docSeries.next_no).padStart(5, '0')}`

  const finalize = db.transaction(() => {
    db.prepare(
      `UPDATE doc_series SET next_no = next_no + 1, updated_at = ?, version = version + 1
       WHERE id = ?`
    ).run(timestamp, docSeries.id)
    const subtotalPaise = sumSafePaise(preparedLines.map((line) => line.gross))
    const discountPaise = sumSafePaise(preparedLines.map((line) => line.discountPaise))
    db.prepare(
      `INSERT INTO document
       (id, doc_type, series_id, doc_no, doc_date, party_id, place_of_supply, is_igst, status,
        subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise,
        cess_paise, grand_total_paise, notes, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'final', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      input.type,
      docSeries.id,
      docNumber,
      input.date,
      input.partyId ?? null,
      placeOfSupply,
      Number(business.state_code !== placeOfSupply),
      subtotalPaise,
      discountPaise,
      tax.taxablePaise,
      tax.cgstPaise,
      tax.sgstPaise,
      tax.igstPaise,
      tax.cessPaise,
      tax.grandTotalPaise,
      input.notes ?? null,
      timestamp,
      deviceId
    )
    writeChange('document', docId)

    const insertLine = db.prepare(
      `INSERT INTO document_line
       (id, document_id, line_no, item_id, lot_id, description, hsn, qty_milli, unit, free_qty_milli,
        rate_paise, discount_bp, discount_paise, taxable_paise, tax_rate_bp, cgst_paise,
        sgst_paise, igst_paise, cess_paise, line_total_paise, calc, attrs, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertMovement = db.prepare(
      `INSERT INTO stock_movement
       (id, item_id, lot_id, qty_milli, movement_type, doc_id, doc_line_id, moved_at, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    preparedLines.forEach((line, index) => {
      const lineTax = tax.lines[index]
      const lineId = uuidv7()
      const lineTotalPaise = lineTax.totalPaise
      const lotId =
        input.type === 'purchase' ? createLot(line.itemId, line, line.item, timestamp) : null
      insertLine.run(
        lineId,
        docId,
        index + 1,
        line.itemId,
        lotId,
        line.item.name,
        line.item.hsn,
        line.qtyMilli,
        line.item.base_unit,
        line.freeQtyMilli,
        line.ratePaise,
        line.discountBp,
        line.discountPaise,
        lineTax.taxablePaise,
        line.item.rate_bp,
        lineTax.cgstPaise,
        lineTax.sgstPaise,
        lineTax.igstPaise,
        lineTax.cessPaise,
        lineTotalPaise,
        JSON.stringify(line.calc),
        JSON.stringify(line.attrs),
        timestamp,
        deviceId
      )
      writeChange('document_line', lineId)

      const stockQtyMilli = line.qtyMilli + line.freeQtyMilli
      if (!Number.isSafeInteger(stockQtyMilli)) throw new Error('Line quantity is too large')
      const allocations =
        input.type === 'sale'
          ? input.customOrderId
            ? (db
                .prepare(
                  `SELECT reservation.lot_id AS lotId, reservation.qty_milli AS qtyMilli,
                        lot.expiry_date AS expiryDate
                   FROM custom_order_reservation reservation
                   LEFT JOIN stock_lot lot ON lot.id = reservation.lot_id
                   WHERE reservation.order_id = ? AND reservation.item_id = ?
                     AND reservation.deleted_at IS NULL
                   ORDER BY reservation.rowid`
                )
                .all(input.customOrderId, line.itemId) as {
                lotId: string | null
                qtyMilli: number
                expiryDate: string | null
              }[])
            : allocateSaleLots(
                line.itemId,
                stockQtyMilli,
                line.item.tracking_mode !== 'none',
                input.date
              ).map((allocation) => ({ ...allocation, expiryDate: null }))
          : [{ lotId, qtyMilli: stockQtyMilli, expiryDate: null }]
      if (
        input.customOrderId &&
        allocations.reduce((total, allocation) => total + allocation.qtyMilli, 0) !== stockQtyMilli
      ) {
        throw new Error('Reserved stock for this custom order is no longer available')
      }
      if (
        input.customOrderId &&
        allocations.some(
          (allocation) => allocation.expiryDate && allocation.expiryDate < input.date
        )
      ) {
        throw new Error('Reserved batch stock expired before custom-order fulfillment')
      }
      for (const allocation of allocations) {
        const qty = input.type === 'sale' ? -allocation.qtyMilli : allocation.qtyMilli
        const movementId = uuidv7()
        insertMovement.run(
          movementId,
          line.itemId,
          allocation.lotId,
          qty,
          input.type,
          docId,
          lineId,
          input.date,
          timestamp,
          deviceId
        )
        writeChange('stock_movement', movementId)
      }
    })

    if (input.paymentPaise > 0) {
      const paymentId = uuidv7()
      const direction = input.type === 'sale' ? 'receipt' : 'payment'
      const paymentSeries = nextSeriesNumber(
        direction,
        direction === 'receipt' ? 'RCPT' : 'PAY',
        input.date,
        timestamp
      )
      db.prepare(
        `INSERT INTO payment
         (id, party_id, document_id, mode, amount_paise, paid_at, direction, voucher_no, updated_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        paymentId,
        input.partyId ?? null,
        docId,
        input.paymentMode,
        input.paymentPaise,
        input.date,
        direction,
        paymentSeries.number,
        timestamp,
        deviceId
      )
      writeChange('payment', paymentId)
    }
    if (exchange && input.partyId) {
      const exchangeId = uuidv7()
      const exchangeSeries = nextSeriesNumber('old_gold_exchange', 'OGE', input.date, timestamp)
      db.prepare(
        `INSERT INTO old_gold_exchange
         (id, voucher_no, document_id, party_id, exchange_date, metal, gross_weight_mg,
          net_weight_mg, purity, huid, rate_per_g_paise, deduction_paise, credit_paise,
          updated_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        exchangeId,
        exchangeSeries.number,
        docId,
        input.partyId,
        input.date,
        exchange.metal,
        exchange.grossWeightMg,
        exchange.netWeightMg,
        exchange.purity,
        exchange.huid?.trim() || null,
        exchange.ratePerGPaise,
        exchange.deductionPaise,
        exchange.creditPaise,
        timestamp,
        deviceId
      )
      const paymentId = uuidv7()
      db.prepare(
        `INSERT INTO payment
         (id, party_id, document_id, mode, amount_paise, paid_at, ref_no, notes,
          direction, voucher_no, updated_at, device_id)
         VALUES (?, ?, ?, 'old_gold', ?, ?, ?, ?, 'receipt', ?, ?, ?)`
      ).run(
        paymentId,
        input.partyId,
        docId,
        exchange.creditPaise,
        input.date,
        exchangeSeries.number,
        'Old-gold exchange credit; GST is not calculated on the exchanged ornament.',
        exchangeSeries.number,
        timestamp,
        deviceId
      )
      writeChange('old_gold_exchange', exchangeId)
      writeChange('payment', paymentId)
    }
    if (customOrder) {
      const orderPayments = db
        .prepare('SELECT id FROM payment WHERE order_id = ? AND deleted_at IS NULL')
        .all(customOrder.id) as { id: string }[]
      db.prepare(
        `UPDATE payment SET document_id = ?, updated_at = ?, version = version + 1
         WHERE order_id = ? AND deleted_at IS NULL`
      ).run(docId, timestamp, customOrder.id)
      for (const payment of orderPayments) writeChange('payment', payment.id)
      db.prepare(
        `UPDATE custom_order
         SET status = 'fulfilled', fulfilled_document_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(docId, timestamp, customOrder.id)
      const reservations = db
        .prepare(
          'SELECT id FROM custom_order_reservation WHERE order_id = ? AND deleted_at IS NULL'
        )
        .all(customOrder.id) as { id: string }[]
      db.prepare(
        `UPDATE custom_order_reservation SET deleted_at = ?, updated_at = ?
         WHERE order_id = ? AND deleted_at IS NULL`
      ).run(timestamp, timestamp, customOrder.id)
      for (const reservation of reservations) {
        writeChange('custom_order_reservation', reservation.id)
      }
      writeChange('custom_order', customOrder.id)
    }
  })
  finalize()
  return {
    id: docId,
    number: docNumber,
    totalPaise: tax.grandTotalPaise,
    ...(exchange ? { exchangeCreditPaise: exchange.creditPaise } : {})
  }
}

export function createCustomOrder(input: CustomOrderInput): { id: string; orderNo: string } {
  requireJewellerProfile()
  if (
    !Number.isSafeInteger(input.qtyMilli) ||
    input.qtyMilli <= 0 ||
    !Number.isSafeInteger(input.ratePaise) ||
    input.ratePaise < 0 ||
    !Number.isSafeInteger(input.estimatedTotalPaise) ||
    input.estimatedTotalPaise <= 0 ||
    !Number.isSafeInteger(input.advancePaise) ||
    input.advancePaise < 0 ||
    input.advancePaise > input.estimatedTotalPaise
  ) {
    throw new Error('Custom-order quantity, estimate, or advance is invalid')
  }
  if (input.promisedDate < input.date) {
    throw new Error('Promised date cannot be before the order date')
  }
  const description = input.description.trim()
  if (!description) throw new Error('Enter an order description')
  const db = getDatabase()
  const party = db
    .prepare('SELECT kind FROM party WHERE id = ? AND deleted_at IS NULL')
    .get(input.partyId) as { kind: PartyInput['kind'] } | undefined
  if (!party || party.kind === 'supplier') throw new Error('Choose a customer for this order')
  const item = db
    .prepare(
      `SELECT tracking_mode AS trackingMode FROM item
       WHERE id = ? AND is_active = 1 AND deleted_at IS NULL`
    )
    .get(input.itemId) as { trackingMode: string } | undefined
  if (!item) throw new Error('The selected item is no longer available')

  const id = uuidv7()
  const timestamp = now()
  const orderNo = db.transaction(() => {
    const series = nextSeriesNumber('custom_order', 'ORD', input.date, timestamp)
    db.prepare(
      `INSERT INTO custom_order
       (id, order_no, party_id, created_date, promised_date, item_id, description,
        qty_milli, rate_paise, estimated_total_paise, notes, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      series.number,
      input.partyId,
      input.date,
      input.promisedDate,
      input.itemId,
      description,
      input.qtyMilli,
      input.ratePaise,
      input.estimatedTotalPaise,
      input.notes?.trim() || null,
      timestamp,
      deviceId
    )
    const allocations = allocateSaleLots(
      input.itemId,
      input.qtyMilli,
      item.trackingMode !== 'none',
      input.promisedDate
    )
    const insertReservation = db.prepare(
      `INSERT INTO custom_order_reservation
       (id, order_id, item_id, lot_id, qty_milli, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    for (const allocation of allocations) {
      const reservationId = uuidv7()
      insertReservation.run(
        reservationId,
        id,
        input.itemId,
        allocation.lotId,
        allocation.qtyMilli,
        timestamp,
        deviceId
      )
      writeChange('custom_order_reservation', reservationId)
    }
    if (input.advancePaise > 0) {
      const advanceVoucher = nextSeriesNumber('receipt', 'RCPT', input.date, timestamp)
      const paymentId = uuidv7()
      db.prepare(
        `INSERT INTO payment
         (id, party_id, mode, amount_paise, paid_at, ref_no, notes, direction, voucher_no,
          updated_at, device_id, order_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'receipt', ?, ?, ?, ?)`
      ).run(
        paymentId,
        input.partyId,
        input.paymentMode,
        input.advancePaise,
        input.date,
        series.number,
        `Advance for custom order ${series.number}`,
        advanceVoucher.number,
        timestamp,
        deviceId,
        id
      )
      writeChange('payment', paymentId)
    }
    writeChange('custom_order', id)
    return series.number
  })()
  return { id, orderNo }
}

export function cancelCustomOrder(id: string): void {
  requireJewellerProfile()
  const db = getDatabase()
  const order = db
    .prepare('SELECT status FROM custom_order WHERE id = ? AND deleted_at IS NULL')
    .get(id) as { status: string } | undefined
  if (!order) throw new Error('Custom order not found')
  if (order.status !== 'placed') throw new Error('Only placed custom orders can be cancelled')
  db.prepare(`UPDATE custom_order SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(
    now(),
    id
  )
  writeChange('custom_order', id)
}

export function fulfillCustomOrder(
  id: string,
  date: string
): { id: string; number: string; totalPaise: number } {
  requireJewellerProfile()
  const order = getDatabase()
    .prepare(
      `SELECT party_id AS partyId, item_id AS itemId, qty_milli AS qtyMilli,
              rate_paise AS ratePaise, status
       FROM custom_order WHERE id = ? AND deleted_at IS NULL`
    )
    .get(id) as
    | {
        partyId: string
        itemId: string
        qtyMilli: number
        ratePaise: number
        status: string
      }
    | undefined
  if (!order || order.status !== 'placed')
    throw new Error('Custom order is not awaiting fulfillment')
  return createDocument({
    type: 'sale',
    partyId: order.partyId,
    date,
    lines: [
      {
        itemId: order.itemId,
        qtyMilli: order.qtyMilli,
        ratePaise: order.ratePaise,
        discountBp: 0,
        freeQtyMilli: 0
      }
    ],
    paymentPaise: 0,
    paymentMode: 'cash',
    customOrderId: id,
    notes: `Fulfillment of custom order ${id}`
  })
}

export function createRepair(input: RepairInput): { id: string; ticketNo: string } {
  requireJewellerProfile()
  if (input.promisedDate < input.receivedDate) {
    throw new Error('Promised date cannot be before repair receipt')
  }
  if (
    !Number.isSafeInteger(input.weightInMg) ||
    input.weightInMg <= 0 ||
    !Number.isSafeInteger(input.chargePaise) ||
    input.chargePaise < 0 ||
    !Number.isSafeInteger(input.advancePaise) ||
    input.advancePaise < 0 ||
    input.advancePaise > input.chargePaise
  ) {
    throw new Error('Repair weight, charge, or advance is invalid')
  }
  const description = input.description.trim()
  const purity = input.purity.trim().toUpperCase()
  if (!description || !purity) throw new Error('Repair description and purity are required')
  const db = getDatabase()
  const party = db
    .prepare('SELECT kind FROM party WHERE id = ? AND deleted_at IS NULL')
    .get(input.partyId) as { kind: PartyInput['kind'] } | undefined
  if (!party || party.kind === 'supplier') throw new Error('Choose a customer for this repair')

  const id = uuidv7()
  const timestamp = now()
  const ticketNo = db.transaction(() => {
    const series = nextSeriesNumber('repair_job', 'RPR', input.receivedDate, timestamp)
    db.prepare(
      `INSERT INTO repair_job
       (id, ticket_no, party_id, received_date, promised_date, description, metal,
        weight_in_mg, purity, status, charge_paise, notes, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?)`
    ).run(
      id,
      series.number,
      input.partyId,
      input.receivedDate,
      input.promisedDate,
      description,
      input.metal,
      input.weightInMg,
      purity,
      input.chargePaise,
      input.notes?.trim() || null,
      timestamp,
      deviceId
    )
    writeChange('repair_job', id)
    if (input.advancePaise > 0) {
      insertRepairPayment(id, input.receivedDate, input.advancePaise, input.paymentMode, 'Advance')
    }
    return series.number
  })()
  return { id, ticketNo }
}

function insertRepairPayment(
  repairId: string,
  date: string,
  amountPaise: number,
  mode: RepairPaymentInput['mode'],
  notes?: string
): { id: string; ticketNo: string } {
  const db = getDatabase()
  const timestamp = now()
  const paymentId = uuidv7()
  const series = nextSeriesNumber('repair_payment', 'RRC', date, timestamp)
  db.prepare(
    `INSERT INTO repair_payment
     (id, ticket_no, repair_id, paid_date, amount_paise, mode, notes, updated_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    paymentId,
    series.number,
    repairId,
    date,
    amountPaise,
    mode,
    notes?.trim() || null,
    timestamp,
    deviceId
  )
  writeChange('repair_payment', paymentId)
  return { id: paymentId, ticketNo: series.number }
}

export function updateRepair(input: RepairUpdateInput): void {
  requireJewellerProfile()
  if (!Number.isSafeInteger(input.chargePaise) || input.chargePaise < 0) {
    throw new Error('Repair charge must be a non-negative amount')
  }
  const db = getDatabase()
  const repair = db
    .prepare(
      `SELECT status, weight_out_mg AS weightOutMg FROM repair_job
       WHERE id = ? AND deleted_at IS NULL`
    )
    .get(input.id) as
    { status: RepairUpdateInput['status']; weightOutMg: number | null } | undefined
  if (!repair) throw new Error('Repair job not found')
  if (repair.status === 'delivered') throw new Error('Delivered repairs cannot be changed')
  const nextStatus: Record<RepairUpdateInput['status'], RepairUpdateInput['status'][]> = {
    received: ['received', 'with_karigar'],
    with_karigar: ['with_karigar', 'ready'],
    ready: ['ready', 'delivered'],
    delivered: []
  }
  if (!nextStatus[repair.status].includes(input.status)) {
    throw new Error(`Repair cannot move from ${repair.status} to ${input.status}`)
  }
  if (input.status === 'with_karigar' && !input.karigar?.trim()) {
    throw new Error('Enter the karigar name before issuing the repair')
  }
  if (input.status === 'ready' || input.status === 'delivered') {
    const weightOut = input.weightOutMg ?? repair.weightOutMg
    if (!weightOut || !Number.isSafeInteger(weightOut) || weightOut <= 0) {
      throw new Error('Enter the received-back weight before marking the repair ready')
    }
  }
  const paid = db
    .prepare(
      'SELECT COALESCE(SUM(amount_paise), 0) AS amountPaise FROM repair_payment WHERE repair_id = ? AND deleted_at IS NULL'
    )
    .get(input.id) as { amountPaise: number }
  if (input.chargePaise < paid.amountPaise) {
    throw new Error('Repair charge cannot be less than the amount already collected')
  }
  db.prepare(
    `UPDATE repair_job
     SET status = ?, karigar = COALESCE(?, karigar), weight_out_mg = COALESCE(?, weight_out_mg),
         charge_paise = ?, notes = COALESCE(?, notes), updated_at = ?
     WHERE id = ?`
  ).run(
    input.status,
    input.karigar?.trim() || null,
    input.weightOutMg ?? null,
    input.chargePaise,
    input.notes?.trim() || null,
    now(),
    input.id
  )
  writeChange('repair_job', input.id)
}

export function collectRepairPayment(input: RepairPaymentInput): { id: string; ticketNo: string } {
  requireJewellerProfile()
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error('Repair collection must be a positive amount in paise')
  }
  const db = getDatabase()
  const job = db
    .prepare(
      'SELECT charge_paise AS chargePaise FROM repair_job WHERE id = ? AND deleted_at IS NULL'
    )
    .get(input.repairId) as { chargePaise: number } | undefined
  if (!job) throw new Error('Repair job not found')
  const paid = db
    .prepare(
      'SELECT COALESCE(SUM(amount_paise), 0) AS amountPaise FROM repair_payment WHERE repair_id = ? AND deleted_at IS NULL'
    )
    .get(input.repairId) as { amountPaise: number }
  if (input.amountPaise > job.chargePaise - paid.amountPaise) {
    throw new Error('Repair collection exceeds the remaining charge')
  }
  return db.transaction(() =>
    insertRepairPayment(input.repairId, input.date, input.amountPaise, input.mode, input.notes)
  )()
}

export function getJewelleryData(): Record<string, unknown> {
  requireJewellerProfile()
  const db = getDatabase()
  const oldGoldExchanges = db
    .prepare(
      `SELECT exchange.id, exchange.voucher_no AS voucherNo,
              exchange.exchange_date AS date, party.id AS partyId, party.name AS partyName,
              document.doc_no AS documentNumber, exchange.metal,
              exchange.gross_weight_mg AS grossWeightMg,
              exchange.net_weight_mg AS netWeightMg, exchange.purity, exchange.huid,
              exchange.rate_per_g_paise AS ratePerGPaise,
              exchange.deduction_paise AS deductionPaise, exchange.credit_paise AS creditPaise
       FROM old_gold_exchange exchange
       JOIN party ON party.id = exchange.party_id
       JOIN document ON document.id = exchange.document_id
       WHERE exchange.deleted_at IS NULL
       ORDER BY exchange.exchange_date DESC, exchange.rowid DESC LIMIT 100`
    )
    .all()
  const orders = db
    .prepare(
      `SELECT order_row.id, order_row.order_no AS orderNo,
              order_row.created_date AS date, order_row.promised_date AS promisedDate,
              order_row.party_id AS partyId, party.name AS partyName,
              order_row.item_id AS itemId, item.name AS itemName, item.base_unit AS unit,
              order_row.description, order_row.qty_milli AS qtyMilli,
              order_row.rate_paise AS ratePaise,
              order_row.estimated_total_paise AS estimatedTotalPaise, order_row.status,
              order_row.fulfilled_document_id AS fulfilledDocumentId,
              fulfilled.doc_no AS fulfilledDocumentNumber, order_row.notes,
              COALESCE(advance.amount_paise, 0) AS advancePaise,
              COALESCE(reserved.qty_milli, 0) AS reservedMilli
       FROM custom_order order_row
       JOIN party ON party.id = order_row.party_id
       JOIN item ON item.id = order_row.item_id
       LEFT JOIN document fulfilled ON fulfilled.id = order_row.fulfilled_document_id
       LEFT JOIN (
         SELECT order_id, SUM(amount_paise) AS amount_paise
         FROM payment WHERE order_id IS NOT NULL AND deleted_at IS NULL GROUP BY order_id
       ) advance ON advance.order_id = order_row.id
       LEFT JOIN (
         SELECT order_id, SUM(qty_milli) AS qty_milli
         FROM custom_order_reservation WHERE deleted_at IS NULL GROUP BY order_id
       ) reserved ON reserved.order_id = order_row.id
       WHERE order_row.deleted_at IS NULL
       ORDER BY CASE order_row.status WHEN 'placed' THEN 0 ELSE 1 END,
                order_row.promised_date, order_row.rowid DESC LIMIT 200`
    )
    .all()
  const repairs = db
    .prepare(
      `SELECT repair.id, repair.ticket_no AS ticketNo, repair.party_id AS partyId,
              party.name AS partyName, repair.received_date AS receivedDate,
              repair.promised_date AS promisedDate, repair.description, repair.metal,
              repair.weight_in_mg AS weightInMg, repair.weight_out_mg AS weightOutMg,
              repair.purity, repair.karigar, repair.status,
              repair.charge_paise AS chargePaise, repair.notes,
              COALESCE(paid.amount_paise, 0) AS paidPaise,
              repair.charge_paise - COALESCE(paid.amount_paise, 0) AS balancePaise
       FROM repair_job repair
       JOIN party ON party.id = repair.party_id
       LEFT JOIN (
         SELECT repair_id, SUM(amount_paise) AS amount_paise
         FROM repair_payment WHERE deleted_at IS NULL GROUP BY repair_id
       ) paid ON paid.repair_id = repair.id
       WHERE repair.deleted_at IS NULL
       ORDER BY CASE repair.status WHEN 'delivered' THEN 1 ELSE 0 END,
                repair.promised_date, repair.rowid DESC LIMIT 200`
    )
    .all()
  return {
    oldGoldExchanges,
    orders,
    repairs,
    summary: {
      placedOrders: db
        .prepare(
          "SELECT COUNT(*) AS count FROM custom_order WHERE status = 'placed' AND deleted_at IS NULL"
        )
        .get(),
      pendingRepairs: db
        .prepare(
          "SELECT COUNT(*) AS count FROM repair_job WHERE status != 'delivered' AND deleted_at IS NULL"
        )
        .get(),
      overdueRepairs: db
        .prepare(
          "SELECT COUNT(*) AS count FROM repair_job WHERE status != 'delivered' AND promised_date < ? AND deleted_at IS NULL"
        )
        .get(new Date().toISOString().slice(0, 10))
    }
  }
}

export function getRepairSlipDetails(id: string): Record<string, unknown> {
  requireJewellerProfile()
  const repair = getDatabase()
    .prepare(
      `SELECT business.name AS businessName, business.phone AS businessPhone,
              business.address AS businessAddress, business.gstin AS businessGstin,
              repair.ticket_no AS ticketNo, repair.received_date AS receivedDate,
              repair.promised_date AS promisedDate, repair.description, repair.metal,
              repair.weight_in_mg AS weightInMg, repair.weight_out_mg AS weightOutMg,
              repair.purity, repair.karigar, repair.status,
              repair.charge_paise AS chargePaise, repair.notes,
              party.name AS partyName, party.phone AS partyPhone, party.address AS partyAddress,
              COALESCE(paid.amount_paise, 0) AS paidPaise
       FROM repair_job repair
       JOIN business ON business.deleted_at IS NULL
       JOIN party ON party.id = repair.party_id
       LEFT JOIN (
         SELECT repair_id, SUM(amount_paise) AS amount_paise
         FROM repair_payment WHERE deleted_at IS NULL GROUP BY repair_id
       ) paid ON paid.repair_id = repair.id
       WHERE repair.id = ? AND repair.deleted_at IS NULL`
    )
    .get(id) as Record<string, unknown> | undefined
  if (!repair) throw new Error('Repair job not found')
  return repair
}

export function createOperationsPayment(input: OperationsPaymentInput): {
  id: string
  voucherNo: string
} {
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error('Payment amount must be a positive safe integer in paise')
  }
  const db = getDatabase()
  const party = db
    .prepare('SELECT kind FROM party WHERE id = ? AND deleted_at IS NULL')
    .get(input.partyId) as { kind: PartyInput['kind'] } | undefined
  if (!party) throw new Error('Selected party does not exist')
  if (
    (input.direction === 'receipt' && party.kind === 'supplier') ||
    (input.direction === 'payment' && party.kind === 'customer')
  ) {
    throw new Error(`Selected party is not valid for a ${input.direction}`)
  }
  if (input.documentId) {
    const document = db
      .prepare(
        `SELECT doc_type AS type, party_id AS partyId, grand_total_paise AS totalPaise
         FROM document WHERE id = ? AND status = 'final' AND deleted_at IS NULL`
      )
      .get(input.documentId) as
      { type: string; partyId: string | null; totalPaise: number } | undefined
    const expectedType = input.direction === 'receipt' ? 'sale' : 'purchase'
    if (!document || document.type !== expectedType || document.partyId !== input.partyId) {
      throw new Error('The selected bill does not belong to this party and payment type')
    }
    const paid = db
      .prepare(
        'SELECT COALESCE(SUM(amount_paise), 0) AS amountPaise FROM payment WHERE document_id = ? AND deleted_at IS NULL'
      )
      .get(input.documentId) as { amountPaise: number }
    if (input.amountPaise > document.totalPaise - paid.amountPaise) {
      throw new Error('Payment exceeds the remaining bill balance')
    }
  }

  const id = uuidv7()
  const timestamp = now()
  const prefix = input.direction === 'receipt' ? 'RCPT' : 'PAY'
  const voucherNo = db.transaction(() => {
    const series = nextSeriesNumber(input.direction, prefix, input.date, timestamp)
    db.prepare(
      `INSERT INTO payment
       (id, party_id, document_id, mode, amount_paise, paid_at, ref_no, notes,
        direction, voucher_no, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.partyId,
      input.documentId ?? null,
      input.mode,
      input.amountPaise,
      input.date,
      input.reference?.trim() || null,
      input.notes?.trim() || null,
      input.direction,
      series.number,
      timestamp,
      deviceId
    )
    writeChange('payment', id)
    return series.number
  })()
  return { id, voucherNo }
}

export function createExpense(input: ExpenseInput): { id: string; voucherNo: string } {
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error('Expense amount must be a positive safe integer in paise')
  }
  const category = input.category.trim()
  if (!category) throw new Error('Enter an expense category')
  const db = getDatabase()
  const id = uuidv7()
  const timestamp = now()
  const voucherNo = db.transaction(() => {
    const series = nextSeriesNumber('expense', 'EXP', input.date, timestamp)
    db.prepare(
      `INSERT INTO expense
       (id, voucher_no, expense_date, category, amount_paise, mode, notes, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      series.number,
      input.date,
      category,
      input.amountPaise,
      input.mode,
      input.notes?.trim() || null,
      timestamp,
      deviceId
    )
    writeChange('expense', id)
    return series.number
  })()
  return { id, voucherNo }
}

export function createReturn(input: ReturnInput): {
  id: string
  number: string
  totalPaise: number
} {
  if (input.lines.length === 0) throw new Error('Select at least one item to return')
  const db = getDatabase()
  const source = db
    .prepare(
      `SELECT doc_type AS type, doc_no AS number, doc_date AS date, party_id AS partyId,
              place_of_supply AS placeOfSupply, is_igst AS isIgst
       FROM document WHERE id = ? AND status = 'final' AND deleted_at IS NULL`
    )
    .get(input.sourceDocumentId) as
    | {
        type: 'sale' | 'purchase'
        number: string
        date: string
        partyId: string | null
        placeOfSupply: string | null
        isIgst: number
      }
    | undefined
  if (!source || (source.type !== 'sale' && source.type !== 'purchase')) {
    throw new Error('Choose a finalized sale or purchase document')
  }
  const returnType = source.type === 'sale' ? 'sale_return' : 'purchase_return'
  const sourceLines = input.lines.map((returnLine) => {
    if (!Number.isSafeInteger(returnLine.qtyMilli) || returnLine.qtyMilli <= 0) {
      throw new Error('Return quantity must be a positive integer in milli-units')
    }
    const line = db
      .prepare(
        `SELECT id, item_id AS itemId, lot_id AS lotId, description, hsn, qty_milli AS qtyMilli,
                unit, rate_paise AS ratePaise, discount_bp AS discountBp,
                discount_paise AS discountPaise, taxable_paise AS taxablePaise,
                tax_rate_bp AS taxRateBp, cgst_paise AS cgstPaise, sgst_paise AS sgstPaise,
                igst_paise AS igstPaise, cess_paise AS cessPaise
         FROM document_line WHERE id = ? AND document_id = ? AND deleted_at IS NULL`
      )
      .get(returnLine.sourceLineId, input.sourceDocumentId) as
      | {
          id: string
          itemId: string
          lotId: string | null
          description: string
          hsn: string | null
          qtyMilli: number
          unit: string
          ratePaise: number
          discountBp: number
          discountPaise: number
          taxablePaise: number
          taxRateBp: number
          cgstPaise: number
          sgstPaise: number
          igstPaise: number
          cessPaise: number
        }
      | undefined
    if (!line) throw new Error('A selected item is not on the original document')
    const returned = db
      .prepare(
        `SELECT COALESCE(SUM(qty_milli), 0) AS quantityMilli,
                COALESCE(SUM(discount_paise), 0) AS discountPaise,
                COALESCE(SUM(taxable_paise), 0) AS taxablePaise,
                COALESCE(SUM(cgst_paise), 0) AS cgstPaise,
                COALESCE(SUM(sgst_paise), 0) AS sgstPaise,
                COALESCE(SUM(igst_paise), 0) AS igstPaise,
                COALESCE(SUM(cess_paise), 0) AS cessPaise
         FROM document_line WHERE source_line_id = ? AND deleted_at IS NULL`
      )
      .get(line.id) as {
      quantityMilli: number
      discountPaise: number
      taxablePaise: number
      cgstPaise: number
      sgstPaise: number
      igstPaise: number
      cessPaise: number
    }
    if (returnLine.qtyMilli > line.qtyMilli - returned.quantityMilli) {
      throw new Error(`Return quantity exceeds the remaining quantity for ${line.description}`)
    }
    const cumulativeQuantity = returned.quantityMilli + returnLine.qtyMilli
    const share = (amount: number, alreadyReturned: number): number =>
      proportionalAmount(amount, cumulativeQuantity, line.qtyMilli) - alreadyReturned
    return {
      ...returnLine,
      line,
      subtotalPaise:
        proportionalAmount(
          multiplyMilliByPaise(line.qtyMilli, line.ratePaise),
          cumulativeQuantity,
          line.qtyMilli
        ) -
        proportionalAmount(
          multiplyMilliByPaise(line.qtyMilli, line.ratePaise),
          returned.quantityMilli,
          line.qtyMilli
        ),
      discountPaise: share(line.discountPaise, returned.discountPaise),
      taxablePaise: share(line.taxablePaise, returned.taxablePaise),
      cgstPaise: share(line.cgstPaise, returned.cgstPaise),
      sgstPaise: share(line.sgstPaise, returned.sgstPaise),
      igstPaise: share(line.igstPaise, returned.igstPaise),
      cessPaise: share(line.cessPaise, returned.cessPaise)
    }
  })
  if (new Set(sourceLines.map((line) => line.sourceLineId)).size !== sourceLines.length) {
    throw new Error('Add each original invoice line only once')
  }

  const docId = uuidv7()
  const timestamp = now()
  const prefix = source.type === 'sale' ? 'CN' : 'DN'
  const totals = {
    subtotalPaise: sumSafePaise(sourceLines.map((line) => line.subtotalPaise)),
    discountPaise: sumSafePaise(sourceLines.map((line) => line.discountPaise)),
    taxablePaise: sumSafePaise(sourceLines.map((line) => line.taxablePaise)),
    cgstPaise: sumSafePaise(sourceLines.map((line) => line.cgstPaise)),
    sgstPaise: sumSafePaise(sourceLines.map((line) => line.sgstPaise)),
    igstPaise: sumSafePaise(sourceLines.map((line) => line.igstPaise)),
    cessPaise: sumSafePaise(sourceLines.map((line) => line.cessPaise))
  }
  const grandTotalPaise = sumSafePaise([
    totals.taxablePaise,
    totals.cgstPaise,
    totals.sgstPaise,
    totals.igstPaise,
    totals.cessPaise
  ])
  const result = db.transaction(() => {
    const series = nextSeriesNumber(returnType, prefix, input.date, timestamp)
    db.prepare(
      `INSERT INTO document
       (id, doc_type, series_id, doc_no, doc_date, party_id, place_of_supply, is_igst, status,
        subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise,
        cess_paise, grand_total_paise, ref_doc_id, notes, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'final', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      returnType,
      series.seriesId,
      series.number,
      input.date,
      source.partyId,
      source.placeOfSupply,
      source.isIgst,
      totals.subtotalPaise,
      totals.discountPaise,
      totals.taxablePaise,
      totals.cgstPaise,
      totals.sgstPaise,
      totals.igstPaise,
      totals.cessPaise,
      grandTotalPaise,
      input.sourceDocumentId,
      input.notes?.trim() || `Return against ${source.number}`,
      timestamp,
      deviceId
    )
    writeChange('document', docId)
    const insertLine = db.prepare(
      `INSERT INTO document_line
       (id, document_id, line_no, item_id, description, hsn, qty_milli, unit, rate_paise,
        discount_bp, discount_paise, taxable_paise, tax_rate_bp, cgst_paise, sgst_paise,
        igst_paise, cess_paise, line_total_paise, source_line_id, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertMovement = db.prepare(
      `INSERT INTO stock_movement
       (id, item_id, lot_id, qty_milli, movement_type, doc_id, doc_line_id, moved_at, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    sourceLines.forEach((returnLine, index) => {
      const lineId = uuidv7()
      const lineTotalPaise = sumSafePaise([
        returnLine.taxablePaise,
        returnLine.cgstPaise,
        returnLine.sgstPaise,
        returnLine.igstPaise,
        returnLine.cessPaise
      ])
      insertLine.run(
        lineId,
        docId,
        index + 1,
        returnLine.line.itemId,
        returnLine.line.description,
        returnLine.line.hsn,
        returnLine.qtyMilli,
        returnLine.line.unit,
        returnLine.line.ratePaise,
        returnLine.line.discountBp,
        returnLine.discountPaise,
        returnLine.taxablePaise,
        returnLine.line.taxRateBp,
        returnLine.cgstPaise,
        returnLine.sgstPaise,
        returnLine.igstPaise,
        returnLine.cessPaise,
        lineTotalPaise,
        returnLine.sourceLineId,
        timestamp,
        deviceId
      )
      writeChange('document_line', lineId)

      const movementAllocations = allocateReturnLots(
        returnLine.sourceLineId,
        returnLine.qtyMilli,
        source.type
      )
      for (const allocation of movementAllocations) {
        if (source.type === 'purchase') {
          const currentStock = db
            .prepare(
              `SELECT COALESCE(SUM(movement.qty_milli), 0) - COALESCE((
                 SELECT SUM(reservation.qty_milli)
                 FROM custom_order_reservation reservation
                 JOIN custom_order order_row ON order_row.id = reservation.order_id
                 WHERE reservation.item_id = movement.item_id
                   AND ((reservation.lot_id = ?) OR (reservation.lot_id IS NULL AND ? IS NULL))
                   AND reservation.deleted_at IS NULL AND order_row.status = 'placed'
                   AND order_row.deleted_at IS NULL
               ), 0) AS quantityMilli
               FROM stock_movement movement
               WHERE movement.item_id = ? AND movement.deleted_at IS NULL
                 AND ((movement.lot_id = ?) OR (movement.lot_id IS NULL AND ? IS NULL))`
            )
            .get(
              allocation.lotId,
              allocation.lotId,
              returnLine.line.itemId,
              allocation.lotId,
              allocation.lotId
            ) as {
            quantityMilli: number
          }
          if (currentStock.quantityMilli < allocation.qtyMilli) {
            throw new Error(
              `Insufficient stock to return ${returnLine.line.description} to supplier`
            )
          }
        }
        const movementId = uuidv7()
        insertMovement.run(
          movementId,
          returnLine.line.itemId,
          allocation.lotId,
          source.type === 'sale' ? allocation.qtyMilli : -allocation.qtyMilli,
          returnType,
          docId,
          lineId,
          input.date,
          timestamp,
          deviceId
        )
        writeChange('stock_movement', movementId)
      }
    })
    return { id: docId, number: series.number, totalPaise: grandTotalPaise }
  })()
  return result
}

function allocateReturnLots(
  sourceLineId: string,
  quantityMilli: number,
  sourceType: 'sale' | 'purchase'
): { lotId: string | null; qtyMilli: number }[] {
  const db = getDatabase()
  const returnType = sourceType === 'sale' ? 'sale_return' : 'purchase_return'
  const sold = db
    .prepare(
      `SELECT lot_id AS lotId, SUM(ABS(qty_milli)) AS quantityMilli, MIN(rowid) AS firstMovement
       FROM stock_movement WHERE doc_line_id = ? AND movement_type = ? AND deleted_at IS NULL
       GROUP BY lot_id ORDER BY firstMovement`
    )
    .all(sourceLineId, sourceType) as { lotId: string | null; quantityMilli: number }[]
  const returned = db
    .prepare(
      `SELECT m.lot_id AS lotId, SUM(ABS(m.qty_milli)) AS quantityMilli
       FROM stock_movement m JOIN document_line dl ON dl.id = m.doc_line_id
       WHERE dl.source_line_id = ? AND m.movement_type = ? AND m.deleted_at IS NULL
       GROUP BY m.lot_id`
    )
    .all(sourceLineId, returnType) as { lotId: string | null; quantityMilli: number }[]
  const returnedByLot = new Map(returned.map((entry) => [entry.lotId, entry.quantityMilli]))
  const allocations: { lotId: string | null; qtyMilli: number }[] = []
  let remaining = quantityMilli
  for (const lot of sold) {
    const available = lot.quantityMilli - (returnedByLot.get(lot.lotId) ?? 0)
    if (available <= 0) continue
    const allocated = Math.min(available, remaining)
    allocations.push({ lotId: lot.lotId, qtyMilli: allocated })
    remaining -= allocated
    if (remaining === 0) break
  }
  if (remaining > 0) throw new Error('Return quantity exceeds the original sold stock')
  return allocations
}

export function listDocuments(): Record<string, unknown>[] {
  const rows = getDatabase()
    .prepare(
      `SELECT d.id, d.doc_type AS type, d.doc_no AS number, d.doc_date AS date,
              d.status, d.grand_total_paise AS totalPaise, p.name AS partyName,
              d.party_id AS partyId,
              d.grand_total_paise - COALESCE(paid.amount_paise, 0) AS balancePaise,
              CASE WHEN d.status = 'final' AND d.doc_type IN ('sale', 'purchase')
                AND NOT EXISTS (
                  SELECT 1 FROM payment pay WHERE pay.document_id = d.id AND pay.deleted_at IS NULL
                )
                AND NOT EXISTS (
                  SELECT 1 FROM document related
                  WHERE related.ref_doc_id = d.id AND related.deleted_at IS NULL
                )
                AND NOT EXISTS (
                  SELECT 1 FROM old_gold_exchange exchange
                  WHERE exchange.document_id = d.id AND exchange.deleted_at IS NULL
                )
                AND NOT EXISTS (
                  SELECT 1 FROM custom_order order_row
                  WHERE order_row.fulfilled_document_id = d.id AND order_row.deleted_at IS NULL
                )
              THEN 1 ELSE 0 END AS canEdit
       FROM document d LEFT JOIN party p ON p.id = d.party_id
       LEFT JOIN (
         SELECT document_id, SUM(amount_paise) AS amount_paise
         FROM payment WHERE deleted_at IS NULL GROUP BY document_id
       ) paid ON paid.document_id = d.id
       WHERE d.deleted_at IS NULL ORDER BY d.doc_date DESC, d.rowid DESC LIMIT 100`
    )
    .all() as Record<string, unknown>[]
  return rows.map((row) => ({ ...row, canEdit: Boolean(row.canEdit) }))
}

export interface DocumentEditInput {
  id: string
  expectedVersion: number
  date: string
  partyId: string | null
  lines: DocumentLineInput[]
  notes?: string
  reason: string
}

export interface StockAdjustmentInput {
  itemId: string
  date: string
  direction: 'increase' | 'decrease'
  quantityMilli: number
  lotId?: string
  lotNo?: string
  expiryDate?: string
  reason: string
}

interface EditActor {
  userId: string
  name: string
}

function assertEditableDocument(id: string): {
  id: string
  type: 'sale' | 'purchase'
  date: string
  partyId: string | null
  notes: string | null
  version: number
} {
  const document = getDatabase()
    .prepare(
      `SELECT d.id, d.doc_type AS type, d.status, d.doc_date AS date, d.party_id AS partyId,
              d.notes, d.version,
              EXISTS (SELECT 1 FROM payment p WHERE p.document_id = d.id AND p.deleted_at IS NULL)
                AS hasPayments,
              EXISTS (SELECT 1 FROM document related
                WHERE related.ref_doc_id = d.id AND related.deleted_at IS NULL) AS hasReturns,
              EXISTS (SELECT 1 FROM old_gold_exchange e
                WHERE e.document_id = d.id AND e.deleted_at IS NULL) AS hasExchange,
              EXISTS (SELECT 1 FROM custom_order o
                WHERE o.fulfilled_document_id = d.id AND o.deleted_at IS NULL) AS hasOrder
       FROM document d
       WHERE d.id = ? AND d.deleted_at IS NULL`
    )
    .get(id) as
    | {
        id: string
        type: string
        status: string
        date: string
        partyId: string | null
        notes: string | null
        version: number
        hasPayments: number
        hasReturns: number
        hasExchange: number
        hasOrder: number
      }
    | undefined
  if (!document) throw new Error('Document not found')
  if (document.status !== 'final') throw new Error('Only finalized bills can be edited')
  if (document.type !== 'sale' && document.type !== 'purchase') {
    throw new Error('Only finalized sales and purchases can be edited')
  }
  if (document.hasPayments) {
    throw new Error('This bill has linked payments; edit is blocked to protect payment history')
  }
  if (document.hasReturns) {
    throw new Error('This bill has linked return notes; edit is blocked to protect return history')
  }
  if (document.hasExchange) {
    throw new Error('Bills with old-gold exchange credits cannot be edited')
  }
  if (document.hasOrder) {
    throw new Error('Custom-order invoices cannot be edited')
  }
  return {
    id: document.id,
    type: document.type,
    date: document.date,
    partyId: document.partyId,
    notes: document.notes,
    version: document.version
  }
}

function documentAuditSnapshot(id: string): Record<string, unknown> {
  const db = getDatabase()
  const document = db
    .prepare(
      `SELECT doc_no AS number, doc_type AS type, doc_date AS date, party_id AS partyId,
              place_of_supply AS placeOfSupply, notes, subtotal_paise AS subtotalPaise,
              discount_paise AS discountPaise, taxable_paise AS taxablePaise,
              cgst_paise AS cgstPaise, sgst_paise AS sgstPaise, igst_paise AS igstPaise,
              cess_paise AS cessPaise, grand_total_paise AS totalPaise, version
       FROM document WHERE id = ?`
    )
    .get(id)
  const lines = db
    .prepare(
      `SELECT id, line_no AS lineNo, item_id AS itemId, lot_id AS lotId,
              description, hsn, qty_milli AS quantityMilli, unit,
              free_qty_milli AS freeQuantityMilli, rate_paise AS ratePaise,
              discount_bp AS discountBp, discount_paise AS discountPaise,
              taxable_paise AS taxablePaise, tax_rate_bp AS taxRateBp,
              cgst_paise AS cgstPaise, sgst_paise AS sgstPaise,
              igst_paise AS igstPaise, cess_paise AS cessPaise,
              line_total_paise AS totalPaise
       FROM document_line WHERE document_id = ? AND deleted_at IS NULL ORDER BY line_no`
    )
    .all(id)
  return { document, lines }
}

export function getDocumentForEdit(id: string): Record<string, unknown> {
  const db = getDatabase()
  const document = assertEditableDocument(id)
  const lines = db
    .prepare(
      `SELECT dl.item_id AS itemId, dl.qty_milli AS qtyMilli,
              dl.rate_paise AS ratePaise, dl.discount_bp AS discountBp,
              dl.free_qty_milli AS freeQtyMilli, lot.lot_no AS lotNo,
              lot.expiry_date AS expiryDate
       FROM document_line dl
       LEFT JOIN stock_lot lot ON lot.id = dl.lot_id
       WHERE dl.document_id = ? AND dl.deleted_at IS NULL ORDER BY dl.line_no`
    )
    .all(id) as {
    itemId: string
    qtyMilli: number
    ratePaise: number
    discountBp: number
    freeQtyMilli: number
    lotNo: string | null
    expiryDate: string | null
  }[]
  return {
    ...document,
    lines: lines.map(({ lotNo, expiryDate, ...line }) => ({
      ...line,
      ...(lotNo ? { lotNo } : {}),
      ...(expiryDate ? { expiryDate } : {})
    }))
  }
}

export function getDocumentEditHistory(id: string): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT actor_name AS actorName, reason, edited_at AS editedAt,
              before_json AS beforeJson, after_json AS afterJson
       FROM document_edit_audit WHERE document_id = ? ORDER BY edited_at DESC`
    )
    .all(id) as Record<string, unknown>[]
}

export function updateDocument(
  input: DocumentEditInput,
  actor: EditActor
): {
  id: string
  totalPaise: number
} {
  if (!input.lines.length || input.lines.length > 100) {
    throw new Error('A bill must contain between 1 and 100 lines')
  }
  if (!input.reason.trim()) throw new Error('Enter a reason for this bill edit')
  const db = getDatabase()
  const timestamp = now()

  const result = db.transaction(() => {
    const document = assertEditableDocument(input.id)
    if (document.version !== input.expectedVersion) {
      throw new Error('This bill changed after it was opened. Reload it before editing again')
    }
    const business = db
      .prepare(
        `SELECT state_code AS stateCode, is_composition AS isComposition
         FROM business WHERE deleted_at IS NULL LIMIT 1`
      )
      .get() as { stateCode: string; isComposition: number } | undefined
    if (!business) throw new Error('Complete business setup before editing bills')
    const party = input.partyId
      ? (db
          .prepare(
            'SELECT state_code AS stateCode, kind FROM party WHERE id = ? AND deleted_at IS NULL'
          )
          .get(input.partyId) as { stateCode: string | null; kind: PartyInput['kind'] } | undefined)
      : undefined
    if (input.partyId && !party) throw new Error('Selected party does not exist')
    if (
      party &&
      ((document.type === 'sale' && party.kind === 'supplier') ||
        (document.type === 'purchase' && party.kind === 'customer'))
    ) {
      throw new Error(`Selected party is not valid for a ${document.type}`)
    }
    const placeOfSupply = party?.stateCode ?? business.stateCode
    const preparedLines = input.lines.map((line) => {
      if (
        !Number.isSafeInteger(line.qtyMilli) ||
        line.qtyMilli <= 0 ||
        !Number.isSafeInteger(line.freeQtyMilli) ||
        line.freeQtyMilli < 0 ||
        !Number.isSafeInteger(line.ratePaise) ||
        line.ratePaise < 0 ||
        !Number.isSafeInteger(line.discountBp) ||
        line.discountBp < 0 ||
        line.discountBp > 10000
      ) {
        throw new Error('Bill line quantity, price, free quantity, or discount is invalid')
      }
      const item = db
        .prepare(
          `SELECT i.id, i.name, i.hsn, i.base_unit, i.tracking_mode, i.pricing_model,
                  i.sale_price_paise, i.purchase_price_paise,
                  COALESCE(t.rate_bp, 0) AS rate_bp, COALESCE(t.cess_bp, 0) AS cess_bp,
                  j.metal, j.gross_weight_mg, j.net_weight_mg, j.purity, j.huid,
                  j.making_type, j.making_value, j.wastage_bp, j.stone_charges_paise
           FROM item i LEFT JOIN tax_rate t ON t.id = i.tax_rate_id
           LEFT JOIN jewellery_item j ON j.item_id = i.id
           WHERE i.id = ? AND i.deleted_at IS NULL AND i.is_active = 1`
        )
        .get(line.itemId) as
        | {
            id: string
            name: string
            hsn: string | null
            base_unit: string
            tracking_mode: string
            pricing_model: 'standard' | 'weight_based'
            sale_price_paise: number
            purchase_price_paise: number
            rate_bp: number
            cess_bp: number
            metal: 'gold' | 'silver' | null
            gross_weight_mg: number | null
            net_weight_mg: number | null
            purity: string | null
            huid: string | null
            making_type: JewelleryItemInput['makingType'] | null
            making_value: number | null
            wastage_bp: number | null
            stone_charges_paise: number | null
          }
        | undefined
      if (!item) throw new Error('An item on this bill is no longer available')
      if (document.type === 'sale' && item.pricing_model === 'weight_based') {
        if (
          !item.metal ||
          !item.net_weight_mg ||
          !item.making_type ||
          item.making_value === null ||
          item.wastage_bp === null ||
          item.stone_charges_paise === null
        ) {
          throw new Error(`${item.name} is missing its jewellery pricing details`)
        }
        const metalRate = db
          .prepare(
            `SELECT rate_per_g_paise AS ratePerGPaise FROM metal_rate
             WHERE metal = ? AND purity = ? AND rate_date <= ? AND deleted_at IS NULL
             ORDER BY rate_date DESC LIMIT 1`
          )
          .get(item.metal, item.purity, input.date) as { ratePerGPaise: number } | undefined
        if (!metalRate) {
          throw new Error(`Set a ${item.metal} ${item.purity} rate before editing ${item.name}`)
        }
        const pricing = calculatePrice({
          pricingModel: 'weight_based',
          qtyMilli: line.qtyMilli,
          salePricePaise: item.sale_price_paise,
          discountBp: line.discountBp,
          netWeightMg: item.net_weight_mg,
          metalRatePaise: metalRate.ratePerGPaise,
          makingType: item.making_type,
          makingValue: item.making_value,
          wastageBp: item.wastage_bp,
          stoneChargesPaise: item.stone_charges_paise
        })
        return {
          ...line,
          item,
          gross: pricing.taxablePaise + pricing.calc.discountPaise,
          discountPaise: pricing.calc.discountPaise,
          taxablePaise: pricing.taxablePaise,
          calc: { ...pricing.calc, metalRatePaise: metalRate.ratePerGPaise },
          attrs: {
            metal: item.metal,
            purity: item.purity,
            huid: item.huid,
            grossWeightMg: item.gross_weight_mg,
            netWeightMg: item.net_weight_mg
          }
        }
      }
      const gross = multiplyMilliByPaise(line.qtyMilli, line.ratePaise)
      const discountPaise = Number((BigInt(gross) * BigInt(line.discountBp) + 5000n) / 10000n)
      return {
        ...line,
        item,
        gross,
        discountPaise,
        taxablePaise: gross - discountPaise,
        calc: { grossPaise: gross, discountPaise },
        attrs: {}
      }
    })
    const tax = computeTax(
      preparedLines.map(({ item, taxablePaise }) => ({
        taxablePaise,
        rateBp: item.rate_bp,
        cessBp: item.cess_bp
      })),
      business.stateCode,
      placeOfSupply,
      Boolean(business.isComposition)
    )
    const subtotalPaise = sumSafePaise(preparedLines.map((line) => line.gross))
    const discountPaise = sumSafePaise(preparedLines.map((line) => line.discountPaise))
    const before = documentAuditSnapshot(input.id)
    const oldLines = db
      .prepare(
        `SELECT id, line_no AS lineNo, item_id AS itemId, lot_id AS lotId,
                qty_milli AS qtyMilli, free_qty_milli AS freeQtyMilli
         FROM document_line WHERE document_id = ? AND deleted_at IS NULL ORDER BY line_no`
      )
      .all(input.id) as {
      id: string
      lineNo: number
      itemId: string
      lotId: string | null
      qtyMilli: number
      freeQtyMilli: number
    }[]
    if (document.type === 'purchase') {
      const getAvailable = db.prepare(
        `SELECT COALESCE(SUM(m.qty_milli), 0) - COALESCE((
           SELECT SUM(r.qty_milli) FROM custom_order_reservation r
           JOIN custom_order o ON o.id = r.order_id
           WHERE r.item_id = ? AND r.lot_id IS ?
             AND r.deleted_at IS NULL AND o.status = 'placed' AND o.deleted_at IS NULL
         ), 0) AS available
         FROM stock_movement m
         WHERE m.item_id = ? AND m.lot_id IS ? AND m.deleted_at IS NULL`
      )
      for (const [index, oldLine] of oldLines.entries()) {
        const available = (
          getAvailable.get(oldLine.itemId, oldLine.lotId, oldLine.itemId, oldLine.lotId) as {
            available: number
          }
        ).available
        const oldQuantity = oldLine.qtyMilli + oldLine.freeQtyMilli
        const nextLine = preparedLines[index]
        const sameStockBucket = nextLine?.itemId === oldLine.itemId
        const nextQuantity = sameStockBucket ? nextLine.qtyMilli + nextLine.freeQtyMilli : 0
        if (available - oldQuantity + nextQuantity < 0) {
          throw new Error(
            'This purchase stock has already been used or reserved; its quantity or item cannot be reduced'
          )
        }
      }
    }
    const oldMovements = db
      .prepare('SELECT id FROM stock_movement WHERE doc_id = ? AND deleted_at IS NULL')
      .all(input.id) as { id: string }[]
    for (const movement of oldMovements) {
      db.prepare(
        `UPDATE stock_movement SET deleted_at = ?, updated_at = ?, version = version + 1
         WHERE id = ?`
      ).run(timestamp, timestamp, movement.id)
      writeChange('stock_movement', movement.id, 'delete')
    }

    const maxLineNo = (
      db
        .prepare(
          'SELECT COALESCE(MAX(line_no), 0) AS lineNo FROM document_line WHERE document_id = ?'
        )
        .get(input.id) as { lineNo: number }
    ).lineNo
    const updateLine = db.prepare(
      `UPDATE document_line
       SET item_id = ?, lot_id = ?, description = ?, hsn = ?, qty_milli = ?, unit = ?,
           unit_factor_milli = 1000, free_qty_milli = ?, rate_paise = ?, discount_bp = ?,
           discount_paise = ?, taxable_paise = ?, tax_rate_bp = ?, cgst_paise = ?,
           sgst_paise = ?, igst_paise = ?, cess_paise = ?, line_total_paise = ?,
           source_line_id = NULL, calc = ?, attrs = ?, updated_at = ?, version = version + 1
       WHERE id = ?`
    )
    const insertLine = db.prepare(
      `INSERT INTO document_line
       (id, document_id, line_no, item_id, lot_id, description, hsn, qty_milli, unit,
        unit_factor_milli, free_qty_milli, rate_paise, discount_bp, discount_paise,
        taxable_paise, tax_rate_bp, cgst_paise, sgst_paise, igst_paise, cess_paise,
        line_total_paise, calc, attrs, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertMovement = db.prepare(
      `INSERT INTO stock_movement
       (id, item_id, lot_id, qty_milli, movement_type, doc_id, doc_line_id, moved_at, updated_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    preparedLines.forEach((line, index) => {
      const lineTax = tax.lines[index]
      const lineId = oldLines[index]?.id ?? uuidv7()
      const oldLine = oldLines[index]
      const lotId =
        document.type === 'purchase'
          ? oldLine?.itemId === line.itemId && oldLine.lotId
            ? oldLine.lotId
            : createLot(line.itemId, line, line.item, timestamp)
          : null
      if (lotId && oldLine?.lotId === lotId) {
        db.prepare(
          `UPDATE stock_lot SET lot_no = ?, expiry_date = ?, updated_at = ?, version = version + 1
           WHERE id = ?`
        ).run(line.lotNo?.trim() || null, line.expiryDate ?? null, timestamp, lotId)
        writeChange('stock_lot', lotId)
      }
      const lineValues = [
        line.itemId,
        lotId,
        line.item.name,
        line.item.hsn,
        line.qtyMilli,
        line.item.base_unit,
        line.freeQtyMilli,
        line.ratePaise,
        line.discountBp,
        line.discountPaise,
        lineTax.taxablePaise,
        line.item.rate_bp,
        lineTax.cgstPaise,
        lineTax.sgstPaise,
        lineTax.igstPaise,
        lineTax.cessPaise,
        lineTax.totalPaise,
        JSON.stringify(line.calc),
        JSON.stringify(line.attrs),
        timestamp
      ]
      if (oldLines[index]) {
        updateLine.run(...lineValues, lineId)
      } else {
        insertLine.run(
          lineId,
          input.id,
          maxLineNo + index - oldLines.length + 1,
          ...lineValues,
          deviceId
        )
      }
      writeChange('document_line', lineId)

      const stockQtyMilli = line.qtyMilli + line.freeQtyMilli
      if (!Number.isSafeInteger(stockQtyMilli)) throw new Error('Line quantity is too large')
      const allocations =
        document.type === 'sale'
          ? allocateSaleLots(
              line.itemId,
              stockQtyMilli,
              line.item.tracking_mode !== 'none',
              input.date
            )
          : [
              {
                lotId,
                qtyMilli: stockQtyMilli
              }
            ]
      for (const allocation of allocations) {
        const movementId = uuidv7()
        insertMovement.run(
          movementId,
          line.itemId,
          allocation.lotId,
          document.type === 'sale' ? -allocation.qtyMilli : allocation.qtyMilli,
          document.type,
          input.id,
          lineId,
          input.date,
          timestamp,
          deviceId
        )
        writeChange('stock_movement', movementId)
      }
    })
    for (const oldLine of oldLines.slice(preparedLines.length)) {
      db.prepare(
        `UPDATE document_line SET deleted_at = ?, updated_at = ?, version = version + 1
         WHERE id = ?`
      ).run(timestamp, timestamp, oldLine.id)
      writeChange('document_line', oldLine.id, 'delete')
    }
    db.prepare(
      `UPDATE document
       SET doc_date = ?, party_id = ?, place_of_supply = ?, is_igst = ?, notes = ?,
           subtotal_paise = ?, discount_paise = ?, taxable_paise = ?, cgst_paise = ?,
           sgst_paise = ?, igst_paise = ?, cess_paise = ?, grand_total_paise = ?,
           updated_at = ?, version = version + 1
       WHERE id = ?`
    ).run(
      input.date,
      input.partyId,
      placeOfSupply,
      Number(business.stateCode !== placeOfSupply),
      input.notes?.trim() || null,
      subtotalPaise,
      discountPaise,
      tax.taxablePaise,
      tax.cgstPaise,
      tax.sgstPaise,
      tax.igstPaise,
      tax.cessPaise,
      tax.grandTotalPaise,
      timestamp,
      input.id
    )
    writeChange('document', input.id)
    const auditId = uuidv7()
    const after = documentAuditSnapshot(input.id)
    db.prepare(
      `INSERT INTO document_edit_audit
       (id, document_id, actor_user_id, actor_name, reason, before_json, after_json, edited_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      auditId,
      input.id,
      actor.userId,
      actor.name,
      input.reason.trim(),
      JSON.stringify(before),
      JSON.stringify(after),
      timestamp,
      deviceId
    )
    writeChange('document_edit_audit', auditId)
    return { id: input.id, totalPaise: tax.grandTotalPaise }
  })
  return result()
}

export function createStockAdjustment(
  input: StockAdjustmentInput,
  actor: EditActor
): {
  id: string
} {
  if (!Number.isSafeInteger(input.quantityMilli) || input.quantityMilli <= 0) {
    throw new Error('Adjustment quantity must be a positive safe integer')
  }
  const reason = input.reason.trim()
  if (!reason) throw new Error('Enter a reason for this stock adjustment')
  const db = getDatabase()
  const timestamp = now()
  const item = db
    .prepare(
      `SELECT id, tracking_mode AS trackingMode, purchase_price_paise AS purchasePricePaise,
              j.gross_weight_mg AS grossWeightMg, j.net_weight_mg AS netWeightMg,
              j.metal, j.purity, j.huid
       FROM item i LEFT JOIN jewellery_item j ON j.item_id = i.id
       WHERE i.id = ? AND i.deleted_at IS NULL AND i.is_active = 1`
    )
    .get(input.itemId) as
    | {
        id: string
        trackingMode: string
        purchasePricePaise: number
        grossWeightMg: number | null
        netWeightMg: number | null
        metal: string | null
        purity: string | null
        huid: string | null
      }
    | undefined
  if (!item) throw new Error('The selected item is no longer available')
  const tracked = item.trackingMode !== 'none'
  if (tracked && input.direction === 'increase' && !input.lotNo?.trim()) {
    throw new Error('A lot or batch number is required for tracked stock')
  }
  if (tracked && input.direction === 'decrease' && !input.lotId) {
    throw new Error('Select a stock lot to decrease')
  }
  if (!tracked && input.lotId) throw new Error('This item does not use lot tracking')
  if (input.direction === 'increase' && input.lotId) {
    throw new Error('Choose a new lot number when increasing tracked stock')
  }
  let lotId = input.lotId ?? null
  if (tracked && input.direction === 'decrease') {
    const lot = db
      .prepare(
        `SELECT l.id,
                COALESCE(SUM(m.qty_milli), 0) - COALESCE((
                  SELECT SUM(r.qty_milli) FROM custom_order_reservation r
                  JOIN custom_order o ON o.id = r.order_id
                  WHERE r.lot_id = l.id AND r.deleted_at IS NULL
                    AND o.status = 'placed' AND o.deleted_at IS NULL
                ), 0) AS available
         FROM stock_lot l LEFT JOIN stock_movement m ON m.lot_id = l.id AND m.deleted_at IS NULL
         WHERE l.id = ? AND l.item_id = ? AND l.deleted_at IS NULL GROUP BY l.id`
      )
      .get(lotId, input.itemId) as { id: string; available: number } | undefined
    if (!lot) throw new Error('The selected stock lot is not available for this item')
    if (lot.available < input.quantityMilli) {
      throw new Error('Adjustment cannot reduce stock below the available quantity')
    }
  } else if (!tracked && input.direction === 'decrease') {
    const stock = db
      .prepare(
        `SELECT COALESCE(SUM(m.qty_milli), 0) - COALESCE((
           SELECT SUM(r.qty_milli) FROM custom_order_reservation r
           JOIN custom_order o ON o.id = r.order_id
           WHERE r.item_id = ? AND r.lot_id IS NULL AND r.deleted_at IS NULL
             AND o.status = 'placed' AND o.deleted_at IS NULL
         ), 0) AS available
         FROM stock_movement m
         WHERE m.item_id = ? AND m.lot_id IS NULL AND m.deleted_at IS NULL`
      )
      .get(input.itemId, input.itemId) as { available: number }
    if (stock.available < input.quantityMilli) {
      throw new Error('Adjustment cannot reduce stock below the available quantity')
    }
  }

  const adjustmentId = uuidv7()
  const movementId = uuidv7()
  const qtyMilli = input.direction === 'increase' ? input.quantityMilli : -input.quantityMilli
  db.transaction(() => {
    if (tracked && input.direction === 'increase') {
      lotId = createLot(
        input.itemId,
        {
          itemId: input.itemId,
          qtyMilli: input.quantityMilli,
          ratePaise: 0,
          discountBp: 0,
          freeQtyMilli: 0,
          lotNo: input.lotNo?.trim(),
          expiryDate: input.expiryDate
        },
        {
          tracking_mode: item.trackingMode,
          purchase_price_paise: item.purchasePricePaise,
          gross_weight_mg: item.grossWeightMg,
          net_weight_mg: item.netWeightMg,
          metal: item.metal,
          purity: item.purity,
          huid: item.huid
        },
        timestamp
      )
    }
    db.prepare(
      `INSERT INTO stock_movement
       (id, item_id, lot_id, qty_milli, movement_type, moved_at, note, updated_at, device_id)
       VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?)`
    ).run(movementId, input.itemId, lotId, qtyMilli, input.date, reason, timestamp, deviceId)
    db.prepare(
      `INSERT INTO stock_adjustment
       (id, item_id, lot_id, movement_id, adjustment_date, qty_milli, reason,
        actor_user_id, actor_name, created_at, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      adjustmentId,
      input.itemId,
      lotId,
      movementId,
      input.date,
      qtyMilli,
      reason,
      actor.userId,
      actor.name,
      timestamp,
      deviceId
    )
    writeChange('stock_movement', movementId)
    writeChange('stock_adjustment', adjustmentId)
  })()
  return { id: adjustmentId }
}

export function listStockAdjustmentLots(itemId: string): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT l.id, l.lot_no AS lotNo, l.expiry_date AS expiryDate,
              COALESCE(SUM(m.qty_milli), 0) - COALESCE((
                SELECT SUM(r.qty_milli) FROM custom_order_reservation r
                JOIN custom_order o ON o.id = r.order_id
                WHERE r.lot_id = l.id AND r.deleted_at IS NULL
                  AND o.status = 'placed' AND o.deleted_at IS NULL
              ), 0) AS availableMilli
       FROM stock_lot l
       LEFT JOIN stock_movement m ON m.lot_id = l.id AND m.deleted_at IS NULL
       WHERE l.item_id = ? AND l.deleted_at IS NULL
       GROUP BY l.id HAVING availableMilli > 0
       ORDER BY l.expiry_date IS NULL, l.expiry_date, l.rowid`
    )
    .all(itemId) as Record<string, unknown>[]
}

export function listStockAdjustments(): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT adjustment.id, adjustment.adjustment_date AS date, adjustment.qty_milli AS qtyMilli,
              adjustment.reason, adjustment.actor_name AS actorName, item.name AS itemName,
              item.base_unit AS unit, lot.lot_no AS lotNo
       FROM stock_adjustment adjustment
       JOIN item ON item.id = adjustment.item_id
       LEFT JOIN stock_lot lot ON lot.id = adjustment.lot_id
       ORDER BY adjustment.adjustment_date DESC, adjustment.rowid DESC LIMIT 100`
    )
    .all() as Record<string, unknown>[]
}

export interface InvoiceDetails {
  businessName: string
  businessGstin: string | null
  businessAddress: string | null
  businessPhone: string | null
  businessStateCode: string
  number: string
  type: 'sale' | 'purchase' | 'sale_return' | 'purchase_return'
  date: string
  partyName: string | null
  partyGstin: string | null
  partyAddress: string | null
  placeOfSupply: string | null
  notes: string | null
  subtotalPaise: number
  discountPaise: number
  taxablePaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  cessPaise: number
  grandTotalPaise: number
  amountPaidPaise: number
  cashPaidPaise: number
  amountDuePaise: number
  customerCreditPaise: number
  oldGoldExchange: {
    voucherNo: string
    metal: 'gold' | 'silver'
    grossWeightMg: number
    netWeightMg: number
    purity: string
    huid: string | null
    ratePerGPaise: number
    deductionPaise: number
    creditPaise: number
  } | null
  lines: {
    description: string
    hsn: string | null
    qtyMilli: number
    freeQtyMilli: number
    unit: string
    ratePaise: number
    discountPaise: number
    taxablePaise: number
    taxRateBp: number
    cgstPaise: number
    sgstPaise: number
    igstPaise: number
    lineTotalPaise: number
    jewellery: {
      metal: 'gold' | 'silver'
      purity: string
      huid: string | null
      grossWeightMg: number
      netWeightMg: number
      metalRatePaise: number
      metalValuePaise: number
      makingPaise: number
      wastagePaise: number
      stoneChargesPaise: number
    } | null
  }[]
}

export function getInvoiceDetails(id: string): InvoiceDetails {
  const db = getDatabase()
  const document = db
    .prepare(
      `SELECT b.name AS businessName, b.gstin AS businessGstin, b.address AS businessAddress,
              b.phone AS businessPhone, b.state_code AS businessStateCode,
              d.doc_no AS number, d.doc_type AS type, d.doc_date AS date,
              p.name AS partyName, p.gstin AS partyGstin, p.address AS partyAddress,
              d.place_of_supply AS placeOfSupply, d.notes,
              d.subtotal_paise AS subtotalPaise, d.discount_paise AS discountPaise,
              d.taxable_paise AS taxablePaise, d.cgst_paise AS cgstPaise,
              d.sgst_paise AS sgstPaise, d.igst_paise AS igstPaise,
              d.cess_paise AS cessPaise, d.grand_total_paise AS grandTotalPaise
       FROM document d
       JOIN business b ON b.deleted_at IS NULL
       LEFT JOIN party p ON p.id = d.party_id
       WHERE d.id = ? AND d.deleted_at IS NULL`
    )
    .get(id) as
    | Omit<
        InvoiceDetails,
        | 'lines'
        | 'amountPaidPaise'
        | 'cashPaidPaise'
        | 'amountDuePaise'
        | 'customerCreditPaise'
        | 'oldGoldExchange'
      >
    | undefined
  if (!document) throw new Error('Document not found')
  const lines = db
    .prepare(
      `      SELECT description, hsn, qty_milli AS qtyMilli,
      free_qty_milli AS freeQtyMilli, unit, rate_paise AS ratePaise,
              discount_paise AS discountPaise, taxable_paise AS taxablePaise,
              tax_rate_bp AS taxRateBp, cgst_paise AS cgstPaise, sgst_paise AS sgstPaise,
              igst_paise AS igstPaise, line_total_paise AS lineTotalPaise,
              calc, attrs
       FROM document_line WHERE document_id = ? AND deleted_at IS NULL ORDER BY line_no`
    )
    .all(id) as (Omit<InvoiceDetails['lines'][number], 'jewellery'> & {
    calc: string
    attrs: string
  })[]
  const amountPaid = db
    .prepare(
      'SELECT COALESCE(SUM(amount_paise), 0) AS amountPaise FROM payment WHERE document_id = ? AND deleted_at IS NULL'
    )
    .get(id) as { amountPaise: number }
  const cashPaid = db
    .prepare(
      "SELECT COALESCE(SUM(amount_paise), 0) AS amountPaise FROM payment WHERE document_id = ? AND mode != 'old_gold' AND deleted_at IS NULL"
    )
    .get(id) as { amountPaise: number }
  const exchange = db
    .prepare(
      `SELECT voucher_no AS voucherNo, metal, gross_weight_mg AS grossWeightMg,
              net_weight_mg AS netWeightMg, purity, huid,
              rate_per_g_paise AS ratePerGPaise, deduction_paise AS deductionPaise,
              credit_paise AS creditPaise
       FROM old_gold_exchange WHERE document_id = ? AND deleted_at IS NULL`
    )
    .get(id) as InvoiceDetails['oldGoldExchange'] | undefined
  return {
    ...document,
    amountPaidPaise: amountPaid.amountPaise,
    cashPaidPaise: cashPaid.amountPaise,
    amountDuePaise: Math.max(0, document.grandTotalPaise - amountPaid.amountPaise),
    customerCreditPaise: Math.max(0, amountPaid.amountPaise - document.grandTotalPaise),
    oldGoldExchange: exchange ?? null,
    lines: lines.map((line) => {
      const calc = JSON.parse(line.calc) as Record<string, unknown>
      const attrs = JSON.parse(line.attrs) as Record<string, unknown>
      if (attrs.metal !== 'gold' && attrs.metal !== 'silver') {
        return { ...line, jewellery: null }
      }
      const requiredNumbers = [
        attrs.grossWeightMg,
        attrs.netWeightMg,
        calc.metalRatePaise,
        calc.metalValuePaise,
        calc.makingPaise,
        calc.wastagePaise,
        calc.stoneChargesPaise
      ]
      if (
        typeof attrs.purity !== 'string' ||
        requiredNumbers.some((value) => typeof value !== 'number' || !Number.isSafeInteger(value))
      ) {
        throw new Error('Saved jewellery invoice details are invalid')
      }
      return {
        ...line,
        jewellery: {
          metal: attrs.metal,
          purity: attrs.purity,
          huid: typeof attrs.huid === 'string' ? attrs.huid : null,
          grossWeightMg: attrs.grossWeightMg as number,
          netWeightMg: attrs.netWeightMg as number,
          metalRatePaise: calc.metalRatePaise as number,
          metalValuePaise: calc.metalValuePaise as number,
          makingPaise: calc.makingPaise as number,
          wastagePaise: calc.wastagePaise as number,
          stoneChargesPaise: calc.stoneChargesPaise as number
        }
      }
    })
  }
}

export function getGstExportRows(): Record<string, unknown>[] {
  return getDatabase()
    .prepare(
      `SELECT d.doc_no AS documentNumber, d.doc_type AS type, d.doc_date AS date,
              p.name AS partyName, p.gstin AS partyGstin, d.place_of_supply AS placeOfSupply,
              d.taxable_paise AS taxablePaise, d.cgst_paise AS cgstPaise,
              d.sgst_paise AS sgstPaise, d.igst_paise AS igstPaise,
              d.cess_paise AS cessPaise, d.grand_total_paise AS totalPaise
       FROM document d LEFT JOIN party p ON p.id = d.party_id
       WHERE d.status = 'final' AND d.deleted_at IS NULL
       ORDER BY d.doc_date, d.doc_no`
    )
    .all() as Record<string, unknown>[]
}

export interface GstExportData {
  business: {
    name: string
    gstin: string | null
    stateCode: string
    profileKey: string
  }
  rows: {
    documentId: string
    documentNumber: string
    type: 'sale' | 'sale_return'
    date: string
    partyName: string | null
    partyGstin: string | null
    placeOfSupply: string
    totalPaise: number
    description: string
    hsn: string | null
    qtyMilli: number
    unit: string
    taxablePaise: number
    taxRateBp: number
    cgstPaise: number
    sgstPaise: number
    igstPaise: number
    cessPaise: number
  }[]
}

export function getGstExportData(period: string): GstExportData {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new Error('GST report period must be a month in YYYY-MM format')
  }
  const db = getDatabase()
  const business = db
    .prepare(
      `SELECT name, gstin, state_code AS stateCode, profile_key AS profileKey
       FROM business WHERE deleted_at IS NULL LIMIT 1`
    )
    .get() as GstExportData['business'] | undefined
  if (!business) throw new Error('Complete business setup before exporting GST reports')
  const rows = db
    .prepare(
      `SELECT d.id AS documentId, d.doc_no AS documentNumber, d.doc_type AS type,
              d.doc_date AS date, p.name AS partyName, p.gstin AS partyGstin,
              d.place_of_supply AS placeOfSupply, d.grand_total_paise AS totalPaise,
              dl.description, dl.hsn, dl.qty_milli AS qtyMilli, dl.unit,
              dl.taxable_paise AS taxablePaise, dl.tax_rate_bp AS taxRateBp,
              dl.cgst_paise AS cgstPaise, dl.sgst_paise AS sgstPaise,
              dl.igst_paise AS igstPaise, dl.cess_paise AS cessPaise
       FROM document d
       LEFT JOIN party p ON p.id = d.party_id
       JOIN document_line dl ON dl.document_id = d.id AND dl.deleted_at IS NULL
       WHERE d.status = 'final' AND d.deleted_at IS NULL
         AND d.doc_type IN ('sale', 'sale_return') AND substr(d.doc_date, 1, 7) = ?
       ORDER BY d.doc_date, d.doc_no, dl.line_no`
    )
    .all(period) as GstExportData['rows']
  return { business, rows }
}

export function getStockExportRows(): Record<string, unknown>[] {
  const rows = getDatabase()
    .prepare(
      `SELECT i.name, i.sku, i.hsn, i.base_unit AS unit,
              i.purchase_price_paise AS purchasePricePaise,
              COALESCE(SUM(m.qty_milli), 0) AS quantityMilli
       FROM item i LEFT JOIN stock_movement m ON m.item_id = i.id AND m.deleted_at IS NULL
       WHERE i.deleted_at IS NULL AND i.is_active = 1
       GROUP BY i.id ORDER BY i.name COLLATE NOCASE`
    )
    .all() as {
    name: string
    sku: string | null
    hsn: string | null
    unit: string
    purchasePricePaise: number
    quantityMilli: number
  }[]

  return rows.map((row) => {
    const stockValuePaise =
      (BigInt(row.quantityMilli) * BigInt(row.purchasePricePaise) + 500n) / 1000n
    if (stockValuePaise > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Stock value is too large to report for ${row.name}`)
    }
    return { ...row, stockValuePaise: Number(stockValuePaise) }
  })
}

interface PartyOperationEntry {
  date: string
  reference: string
  type: string
  description: string
  amountPaise: number
  signedPaise: number
  sortOrder: number
}

function getPartyOperationEntries(partyId: string): PartyOperationEntry[] {
  const db = getDatabase()
  const documents = db
    .prepare(
      `SELECT doc_date AS date, doc_no AS reference, doc_type AS type, grand_total_paise AS amountPaise
       FROM document WHERE party_id = ? AND status = 'final' AND deleted_at IS NULL
         AND doc_type IN ('sale', 'purchase', 'sale_return', 'purchase_return')`
    )
    .all(partyId) as { date: string; reference: string; type: string; amountPaise: number }[]
  const payments = db
    .prepare(
      `SELECT paid_at AS date, COALESCE(voucher_no, ref_no, 'Payment') AS reference,
              direction, mode, amount_paise AS amountPaise
       FROM payment WHERE party_id = ? AND deleted_at IS NULL`
    )
    .all(partyId) as {
    date: string
    reference: string
    direction: 'receipt' | 'payment'
    mode: string
    amountPaise: number
  }[]
  const entries: PartyOperationEntry[] = documents.map((entry) => {
    const signedPaise =
      entry.type === 'sale' || entry.type === 'purchase_return'
        ? entry.amountPaise
        : -entry.amountPaise
    return {
      date: entry.date,
      reference: entry.reference,
      type: entry.type,
      description:
        entry.type === 'sale'
          ? 'Sales invoice'
          : entry.type === 'purchase'
            ? 'Supplier bill'
            : entry.type === 'sale_return'
              ? 'Sales credit note'
              : 'Purchase debit note',
      amountPaise: entry.amountPaise,
      signedPaise,
      sortOrder: entry.type.endsWith('_return') ? 1 : 0
    }
  })
  for (const payment of payments) {
    entries.push({
      date: payment.date,
      reference: payment.reference,
      type: payment.direction,
      description:
        payment.mode === 'old_gold'
          ? 'Old-gold exchange credit'
          : payment.direction === 'receipt'
            ? 'Customer collection'
            : 'Supplier payment',
      amountPaise: payment.amountPaise,
      signedPaise: payment.direction === 'receipt' ? -payment.amountPaise : payment.amountPaise,
      sortOrder: 2
    })
  }
  return entries.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.sortOrder - right.sortOrder ||
      left.reference.localeCompare(right.reference)
  )
}

function ageOutstanding(
  entries: PartyOperationEntry[],
  openingBalancePaise: number
): {
  days0to30Paise: number
  days31to60Paise: number
  days61to90Paise: number
  over90DaysPaise: number
} {
  type Due = { date: string; amountPaise: number }
  const receivables: Due[] = []
  const payables: Due[] = []
  if (openingBalancePaise > 0) {
    receivables.push({ date: '1900-01-01', amountPaise: openingBalancePaise })
  } else if (openingBalancePaise < 0) {
    payables.push({ date: '1900-01-01', amountPaise: -openingBalancePaise })
  }
  let receivableCreditPaise = 0
  let payableCreditPaise = 0
  const reduce = (queue: Due[], amount: number): number => {
    let remaining = amount
    for (const due of queue) {
      if (remaining === 0) break
      const applied = Math.min(due.amountPaise, remaining)
      due.amountPaise -= applied
      remaining -= applied
    }
    while (queue.length && queue[0].amountPaise === 0) queue.shift()
    return remaining
  }
  for (const entry of entries) {
    if (entry.type === 'sale') {
      const appliedCredit = Math.min(entry.amountPaise, receivableCreditPaise)
      receivableCreditPaise -= appliedCredit
      if (entry.amountPaise > appliedCredit) {
        receivables.push({ date: entry.date, amountPaise: entry.amountPaise - appliedCredit })
      }
    } else if (entry.type === 'purchase') {
      const appliedCredit = Math.min(entry.amountPaise, payableCreditPaise)
      payableCreditPaise -= appliedCredit
      if (entry.amountPaise > appliedCredit) {
        payables.push({ date: entry.date, amountPaise: entry.amountPaise - appliedCredit })
      }
    } else if (entry.type === 'receipt' || entry.type === 'sale_return') {
      receivableCreditPaise += reduce(receivables, entry.amountPaise)
    } else if (entry.type === 'payment' || entry.type === 'purchase_return') {
      payableCreditPaise += reduce(payables, entry.amountPaise)
    }
  }
  const today = Date.now()
  const buckets = { days0to30Paise: 0, days31to60Paise: 0, days61to90Paise: 0, over90DaysPaise: 0 }
  for (const due of [...receivables, ...payables]) {
    if (due.amountPaise <= 0) continue
    const ageDays = Math.max(
      0,
      Math.floor((today - Date.parse(`${due.date}T00:00:00`)) / 86_400_000)
    )
    const bucket =
      ageDays <= 30
        ? 'days0to30Paise'
        : ageDays <= 60
          ? 'days31to60Paise'
          : ageDays <= 90
            ? 'days61to90Paise'
            : 'over90DaysPaise'
    buckets[bucket] += due.amountPaise
  }
  return buckets
}

export function getPartyStatement(partyId: string): Record<string, unknown>[] {
  const party = getDatabase()
    .prepare(
      `SELECT opening_balance_paise AS openingBalancePaise
       FROM party WHERE id = ? AND deleted_at IS NULL`
    )
    .get(partyId) as { openingBalancePaise: number } | undefined
  if (!party) throw new Error('Party not found')
  const entries = getPartyOperationEntries(partyId)
  let runningBalancePaise = party.openingBalancePaise
  const statement: Record<string, unknown>[] = [
    {
      date: '',
      reference: 'Opening balance',
      type: 'opening',
      description: 'Opening balance',
      amountPaise: Math.abs(party.openingBalancePaise),
      signedPaise: party.openingBalancePaise,
      runningBalancePaise
    }
  ]
  for (const entry of entries) {
    runningBalancePaise += entry.signedPaise
    statement.push({ ...entry, runningBalancePaise })
  }
  return statement.reverse()
}

export function getOperationsData(): Record<string, unknown> {
  const db = getDatabase()
  const today = new Date().toISOString().slice(0, 10)
  const monthStart = `${today.slice(0, 7)}-01`
  const expenseSummary = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN expense_date = ? THEN amount_paise ELSE 0 END), 0) AS todayPaise,
         COALESCE(SUM(CASE WHEN expense_date >= ? AND expense_date <= ? THEN amount_paise ELSE 0 END), 0) AS monthPaise
       FROM expense WHERE deleted_at IS NULL`
    )
    .get(today, monthStart, today) as { todayPaise: number; monthPaise: number }
  const expenseCategories = db
    .prepare(
      `SELECT category, SUM(amount_paise) AS amountPaise
       FROM expense WHERE expense_date >= ? AND expense_date <= ? AND deleted_at IS NULL
       GROUP BY category ORDER BY amountPaise DESC`
    )
    .all(monthStart, today)
  const expenseCategoriesToday = db
    .prepare(
      `SELECT category, SUM(amount_paise) AS amountPaise
       FROM expense WHERE expense_date = ? AND deleted_at IS NULL
       GROUP BY category ORDER BY amountPaise DESC`
    )
    .all(today)
  const expenses = db
    .prepare(
      `SELECT id, voucher_no AS voucherNo, expense_date AS date, category,
              amount_paise AS amountPaise, mode, notes
       FROM expense WHERE deleted_at IS NULL ORDER BY expense_date DESC, rowid DESC LIMIT 100`
    )
    .all()
  const paymentDocuments = db
    .prepare(
      `SELECT d.id, d.doc_no AS number, d.doc_type AS type, d.party_id AS partyId,
              d.grand_total_paise - COALESCE(paid.amount_paise, 0) AS balancePaise
       FROM document d LEFT JOIN (
         SELECT document_id, SUM(amount_paise) AS amount_paise
         FROM payment WHERE deleted_at IS NULL GROUP BY document_id
       ) paid ON paid.document_id = d.id
       WHERE d.doc_type IN ('sale', 'purchase') AND d.status = 'final' AND d.deleted_at IS NULL
         AND d.grand_total_paise > COALESCE(paid.amount_paise, 0)
       ORDER BY d.doc_date, d.doc_no`
    )
    .all() as {
    id: string
    number: string
    type: 'sale' | 'purchase'
    partyId: string | null
    balancePaise: number
  }[]
  const payments = db
    .prepare(
      `SELECT pay.id, pay.voucher_no AS voucherNo, pay.direction, pay.paid_at AS date,
              pay.amount_paise AS amountPaise, pay.mode, pay.ref_no AS reference,
              pay.notes, party.id AS partyId, party.name AS partyName,
              doc.doc_no AS documentNumber
       FROM payment pay LEFT JOIN party ON party.id = pay.party_id
       LEFT JOIN document doc ON doc.id = pay.document_id
       WHERE pay.deleted_at IS NULL ORDER BY pay.paid_at DESC, pay.rowid DESC LIMIT 100`
    )
    .all()

  const parties = db
    .prepare(
      `SELECT id AS partyId, name, kind, opening_balance_paise AS openingBalancePaise
       FROM party WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE`
    )
    .all() as {
    partyId: string
    name: string
    kind: PartyInput['kind']
    openingBalancePaise: number
  }[]
  const partyBalances = parties.map((party) => {
    const entries = getPartyOperationEntries(party.partyId)
    const balancePaise =
      party.openingBalancePaise + entries.reduce((balance, entry) => balance + entry.signedPaise, 0)
    return {
      ...party,
      balancePaise,
      ageing: ageOutstanding(entries, party.openingBalancePaise)
    }
  })

  const returnableRows = db
    .prepare(
      `SELECT d.id AS documentId, d.doc_no AS documentNumber, d.doc_type AS type,
              d.doc_date AS date, d.party_id AS partyId, p.name AS partyName,
              dl.id AS sourceLineId, dl.description, dl.unit, dl.rate_paise AS ratePaise,
              dl.qty_milli AS quantityMilli,
              COALESCE(SUM(returned.qty_milli), 0) AS returnedQuantityMilli
       FROM document d JOIN document_line dl ON dl.document_id = d.id
       LEFT JOIN party p ON p.id = d.party_id
       LEFT JOIN document_line returned ON returned.source_line_id = dl.id AND returned.deleted_at IS NULL
       WHERE d.doc_type IN ('sale', 'purchase') AND d.status = 'final'
         AND d.deleted_at IS NULL AND dl.deleted_at IS NULL
       GROUP BY dl.id
       HAVING dl.qty_milli > COALESCE(SUM(returned.qty_milli), 0)
       ORDER BY d.doc_date DESC, d.doc_no`
    )
    .all() as {
    documentId: string
    documentNumber: string
    type: 'sale' | 'purchase'
    date: string
    partyId: string | null
    partyName: string | null
    sourceLineId: string
    description: string
    unit: string
    ratePaise: number
    quantityMilli: number
    returnedQuantityMilli: number
  }[]
  const returnableDocuments = new Map<string, Record<string, unknown>>()
  for (const row of returnableRows) {
    const current = returnableDocuments.get(row.documentId) ?? {
      id: row.documentId,
      number: row.documentNumber,
      type: row.type,
      date: row.date,
      partyId: row.partyId,
      partyName: row.partyName,
      lines: [] as Record<string, unknown>[]
    }
    ;(current.lines as Record<string, unknown>[]).push({
      sourceLineId: row.sourceLineId,
      description: row.description,
      unit: row.unit,
      ratePaise: row.ratePaise,
      remainingQuantityMilli: row.quantityMilli - row.returnedQuantityMilli
    })
    returnableDocuments.set(row.documentId, current)
  }

  return {
    expenseSummary,
    expenseCategories,
    expenseCategoriesToday,
    expenses,
    payments,
    paymentDocuments,
    partyBalances,
    returnableDocuments: Array.from(returnableDocuments.values())
  }
}

export function getPaymentVoucherDetails(id: string): Record<string, unknown> {
  const voucher = getDatabase()
    .prepare(
      `SELECT b.name AS businessName, b.gstin AS businessGstin, b.address AS businessAddress,
              b.phone AS businessPhone, pay.voucher_no AS voucherNo,
              pay.direction, pay.paid_at AS date, pay.mode, pay.amount_paise AS amountPaise,
              pay.ref_no AS reference, pay.notes, party.name AS partyName,
              doc.doc_no AS documentNumber
       FROM payment pay JOIN business b ON b.deleted_at IS NULL
       LEFT JOIN party ON party.id = pay.party_id
       LEFT JOIN document doc ON doc.id = pay.document_id
       WHERE pay.id = ? AND pay.deleted_at IS NULL`
    )
    .get(id) as Record<string, unknown> | undefined
  if (!voucher) throw new Error('Payment voucher not found')
  return voucher
}

export function getExpenseVoucherDetails(id: string): Record<string, unknown> {
  const voucher = getDatabase()
    .prepare(
      `SELECT b.name AS businessName, b.gstin AS businessGstin, b.address AS businessAddress,
              b.phone AS businessPhone, expense.voucher_no AS voucherNo,
              expense.expense_date AS date, expense.category, expense.mode,
              expense.amount_paise AS amountPaise, expense.notes
       FROM expense JOIN business b ON b.deleted_at IS NULL
       WHERE expense.id = ? AND expense.deleted_at IS NULL`
    )
    .get(id) as Record<string, unknown> | undefined
  if (!voucher) throw new Error('Expense voucher not found')
  return voucher
}

export function getReports(): Record<string, unknown> {
  const db = getDatabase()
  const sales = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN doc_type = 'sale' THEN 1 ELSE 0 END), 0) AS count,
              COALESCE(SUM(CASE WHEN doc_type = 'sale' THEN grand_total_paise ELSE -grand_total_paise END), 0) AS totalPaise,
              COALESCE(SUM(CASE WHEN doc_type = 'sale' THEN cgst_paise ELSE -cgst_paise END), 0) AS cgstPaise,
              COALESCE(SUM(CASE WHEN doc_type = 'sale' THEN sgst_paise ELSE -sgst_paise END), 0) AS sgstPaise,
              COALESCE(SUM(CASE WHEN doc_type = 'sale' THEN igst_paise ELSE -igst_paise END), 0) AS igstPaise
       FROM document WHERE doc_type IN ('sale', 'sale_return') AND status = 'final' AND deleted_at IS NULL`
    )
    .get()
  const purchases = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN doc_type = 'purchase' THEN 1 ELSE 0 END), 0) AS count,
              COALESCE(SUM(CASE WHEN doc_type = 'purchase' THEN grand_total_paise ELSE -grand_total_paise END), 0) AS totalPaise
       FROM document WHERE doc_type IN ('purchase', 'purchase_return') AND status = 'final' AND deleted_at IS NULL`
    )
    .get()
  const inventory = db
    .prepare(
      `SELECT COUNT(*) AS itemCount,
              COALESCE(SUM(CASE WHEN stock < min_stock_milli THEN 1 ELSE 0 END), 0) AS lowStockCount
       FROM (
         SELECT i.id, i.min_stock_milli, COALESCE(SUM(m.qty_milli), 0) AS stock
         FROM item i LEFT JOIN stock_movement m ON m.item_id = i.id AND m.deleted_at IS NULL
         WHERE i.deleted_at IS NULL AND i.is_active = 1 GROUP BY i.id
       )`
    )
    .get()
  const recentDocuments = listDocuments().slice(0, 8)
  const outstanding = db
    .prepare(
      `SELECT COALESCE((SELECT SUM(opening_balance_paise) FROM party WHERE deleted_at IS NULL), 0)
              + COALESCE((SELECT SUM(CASE
                  WHEN doc_type IN ('sale', 'purchase_return') THEN grand_total_paise
                  ELSE -grand_total_paise END)
                FROM document WHERE doc_type IN ('sale', 'purchase', 'sale_return', 'purchase_return')
                  AND status = 'final' AND deleted_at IS NULL), 0)
              + COALESCE((SELECT SUM(CASE WHEN direction = 'payment' THEN amount_paise ELSE -amount_paise END)
                FROM payment WHERE deleted_at IS NULL), 0) AS amountPaise`
    )
    .get()
  return { sales, purchases, inventory, outstanding, recentDocuments }
}
