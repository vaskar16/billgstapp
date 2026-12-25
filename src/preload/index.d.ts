export {}

declare global {
  type ProfileKey = 'fmcg' | 'medical' | 'jeweller'
  type TrackingMode = 'none' | 'batch' | 'serial' | 'weight'
  type PricingModel = 'standard' | 'weight_based'
  type UserRole = 'owner' | 'manager' | 'staff'

  interface JewelleryDetails {
    metal: 'gold' | 'silver'
    grossWeightMg: number
    netWeightMg: number
    purity: string
    huid: string | null
    makingType: 'per_gram' | 'percent' | 'fixed'
    makingValue: number
    wastageBp: number
    stoneChargesPaise: number
  }

  interface MetalRate {
    date: string
    metal: 'gold' | 'silver'
    purity: string
    ratePerGPaise: number
  }

  interface AuthenticatedUser {
    id: string
    username: string
    displayName: string
    role: UserRole
  }

  interface UserAccount extends AuthenticatedUser {
    isActive: boolean
  }

  interface FileActionResult {
    cancelled: boolean
    filePath?: string
  }

  interface Business {
    id: string
    name: string
    gstin: string | null
    stateCode: string
    isComposition: boolean
    profileKey: ProfileKey
  }

  interface Item {
    id: string
    name: string
    sku: string | null
    barcode: string | null
    hsn: string | null
    baseUnit: string
    trackingMode: TrackingMode
    pricingModel: PricingModel
    salePricePaise: number
    purchasePricePaise: number
    mrpPaise: number | null
    minStockMilli: number
    taxRateBp: number
    stockMilli: number
    reservedMilli: number
    jewellery: JewelleryDetails | null
  }

  interface Party {
    id: string
    kind: 'customer' | 'supplier' | 'both'
    name: string
    gstin: string | null
    stateCode: string | null
    phone: string | null
    address: string | null
    openingBalancePaise: number
  }

  interface DocumentLineInput {
    itemId: string
    qtyMilli: number
    ratePaise: number
    discountBp: number
    freeQtyMilli: number
    lotNo?: string
    expiryDate?: string
  }

  interface EditableDocument {
    id: string
    type: 'sale' | 'purchase'
    date: string
    partyId: string | null
    notes: string | null
    version: number
    lines: DocumentLineInput[]
  }

  interface DocumentEditHistory {
    actorName: string
    reason: string
    editedAt: string
    beforeJson: string
    afterJson: string
  }

  interface StockAdjustment {
    id: string
    date: string
    qtyMilli: number
    reason: string
    actorName: string
    itemName: string
    unit: string
    lotNo: string | null
  }

  interface StockAdjustmentLot {
    id: string
    lotNo: string | null
    expiryDate: string | null
    availableMilli: number
  }

  interface AppSettings {
    labels: Record<string, string>
    features: Record<string, boolean>
    defaults: {
      trackingMode: TrackingMode
      pricingModel: PricingModel
      units: string[]
    }
    billingGrid: string[]
    invoiceTemplate: string
  }

  interface ReportData {
    sales: {
      count: number
      totalPaise: number
      cgstPaise: number
      sgstPaise: number
      igstPaise: number
    }
    purchases: { count: number; totalPaise: number }
    inventory: { itemCount: number; lowStockCount: number }
    outstanding: { amountPaise: number }
    recentDocuments: DocumentSummary[]
  }

  interface DocumentSummary {
    id: string
    type: 'sale' | 'purchase' | 'sale_return' | 'purchase_return'
    number: string
    date: string
    status: string
    totalPaise: number
    partyName: string | null
    partyId: string | null
    balancePaise: number
    canEdit: boolean
  }

  interface OperationsData {
    expenseSummary: { todayPaise: number; monthPaise: number }
    expenseCategories: { category: string; amountPaise: number }[]
    expenseCategoriesToday: { category: string; amountPaise: number }[]
    expenses: {
      id: string
      voucherNo: string
      date: string
      category: string
      amountPaise: number
      mode: string
      notes: string | null
    }[]
    payments: {
      id: string
      voucherNo: string | null
      direction: 'receipt' | 'payment'
      date: string
      amountPaise: number
      mode: string
      reference: string | null
      notes: string | null
      partyId: string | null
      partyName: string | null
      documentNumber: string | null
    }[]
    paymentDocuments: {
      id: string
      number: string
      type: 'sale' | 'purchase'
      partyId: string | null
      balancePaise: number
    }[]
    partyBalances: {
      partyId: string
      name: string
      kind: Party['kind']
      openingBalancePaise: number
      balancePaise: number
      ageing: {
        days0to30Paise: number
        days31to60Paise: number
        days61to90Paise: number
        over90DaysPaise: number
      }
    }[]
    returnableDocuments: {
      id: string
      number: string
      type: 'sale' | 'purchase'
      date: string
      partyId: string | null
      partyName: string | null
      lines: {
        sourceLineId: string
        description: string
        unit: string
        ratePaise: number
        remainingQuantityMilli: number
      }[]
    }[]
  }

  interface PartyStatementEntry {
    date: string
    reference: string
    type: string
    description: string
    amountPaise: number
    signedPaise: number
    runningBalancePaise: number
  }

  interface JewelleryData {
    oldGoldExchanges: {
      id: string
      voucherNo: string
      date: string
      partyId: string
      partyName: string
      documentNumber: string
      metal: 'gold' | 'silver'
      grossWeightMg: number
      netWeightMg: number
      purity: string
      huid: string | null
      ratePerGPaise: number
      deductionPaise: number
      creditPaise: number
    }[]
    orders: {
      id: string
      orderNo: string
      date: string
      promisedDate: string
      partyId: string
      partyName: string
      itemId: string
      itemName: string
      unit: string
      description: string
      qtyMilli: number
      ratePaise: number
      estimatedTotalPaise: number
      status: 'placed' | 'fulfilled' | 'cancelled'
      fulfilledDocumentId: string | null
      fulfilledDocumentNumber: string | null
      notes: string | null
      advancePaise: number
      reservedMilli: number
    }[]
    repairs: {
      id: string
      ticketNo: string
      partyId: string
      partyName: string
      receivedDate: string
      promisedDate: string
      description: string
      metal: 'gold' | 'silver'
      weightInMg: number
      weightOutMg: number | null
      purity: string
      karigar: string | null
      status: 'received' | 'with_karigar' | 'ready' | 'delivered'
      chargePaise: number
      notes: string | null
      paidPaise: number
      balancePaise: number
    }[]
    summary: {
      placedOrders: { count: number }
      pendingRepairs: { count: number }
      overdueRepairs: { count: number }
    }
  }

  interface ApiContract {
    'auth:status': {
      input: undefined
      output: {
        accountExists: boolean
        authenticated: boolean
        currentUser: AuthenticatedUser | null
      }
    }
    'auth:create': {
      input: { name: string; username: string; password: string }
      output: { user: AuthenticatedUser; recoveryCode: string }
    }
    'auth:login': {
      input: { username: string; password: string }
      output: AuthenticatedUser
    }
    'auth:recover': {
      input: { username: string; recoveryCode: string; newPassword: string }
      output: { user: AuthenticatedUser; recoveryCode: string }
    }
    'auth:recovery-code': {
      input: { password: string }
      output: { recoveryCode: string }
    }
    'auth:logout': { input: undefined; output: void }
    'users:list': { input: undefined; output: UserAccount[] }
    'users:create': {
      input: { name: string; username: string; role: UserRole; password: string }
      output: { account: UserAccount; recoveryCode: string }
    }
    'users:update': {
      input: { id: string; role: UserRole; isActive: boolean }
      output: void
    }
    'users:reset-password': {
      input: { id: string; password: string }
      output: { recoveryCode: string }
    }
    'backup:create': { input: undefined; output: FileActionResult }
    'backup:restore': { input: undefined; output: { cancelled: boolean } }
    'updates:check': {
      input: undefined
      output: {
        status: 'development' | 'not-configured' | 'current' | 'downloaded'
        version?: string
      }
    }
    'updates:install': { input: undefined; output: void }
    'reports:export-gst': { input: string; output: FileActionResult }
    'reports:export-gst-json': { input: string; output: FileActionResult }
    'reports:export-stock-xlsx': { input: undefined; output: FileActionResult }
    'reports:export-stock-pdf': { input: undefined; output: FileActionResult }
    'app:get': { input: undefined; output: { business: Business | null; settings?: AppSettings } }
    'app:setup': {
      input: {
        name: string
        gstin?: string
        stateCode: string
        profileKey: ProfileKey
        isComposition: boolean
      }
      output: void
    }
    'items:list': { input: undefined; output: Item[] }
    'items:save': {
      input: Omit<
        Item,
        | 'id'
        | 'sku'
        | 'stockMilli'
        | 'reservedMilli'
        | 'taxRateBp'
        | 'barcode'
        | 'hsn'
        | 'mrpPaise'
        | 'jewellery'
      > & {
        id?: string
        sku?: string
        barcode?: string
        hsn?: string
        taxRateBp: number
        minStockMilli: number
        mrpPaise?: number
        jewellery?: Omit<JewelleryDetails, 'huid'> & { huid?: string }
      }
      output: void
    }
    'metal-rates:list': { input: string; output: MetalRate[] }
    'metal-rates:save': { input: MetalRate; output: void }
    'parties:list': { input: undefined; output: Party[] }
    'parties:save': {
      input: {
        id?: string
        kind: Party['kind']
        name: string
        gstin?: string
        stateCode?: string
        phone?: string
        address?: string
        openingBalancePaise: number
      }
      output: void
    }
    'documents:list': { input: undefined; output: DocumentSummary[] }
    'documents:get-editable': { input: string; output: EditableDocument }
    'documents:edit-history': { input: string; output: DocumentEditHistory[] }
    'documents:update': {
      input: {
        id: string
        expectedVersion: number
        date: string
        partyId: string | null
        lines: DocumentLineInput[]
        notes?: string
        reason: string
      }
      output: { id: string; totalPaise: number }
    }
    'documents:export-pdf': { input: string; output: FileActionResult }
    'documents:create': {
      input: {
        type: 'sale' | 'purchase'
        partyId?: string
        date: string
        lines: DocumentLineInput[]
        paymentPaise: number
        paymentMode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
        oldGoldExchange?: {
          metal: 'gold' | 'silver'
          grossWeightMg: number
          netWeightMg: number
          purity: string
          huid?: string
          deductionPaise: number
        }
        customOrderId?: string
        notes?: string
      }
      output: { id: string; number: string; totalPaise: number; exchangeCreditPaise?: number }
    }
    'stock-adjustments:list': { input: undefined; output: StockAdjustment[] }
    'stock-adjustments:lots': { input: string; output: StockAdjustmentLot[] }
    'stock-adjustments:create': {
      input: {
        itemId: string
        date: string
        direction: 'increase' | 'decrease'
        quantityMilli: number
        lotId?: string
        lotNo?: string
        expiryDate?: string
        reason: string
      }
      output: { id: string }
    }
    'jewellery:get': { input: undefined; output: JewelleryData }
    'jewellery:orders:create': {
      input: {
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
      output: { id: string; orderNo: string }
    }
    'jewellery:orders:cancel': { input: string; output: void }
    'jewellery:orders:fulfill': {
      input: { id: string; date: string }
      output: { id: string; number: string; totalPaise: number }
    }
    'jewellery:repairs:create': {
      input: {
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
      output: { id: string; ticketNo: string }
    }
    'jewellery:repairs:update': {
      input: {
        id: string
        status: 'received' | 'with_karigar' | 'ready' | 'delivered'
        karigar?: string
        weightOutMg?: number
        chargePaise: number
        notes?: string
      }
      output: void
    }
    'jewellery:repairs:collect': {
      input: {
        repairId: string
        date: string
        amountPaise: number
        mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
        notes?: string
      }
      output: { id: string; ticketNo: string }
    }
    'jewellery:repairs:export-slip': { input: string; output: FileActionResult }
    'reports:get': { input: undefined; output: ReportData }
    'operations:get': { input: undefined; output: OperationsData }
    'operations:party-statement': { input: string; output: PartyStatementEntry[] }
    'operations:create-expense': {
      input: {
        date: string
        category: string
        amountPaise: number
        mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
        notes?: string
      }
      output: { id: string; voucherNo: string }
    }
    'operations:create-payment': {
      input: {
        direction: 'receipt' | 'payment'
        partyId: string
        documentId?: string
        date: string
        amountPaise: number
        mode: 'cash' | 'upi' | 'card' | 'bank' | 'cheque'
        reference?: string
        notes?: string
      }
      output: { id: string; voucherNo: string }
    }
    'operations:create-return': {
      input: {
        sourceDocumentId: string
        date: string
        lines: { sourceLineId: string; qtyMilli: number }[]
        notes?: string
      }
      output: { id: string; number: string; totalPaise: number }
    }
    'operations:export-payment-pdf': { input: string; output: FileActionResult }
    'operations:export-expense-pdf': { input: string; output: FileActionResult }
  }

  interface Window {
    api: {
      invoke<K extends keyof ApiContract>(
        channel: K,
        payload?: ApiContract[K]['input']
      ): Promise<ApiContract[K]['output']>
    }
  }
}
