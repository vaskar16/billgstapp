import { describe, expect, it } from 'vitest'
import { computeTax } from './tax'

describe('computeTax', () => {
  it('splits an 18% intra-state rate equally between CGST and SGST', () => {
    const result = computeTax([{ taxablePaise: 10000, rateBp: 1800 }], '27', '27', false)

    expect(result.lines[0]).toMatchObject({
      cgstPaise: 900,
      sgstPaise: 900,
      igstPaise: 0,
      totalPaise: 11800
    })
  })

  it('calculates interstate GST as IGST', () => {
    const result = computeTax([{ taxablePaise: 10000, rateBp: 500 }], '27', '29', false)

    expect(result.lines[0]).toMatchObject({
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 500,
      totalPaise: 10500
    })
  })

  it('uses integer paise rounding for fractional tax paise', () => {
    const result = computeTax([{ taxablePaise: 3, rateBp: 1800 }], '27', '27', false)

    expect(result.lines[0]).toMatchObject({ cgstPaise: 0, sgstPaise: 1, totalPaise: 4 })
  })

  it('does not add GST or cess for composition billing', () => {
    const result = computeTax(
      [{ taxablePaise: 10000, rateBp: 1800, cessBp: 100 }],
      '27',
      '29',
      true
    )

    expect(result).toMatchObject({
      taxablePaise: 10000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      cessPaise: 0,
      grandTotalPaise: 10000
    })
  })

  it('rejects invalid monetary inputs', () => {
    expect(() => computeTax([{ taxablePaise: -1, rateBp: 1800 }], '27', '27', false)).toThrow()
  })
})
