export interface TaxLineInput {
  taxablePaise: number
  rateBp: number
  cessBp?: number
}

export interface TaxLineResult extends TaxLineInput {
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  cessPaise: number
  totalPaise: number
}

export interface TaxSummary {
  lines: TaxLineResult[]
  taxablePaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  cessPaise: number
  grandTotalPaise: number
}

function calculateRate(amountPaise: number, rateBp: number): number {
  return Number((BigInt(amountPaise) * BigInt(rateBp) + 5000n) / 10000n)
}

function safePaise(amount: bigint): number {
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Calculated amount exceeds the safe integer range')
  }
  return Number(amount)
}

export function computeTax(
  lines: TaxLineInput[],
  businessState: string,
  placeOfSupply: string,
  isComposition: boolean
): TaxSummary {
  if (!businessState || !placeOfSupply) {
    throw new Error('Business state and place of supply are required')
  }

  const taxedLines = lines.map((line) => {
    if (
      !Number.isSafeInteger(line.taxablePaise) ||
      line.taxablePaise < 0 ||
      !Number.isSafeInteger(line.rateBp) ||
      line.rateBp < 0 ||
      !Number.isSafeInteger(line.cessBp ?? 0) ||
      (line.cessBp ?? 0) < 0
    ) {
      throw new Error('Taxable amount and tax rates must be non-negative safe integers')
    }

    const tax = isComposition ? 0 : calculateRate(line.taxablePaise, line.rateBp)
    const cess = isComposition ? 0 : calculateRate(line.taxablePaise, line.cessBp ?? 0)
    const isIgst = businessState !== placeOfSupply
    const cgstPaise = isIgst ? 0 : Math.floor(tax / 2)
    const sgstPaise = isIgst ? 0 : tax - cgstPaise
    const igstPaise = isIgst ? tax : 0

    return {
      ...line,
      cgstPaise,
      sgstPaise,
      igstPaise,
      cessPaise: cess,
      totalPaise: safePaise(BigInt(line.taxablePaise) + BigInt(tax) + BigInt(cess))
    }
  })

  const totals = taxedLines.reduce(
    (result, line) => {
      result.taxablePaise = safePaise(BigInt(result.taxablePaise) + BigInt(line.taxablePaise))
      result.cgstPaise = safePaise(BigInt(result.cgstPaise) + BigInt(line.cgstPaise))
      result.sgstPaise = safePaise(BigInt(result.sgstPaise) + BigInt(line.sgstPaise))
      result.igstPaise = safePaise(BigInt(result.igstPaise) + BigInt(line.igstPaise))
      result.cessPaise = safePaise(BigInt(result.cessPaise) + BigInt(line.cessPaise))
      result.grandTotalPaise = safePaise(BigInt(result.grandTotalPaise) + BigInt(line.totalPaise))
      return result
    },
    {
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      cessPaise: 0,
      grandTotalPaise: 0
    }
  )

  return { lines: taxedLines, ...totals }
}
