import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v7 as uuidv7 } from 'uuid'
import {
  closeDatabase,
  authenticateUser,
  backupDatabase,
  createDocument,
  createExpense,
  createOwnerAccount,
  createOperationsPayment,
  createReturn,
  createStockAdjustment,
  createUserAccount,
  getDocumentEditHistory,
  getDocumentForEdit,
  getGstExportData,
  getGstExportRows,
  getInvoiceDetails,
  getStockExportRows,
  getUserAccountCount,
  listUserAccounts,
  getReports,
  getOperationsData,
  getPartyStatement,
  getPaymentVoucherDetails,
  getExpenseVoucherDetails,
  initializeDatabase,
  listDocuments,
  listItems,
  listMetalRates,
  listStockAdjustmentLots,
  listStockAdjustments,
  recoverUserAccount,
  restoreDatabase,
  saveMetalRate,
  updateUserAccount,
  saveItem,
  saveParty,
  setupBusiness,
  updateDocument
} from './index'

describe('local billing database', () => {
  let userDataPath = ''
  const itemId = uuidv7()
  const supplierId = uuidv7()
  const customerId = uuidv7()

  beforeAll(() => {
    userDataPath = mkdtempSync(join(tmpdir(), 'gst-billing-test-'))
    initializeDatabase(userDataPath)
    setupBusiness({
      name: 'Test Trading',
      stateCode: '27',
      profileKey: 'medical',
      isComposition: false
    })
    saveItem({
      id: itemId,
      name: 'Test medicine',
      baseUnit: 'pcs',
      trackingMode: 'batch',
      pricingModel: 'standard',
      salePricePaise: 10000,
      purchasePricePaise: 8000,
      taxRateBp: 1800,
      minStockMilli: 0
    })
    saveParty({
      id: supplierId,
      kind: 'supplier',
      name: 'Test supplier',
      stateCode: '27',
      openingBalancePaise: 0
    })
    saveParty({
      id: customerId,
      kind: 'customer',
      name: 'Interstate customer',
      stateCode: '29',
      openingBalancePaise: 0
    })
  })

  afterAll(() => {
    closeDatabase()
    if (userDataPath) rmSync(userDataPath, { recursive: true, force: true })
  })

  it('prevents duplicate setup and incorrect party roles', () => {
    expect(() =>
      setupBusiness({
        name: 'Another business',
        stateCode: '27',
        profileKey: 'fmcg',
        isComposition: false
      })
    ).toThrow('A business profile has already been created')

    expect(() =>
      createDocument({
        type: 'sale',
        partyId: supplierId,
        date: '2026-11-22',
        lines: [
          {
            itemId,
            qtyMilli: 1000,
            ratePaise: 10000,
            discountBp: 0,
            freeQtyMilli: 0
          }
        ],
        paymentPaise: 0,
        paymentMode: 'cash'
      })
    ).toThrow('Selected party is not valid for a sale')
  })

  it('finalizes purchase and interstate sale atomically with batch stock', () => {
    const purchase = createDocument({
      type: 'purchase',
      partyId: supplierId,
      date: '2026-11-22',
      lines: [
        {
          itemId,
          qtyMilli: 1000,
          ratePaise: 8000,
          discountBp: 0,
          freeQtyMilli: 1000,
          lotNo: 'BATCH-1',
          expiryDate: '2027-11-22'
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })

    expect(purchase.totalPaise).toBe(9440)

    expect(listItems()[0].stockMilli).toBe(2000)

    const sale = createDocument({
      type: 'sale',
      partyId: customerId,
      date: '2026-11-22',
      lines: [
        {
          itemId,
          qtyMilli: 1000,
          ratePaise: 10000,
          discountBp: 0,
          freeQtyMilli: 1000
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
    expect(sale.totalPaise).toBe(11800)
    expect(listItems()[0].stockMilli).toBe(0)
    expect(getInvoiceDetails(sale.id)).toMatchObject({
      number: sale.number,
      type: 'sale',
      partyName: 'Interstate customer',
      igstPaise: 1800,
      lines: [{ description: 'Test medicine', qtyMilli: 1000, freeQtyMilli: 1000 }]
    })
    expect(getGstExportRows()).toHaveLength(2)
    expect(getGstExportData('2026-11').rows).toMatchObject([
      {
        documentNumber: sale.number,
        type: 'sale',
        hsn: null,
        taxRateBp: 1800
      }
    ])
    expect(getGstExportData('2026-10').rows).toHaveLength(0)
    expect(() => getGstExportData('2026-13')).toThrow('GST report period must be a month')
    expect(getStockExportRows()[0]).toMatchObject({
      name: 'Test medicine',
      quantityMilli: 0,
      stockValuePaise: 0
    })
    expect(getReports().sales).toMatchObject({
      count: 1,
      totalPaise: 11800,
      igstPaise: 1800,
      cgstPaise: 0,
      sgstPaise: 0
    })
    expect(listDocuments()).toHaveLength(2)
  })

  it('rolls back a sale when unexpired stock is insufficient', () => {
    expect(() =>
      createDocument({
        type: 'sale',
        partyId: customerId,
        date: '2026-11-22',
        lines: [
          {
            itemId,
            qtyMilli: 1000,
            ratePaise: 10000,
            discountBp: 0,
            freeQtyMilli: 0
          }
        ],
        paymentPaise: 0,
        paymentMode: 'cash'
      })
    ).toThrow('Insufficient unexpired batch stock')

    expect(listDocuments()).toHaveLength(2)
  })

  it('records expenses, numbered receipts and supplier payments with party balances', () => {
    const docs = listDocuments()
    const sale = docs.find((doc) => doc.type === 'sale') as {
      id: string
      number: string
      totalPaise: number
    }
    const purchase = docs.find((doc) => doc.type === 'purchase') as {
      id: string
      totalPaise: number
    }

    const receipt = createOperationsPayment({
      direction: 'receipt',
      partyId: customerId,
      documentId: sale.id,
      date: '2026-11-22',
      amountPaise: 3000,
      mode: 'upi',
      reference: 'UPI-1'
    })
    const advance = createOperationsPayment({
      direction: 'receipt',
      partyId: customerId,
      date: '2026-11-22',
      amountPaise: 200,
      mode: 'cash'
    })
    const supplierPayment = createOperationsPayment({
      direction: 'payment',
      partyId: supplierId,
      documentId: purchase.id,
      date: '2026-11-22',
      amountPaise: 1000,
      mode: 'cheque'
    })
    expect(receipt.voucherNo).toMatch(/^RCPT-/)
    expect(advance.voucherNo).not.toBe(receipt.voucherNo)
    expect(supplierPayment.voucherNo).toMatch(/^PAY-/)
    expect(() =>
      createOperationsPayment({
        direction: 'receipt',
        partyId: customerId,
        documentId: sale.id,
        date: '2026-11-22',
        amountPaise: sale.totalPaise,
        mode: 'cash'
      })
    ).toThrow('Payment exceeds the remaining bill balance')

    const expense = createExpense({
      date: '2026-11-22',
      category: 'Transport',
      amountPaise: 12500,
      mode: 'cash',
      notes: 'Delivery'
    })
    expect(expense.voucherNo).toMatch(/^EXP-/)
    expect(getExpenseVoucherDetails(expense.id)).toMatchObject({
      voucherNo: expense.voucherNo,
      category: 'Transport',
      amountPaise: 12500
    })
    expect(getPaymentVoucherDetails(receipt.id)).toMatchObject({
      voucherNo: receipt.voucherNo,
      direction: 'receipt',
      partyName: 'Interstate customer',
      documentNumber: sale.number
    })
    expect(getOperationsData()).toMatchObject({
      expenseSummary: { todayPaise: 12500, monthPaise: 12500 },
      expenseCategories: [{ category: 'Transport', amountPaise: 12500 }]
    })
    expect(getPartyStatement(customerId)[0]).toMatchObject({
      type: 'receipt',
      runningBalancePaise: 8600
    })
    expect(getPartyStatement(supplierId)[0]).toMatchObject({
      type: 'payment',
      runningBalancePaise: -8440
    })
  })

  it('creates partial return notes, reverses tax and stock, and prevents over-returns', () => {
    const originalSale = listDocuments().find((doc) => doc.type === 'sale') as { id: string }
    const originalPurchase = listDocuments().find((doc) => doc.type === 'purchase') as {
      id: string
    }
    const operations = getOperationsData() as {
      returnableDocuments: {
        id: string
        type: 'sale' | 'purchase'
        lines: { sourceLineId: string; remainingQuantityMilli: number }[]
      }[]
    }
    const sale = operations.returnableDocuments.find((doc) => doc.id === originalSale.id)!
    const saleReturn = createReturn({
      sourceDocumentId: sale.id,
      date: '2026-11-22',
      lines: [{ sourceLineId: sale.lines[0].sourceLineId, qtyMilli: 500 }]
    })
    expect(saleReturn).toMatchObject({ number: expect.stringMatching(/^CN-/), totalPaise: 5900 })
    expect(listItems()[0].stockMilli).toBe(500)
    expect(() =>
      createReturn({
        sourceDocumentId: sale.id,
        date: '2026-11-22',
        lines: [{ sourceLineId: sale.lines[0].sourceLineId, qtyMilli: 600 }]
      })
    ).toThrow('Return quantity exceeds the remaining quantity')

    const purchase = operations.returnableDocuments.find((doc) => doc.id === originalPurchase.id)!
    const purchaseReturn = createReturn({
      sourceDocumentId: purchase.id,
      date: '2026-11-22',
      lines: [{ sourceLineId: purchase.lines[0].sourceLineId, qtyMilli: 300 }]
    })
    expect(purchaseReturn).toMatchObject({
      number: expect.stringMatching(/^DN-/),
      totalPaise: 2832
    })
    expect(listItems()[0].stockMilli).toBe(200)
    expect(getReports().sales).toMatchObject({ totalPaise: 5900, cgstPaise: 0, igstPaise: 900 })
    expect(getGstExportRows().map((row) => row.type)).toContain('sale_return')
    expect(getGstExportData('2026-11').rows.map((row) => row.type)).toContain('sale_return')
    expect(
      getPartyStatement(customerId).find((entry) => entry.type === 'sale_return')
    ).toMatchObject({
      runningBalancePaise: 5900
    })
  })

  it('creates one local owner account and verifies its password', async () => {
    const owner = await createOwnerAccount('Local owner', 'local-owner', 'a-long-test-password')
    expect(owner.user).toMatchObject({ username: 'local-owner', role: 'owner' })
    expect(owner.recoveryCode).toHaveLength(32)
    await expect(authenticateUser('local-owner', 'a-long-test-password')).resolves.toMatchObject({
      displayName: 'Local owner',
      role: 'owner'
    })
    await expect(authenticateUser('local-owner', 'incorrect-password')).rejects.toThrow(
      'Incorrect password'
    )
    await expect(
      createOwnerAccount('Another owner', 'another-owner', 'another-long-test-password')
    ).rejects.toThrow('An owner account has already been created')

    const staff = await createUserAccount({
      name: 'Cashier',
      username: 'cashier',
      role: 'staff',
      password: 'a-different-long-password'
    })
    expect(staff.account.role).toBe('staff')
    expect(staff.recoveryCode).toHaveLength(32)
    expect(getUserAccountCount()).toBe(2)
    expect(listUserAccounts()).toHaveLength(2)
    expect(() => updateUserAccount(owner.user.id, 'manager', true, staff.account.id)).toThrow(
      'At least one active owner account is required'
    )
    expect(() => updateUserAccount(staff.account.id, 'staff', false, staff.account.id)).toThrow(
      'You cannot deactivate your own account'
    )

    const recovered = await recoverUserAccount(
      owner.user.username,
      owner.recoveryCode,
      'a-new-long-password'
    )
    expect(recovered.user.id).toBe(owner.user.id)
    await expect(authenticateUser('local-owner', 'a-new-long-password')).resolves.toMatchObject({
      role: 'owner'
    })
    await expect(
      recoverUserAccount(owner.user.username, owner.recoveryCode, 'another-new-password')
    ).rejects.toThrow('Incorrect recovery code')
  })

  it('creates a consistent backup and restores it', async () => {
    const backupPath = join(userDataPath, 'billing-test-backup.db')
    await backupDatabase(backupPath)
    const extraItemId = uuidv7()
    saveItem({
      id: extraItemId,
      name: 'Not in backup',
      baseUnit: 'pcs',
      trackingMode: 'none',
      pricingModel: 'standard',
      salePricePaise: 100,
      purchasePricePaise: 100,
      taxRateBp: 0,
      minStockMilli: 0
    })
    expect(listItems().some((item) => item.id === extraItemId)).toBe(true)
    await restoreDatabase(backupPath)
    expect(listItems().some((item) => item.id === extraItemId)).toBe(false)
  })

  it('uses the effective jewellery metal rate and snapshots its calculation on the invoice', () => {
    const jewelleryItemId = uuidv7()
    saveItem({
      id: jewelleryItemId,
      name: 'Gold ring',
      baseUnit: 'pcs',
      trackingMode: 'weight',
      pricingModel: 'weight_based',
      salePricePaise: 0,
      purchasePricePaise: 100000,
      taxRateBp: 1800,
      minStockMilli: 0,
      jewellery: {
        metal: 'gold',
        grossWeightMg: 3000,
        netWeightMg: 2500,
        purity: '22k',
        makingType: 'per_gram',
        makingValue: 5000,
        wastageBp: 500,
        stoneChargesPaise: 1000
      }
    })
    saveMetalRate({
      date: '2026-11-20',
      metal: 'gold',
      purity: '22k',
      ratePerGPaise: 700000
    })
    saveMetalRate({
      date: '2026-11-23',
      metal: 'gold',
      purity: '22K',
      ratePerGPaise: 900000
    })

    expect(listMetalRates('2026-11-22')).toEqual([
      { date: '2026-11-20', metal: 'gold', purity: '22K', ratePerGPaise: 700000 }
    ])
    const savedJewelleryItem = listItems().find((item) => item.id === jewelleryItemId) as
      { jewellery: { purity: string } } | undefined
    expect(savedJewelleryItem?.jewellery.purity).toBe('22K')
    expect(() =>
      createDocument({
        type: 'sale',
        partyId: customerId,
        date: '2026-11-19',
        lines: [
          {
            itemId: jewelleryItemId,
            qtyMilli: 1000,
            ratePaise: 0,
            discountBp: 0,
            freeQtyMilli: 0
          }
        ],
        paymentPaise: 0,
        paymentMode: 'cash'
      })
    ).toThrow('Set a gold 22K rate')

    createDocument({
      type: 'purchase',
      partyId: supplierId,
      date: '2026-11-20',
      lines: [
        {
          itemId: jewelleryItemId,
          qtyMilli: 1000,
          ratePaise: 100000,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
    const sale = createDocument({
      type: 'sale',
      partyId: customerId,
      date: '2026-11-22',
      lines: [
        {
          itemId: jewelleryItemId,
          qtyMilli: 1000,
          ratePaise: 0,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
    expect(sale.totalPaise).toBe(2184180)
    expect(getInvoiceDetails(sale.id).lines[0].jewellery).toMatchObject({
      metal: 'gold',
      purity: '22K',
      grossWeightMg: 3000,
      netWeightMg: 2500,
      metalRatePaise: 700000,
      metalValuePaise: 1750000,
      makingPaise: 12500,
      wastagePaise: 87500,
      stoneChargesPaise: 1000
    })
  })

  it('audits manager bill edits and stock adjustments while protecting linked records', () => {
    const managedItemId = uuidv7()
    saveItem({
      id: managedItemId,
      name: 'Manager edit test item',
      baseUnit: 'pcs',
      trackingMode: 'batch',
      pricingModel: 'standard',
      salePricePaise: 10000,
      purchasePricePaise: 8000,
      taxRateBp: 1800,
      minStockMilli: 0
    })
    const purchase = createDocument({
      type: 'purchase',
      partyId: supplierId,
      date: '2026-11-22',
      lines: [
        {
          itemId: managedItemId,
          qtyMilli: 2000,
          ratePaise: 8000,
          discountBp: 0,
          freeQtyMilli: 0,
          lotNo: 'EDIT-LOT-1'
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
    expect(listDocuments().find((document) => document.id === purchase.id)?.canEdit).toBe(true)
    const editablePurchase = getDocumentForEdit(purchase.id) as {
      version: number
      lines: {
        itemId: string
        qtyMilli: number
        ratePaise: number
        discountBp: number
        freeQtyMilli: number
        lotNo?: string
      }[]
    }
    const purchaseLine = editablePurchase.lines[0]
    expect(purchaseLine.lotNo).toBe('EDIT-LOT-1')
    updateDocument(
      {
        id: purchase.id,
        expectedVersion: editablePurchase.version,
        date: '2026-11-22',
        partyId: supplierId,
        notes: 'Corrected quantity',
        reason: 'Corrected the receiving count',
        lines: [{ ...purchaseLine, qtyMilli: 1500, ratePaise: 9000 }]
      },
      { userId: uuidv7(), name: 'Test manager' }
    )
    expect(listItems().find((item) => item.id === managedItemId)?.stockMilli).toBe(1500)
    const [editAudit] = getDocumentEditHistory(purchase.id)
    expect(editAudit).toMatchObject({
      actorName: 'Test manager',
      reason: 'Corrected the receiving count'
    })
    expect(JSON.parse(editAudit.afterJson as string)).toMatchObject({
      lines: [{ quantityMilli: 1500, ratePaise: 9000 }]
    })
    expect(() =>
      updateDocument(
        {
          id: purchase.id,
          expectedVersion: editablePurchase.version,
          date: '2026-11-22',
          partyId: supplierId,
          reason: 'Stale update',
          lines: [{ ...purchaseLine, qtyMilli: 1000 }]
        },
        { userId: uuidv7(), name: 'Test manager' }
      )
    ).toThrow('This bill changed after it was opened')

    const saleWithPayment = createDocument({
      type: 'sale',
      partyId: customerId,
      date: '2026-11-22',
      lines: [
        {
          itemId: managedItemId,
          qtyMilli: 500,
          ratePaise: 10000,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 100,
      paymentMode: 'cash'
    })
    expect(() =>
      updateDocument(
        {
          id: saleWithPayment.id,
          expectedVersion: 1,
          date: '2026-11-22',
          partyId: customerId,
          reason: 'Attempt to edit paid bill',
          lines: [
            {
              itemId: managedItemId,
              qtyMilli: 500,
              ratePaise: 10000,
              discountBp: 0,
              freeQtyMilli: 0
            }
          ]
        },
        { userId: uuidv7(), name: 'Test manager' }
      )
    ).toThrow('linked payments')

    const returnedSale = createDocument({
      type: 'sale',
      partyId: customerId,
      date: '2026-11-22',
      lines: [
        {
          itemId: managedItemId,
          qtyMilli: 500,
          ratePaise: 10000,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
    const returnable = (
      getOperationsData() as {
        returnableDocuments: {
          id: string
          lines: { sourceLineId: string }[]
        }[]
      }
    ).returnableDocuments.find((document) => document.id === returnedSale.id)!
    createReturn({
      sourceDocumentId: returnedSale.id,
      date: '2026-11-22',
      lines: [{ sourceLineId: returnable.lines[0].sourceLineId, qtyMilli: 100 }]
    })
    expect(() =>
      updateDocument(
        {
          id: returnedSale.id,
          expectedVersion: 1,
          date: '2026-11-22',
          partyId: customerId,
          reason: 'Attempt to edit returned bill',
          lines: [
            {
              itemId: managedItemId,
              qtyMilli: 500,
              ratePaise: 10000,
              discountBp: 0,
              freeQtyMilli: 0
            }
          ]
        },
        { userId: uuidv7(), name: 'Test manager' }
      )
    ).toThrow('linked return notes')

    const purchaseAfterSales = getDocumentForEdit(purchase.id) as {
      version: number
      lines: {
        itemId: string
        qtyMilli: number
        ratePaise: number
        discountBp: number
        freeQtyMilli: number
        lotNo?: string
      }[]
    }
    expect(() =>
      updateDocument(
        {
          id: purchase.id,
          expectedVersion: purchaseAfterSales.version,
          date: '2026-11-22',
          partyId: supplierId,
          reason: 'Reduce stock below sales already made',
          lines: [{ ...purchaseAfterSales.lines[0], qtyMilli: 100 }]
        },
        { userId: uuidv7(), name: 'Test manager' }
      )
    ).toThrow('already been used or reserved')

    const lot = listStockAdjustmentLots(managedItemId)[0] as { id: string }
    createStockAdjustment(
      {
        itemId: managedItemId,
        date: '2026-11-22',
        direction: 'decrease',
        quantityMilli: 200,
        lotId: lot.id,
        reason: 'Damaged units'
      },
      { userId: uuidv7(), name: 'Test manager' }
    )
    expect(listItems().find((item) => item.id === managedItemId)?.stockMilli).toBe(400)
    expect(() =>
      createStockAdjustment(
        {
          itemId: managedItemId,
          date: '2026-11-22',
          direction: 'decrease',
          quantityMilli: 5000,
          lotId: lot.id,
          reason: 'Excess decrease'
        },
        { userId: uuidv7(), name: 'Test manager' }
      )
    ).toThrow('below the available quantity')
    createStockAdjustment(
      {
        itemId: managedItemId,
        date: '2026-11-22',
        direction: 'increase',
        quantityMilli: 300,
        lotNo: 'FOUND-LOT',
        reason: 'Opening count correction'
      },
      { userId: uuidv7(), name: 'Test manager' }
    )
    expect(listItems().find((item) => item.id === managedItemId)?.stockMilli).toBe(700)
    expect(
      listStockAdjustments().find((adjustment) => adjustment.reason === 'Opening count correction')
    ).toMatchObject({
      actorName: 'Test manager',
      qtyMilli: 300
    })
  })
})
