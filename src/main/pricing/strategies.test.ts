import { describe, expect, it } from 'vitest'
import { calculatePrice } from './strategies'

describe('pricing strategies', () => {
  it('calculates standard unit pricing and a basis-point discount', () => {
    expect(
      calculatePrice({
        pricingModel: 'standard',
        qtyMilli: 2000,
        salePricePaise: 1500,
        discountBp: 1000
      })
    ).toEqual({
      taxablePaise: 2700,
      calc: { grossPaise: 3000, discountPaise: 300 }
    })
  })

  it('calculates jewellery metal, making, wastage and stone components in integer paise', () => {
    expect(
      calculatePrice({
        pricingModel: 'weight_based',
        qtyMilli: 1000,
        salePricePaise: 0,
        netWeightMg: 5000,
        metalRatePaise: 600000,
        makingType: 'percent',
        makingValue: 1000,
        wastageBp: 500,
        stoneChargesPaise: 100000
      })
    ).toEqual({
      taxablePaise: 3550000,
      calc: {
        totalWeightMg: 5000,
        metalValuePaise: 3000000,
        makingPaise: 300000,
        wastagePaise: 150000,
        stoneChargesPaise: 100000,
        discountPaise: 0
      }
    })
  })

  it('requires lot weight and metal rate for weight-based pricing', () => {
    expect(() =>
      calculatePrice({
        pricingModel: 'weight_based',
        qtyMilli: 1000,
        salePricePaise: 0
      })
    ).toThrow('A positive lot net weight in milligrams is required')
  })
})
