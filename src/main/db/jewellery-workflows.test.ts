import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v7 as uuidv7 } from 'uuid'
import {
  cancelCustomOrder,
  closeDatabase,
  collectRepairPayment,
  createCustomOrder,
  createDocument,
  createRepair,
  fulfillCustomOrder,
  getInvoiceDetails,
  getJewelleryData,
  getRepairSlipDetails,
  initializeDatabase,
  listItems,
  saveItem,
  saveMetalRate,
  saveParty,
  setupBusiness,
  updateRepair
} from './index'

describe('jewellery workflows', () => {
  let userDataPath = ''
  const supplierId = uuidv7()
  const customerId = uuidv7()
  const ringId = uuidv7()
  const standardItemId = uuidv7()

  beforeAll(() => {
    userDataPath = mkdtempSync(join(tmpdir(), 'cashbox-jewellery-test-'))
    initializeDatabase(userDataPath)
    setupBusiness({
      name: 'Jewellery Test Shop',
      stateCode: '27',
      profileKey: 'jeweller',
      isComposition: false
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
      name: 'Test customer',
      stateCode: '27',
      openingBalancePaise: 0
    })
    saveItem({
      id: ringId,
      name: 'Gold ring',
      baseUnit: 'pcs',
      trackingMode: 'none',
      pricingModel: 'weight_based',
      salePricePaise: 0,
      purchasePricePaise: 100000,
      taxRateBp: 1800,
      minStockMilli: 0,
      jewellery: {
        metal: 'gold',
        grossWeightMg: 2300,
        netWeightMg: 2000,
        purity: '22K',
        makingType: 'per_gram',
        makingValue: 0,
        wastageBp: 0,
        stoneChargesPaise: 0
      }
    })
    saveItem({
      id: standardItemId,
      name: 'Silver chain',
      baseUnit: 'pcs',
      trackingMode: 'none',
      pricingModel: 'standard',
      salePricePaise: 2000,
      purchasePricePaise: 1500,
      taxRateBp: 1800,
      minStockMilli: 0
    })
    saveMetalRate({
      date: '2026-11-20',
      metal: 'gold',
      purity: '22K',
      ratePerGPaise: 700000
    })
    createDocument({
      type: 'purchase',
      partyId: supplierId,
      date: '2026-11-20',
      lines: [
        {
          itemId: ringId,
          qtyMilli: 1000,
          ratePaise: 100000,
          discountBp: 0,
          freeQtyMilli: 0
        },
        {
          itemId: standardItemId,
          qtyMilli: 5000,
          ratePaise: 1500,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 0,
      paymentMode: 'cash'
    })
  })

  afterAll(() => {
    closeDatabase()
    if (userDataPath) rmSync(userDataPath, { recursive: true, force: true })
  })

  it('applies old-gold exchange as a non-taxable credit and records the ornament details', () => {
    const sale = createDocument({
      type: 'sale',
      partyId: customerId,
      date: '2026-11-22',
      lines: [
        {
          itemId: ringId,
          qtyMilli: 1000,
          ratePaise: 0,
          discountBp: 0,
          freeQtyMilli: 0
        }
      ],
      paymentPaise: 100000,
      paymentMode: 'upi',
      oldGoldExchange: {
        metal: 'gold',
        grossWeightMg: 1100,
        netWeightMg: 1000,
        purity: '22k',
        huid: 'OLD-HUID-1',
        deductionPaise: 1000
      }
    })
    const invoice = getInvoiceDetails(sale.id)
    expect(sale.totalPaise).toBe(1652000)
    expect(invoice).toMatchObject({
      amountPaidPaise: 799000,
      cashPaidPaise: 100000,
      amountDuePaise: 853000,
      oldGoldExchange: {
        metal: 'gold',
        purity: '22K',
        grossWeightMg: 1100,
        netWeightMg: 1000,
        huid: 'OLD-HUID-1',
        ratePerGPaise: 700000,
        deductionPaise: 1000,
        creditPaise: 699000
      }
    })
    expect(invoice.taxablePaise).toBe(1400000)
    expect((getJewelleryData() as { oldGoldExchanges: unknown[] }).oldGoldExchanges).toHaveLength(1)
  })

  it('reserves custom-order stock, applies its advance on fulfillment, and releases cancelled reservations', () => {
    const order = createCustomOrder({
      partyId: customerId,
      date: '2026-11-22',
      promisedDate: '2026-12-01',
      itemId: standardItemId,
      description: 'Custom chain length',
      qtyMilli: 2000,
      ratePaise: 2000,
      estimatedTotalPaise: 5000,
      advancePaise: 1000,
      paymentMode: 'cash'
    })
    expect(listItems().find((item) => item.id === standardItemId)).toMatchObject({
      stockMilli: 5000,
      reservedMilli: 2000
    })
    expect(() =>
      createDocument({
        type: 'sale',
        partyId: customerId,
        date: '2026-11-22',
        lines: [
          {
            itemId: standardItemId,
            qtyMilli: 4000,
            ratePaise: 2000,
            discountBp: 0,
            freeQtyMilli: 0
          }
        ],
        paymentPaise: 0,
        paymentMode: 'cash'
      })
    ).toThrow('Insufficient stock')

    const sale = fulfillCustomOrder(order.id, '2026-11-23')
    expect(sale.totalPaise).toBe(4720)
    expect(listItems().find((item) => item.id === standardItemId)).toMatchObject({
      stockMilli: 3000,
      reservedMilli: 0
    })
    expect(getInvoiceDetails(sale.id)).toMatchObject({
      amountPaidPaise: 1000,
      amountDuePaise: 3720
    })
    expect((getJewelleryData() as { orders: unknown[] }).orders).toMatchObject([
      { orderNo: order.orderNo, status: 'fulfilled', fulfilledDocumentNumber: sale.number }
    ])

    const cancelled = createCustomOrder({
      partyId: customerId,
      date: '2026-11-23',
      promisedDate: '2026-12-05',
      itemId: standardItemId,
      description: 'Second chain order',
      qtyMilli: 1000,
      ratePaise: 2000,
      estimatedTotalPaise: 3000,
      advancePaise: 0,
      paymentMode: 'cash'
    })
    cancelCustomOrder(cancelled.id)
    expect(listItems().find((item) => item.id === standardItemId)?.reservedMilli).toBe(0)
  })

  it('tracks repair issue/receive, weight, charges, advances, collections, and delivery', () => {
    const repair = createRepair({
      partyId: customerId,
      receivedDate: '2026-11-22',
      promisedDate: '2026-12-02',
      description: 'Ring resizing',
      metal: 'gold',
      weightInMg: 2300,
      purity: '22k',
      chargePaise: 10000,
      advancePaise: 2000,
      paymentMode: 'cash'
    })
    updateRepair({
      id: repair.id,
      status: 'with_karigar',
      karigar: 'Ravi',
      chargePaise: 12000
    })
    updateRepair({
      id: repair.id,
      status: 'ready',
      weightOutMg: 2280,
      chargePaise: 12000
    })
    const collection = collectRepairPayment({
      repairId: repair.id,
      date: '2026-11-23',
      amountPaise: 5000,
      mode: 'upi'
    })
    expect(collection.ticketNo).toMatch(/^RRC-/)
    updateRepair({
      id: repair.id,
      status: 'delivered',
      weightOutMg: 2280,
      chargePaise: 12000
    })
    expect((getJewelleryData() as { repairs: unknown[] }).repairs).toMatchObject([
      {
        ticketNo: repair.ticketNo,
        status: 'delivered',
        karigar: 'Ravi',
        weightInMg: 2300,
        weightOutMg: 2280,
        paidPaise: 7000,
        balancePaise: 5000
      }
    ])
    expect(getRepairSlipDetails(repair.id)).toMatchObject({
      ticketNo: repair.ticketNo,
      partyName: 'Test customer',
      paidPaise: 7000
    })
  })
})
