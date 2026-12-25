export interface PricingInput {
  pricingModel: 'standard' | 'weight_based'
  qtyMilli: number
  salePricePaise: number
  ratePaise?: number
  discountBp?: number
  netWeightMg?: number
  metalRatePaise?: number
  makingType?: 'per_gram' | 'percent' | 'fixed'
  makingValue?: number
  wastageBp?: number
  stoneChargesPaise?: number
}

export interface PricingResult {
  taxablePaise: number
  calc: Record<string, number>
}

export type PricingStrategy = (input: PricingInput) => PricingResult

function safeAmount(value: bigint): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Calculated amount is outside the safe integer range')
  }
  return Number(value)
}

function validateBasisPoints(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10000) {
    throw new Error('Discount and wastage must be between 0 and 10000 basis points')
  }
}

const standard: PricingStrategy = (input) => {
  if (!Number.isSafeInteger(input.qtyMilli) || input.qtyMilli <= 0) {
    throw new Error('Quantity must be a positive integer in milli-units')
  }
  const ratePaise = input.ratePaise ?? input.salePricePaise
  if (!Number.isSafeInteger(ratePaise) || ratePaise < 0) {
    throw new Error('Unit price must be a non-negative integer in paise')
  }
  const discountBp = input.discountBp ?? 0
  validateBasisPoints(discountBp)
  const grossPaise = safeAmount((BigInt(input.qtyMilli) * BigInt(ratePaise) + 500n) / 1000n)
  const discountPaise = safeAmount((BigInt(grossPaise) * BigInt(discountBp) + 5000n) / 10000n)
  return {
    taxablePaise: grossPaise - discountPaise,
    calc: { grossPaise, discountPaise }
  }
}

const weightBased: PricingStrategy = (input) => {
  if (!Number.isSafeInteger(input.qtyMilli) || input.qtyMilli <= 0) {
    throw new Error('Quantity must be a positive integer in milli-units')
  }
  const netWeightMg = input.netWeightMg
  const metalRatePaise = input.metalRatePaise
  if (typeof netWeightMg !== 'number' || !Number.isSafeInteger(netWeightMg) || netWeightMg <= 0) {
    throw new Error('A positive lot net weight in milligrams is required')
  }
  if (
    typeof metalRatePaise !== 'number' ||
    !Number.isSafeInteger(metalRatePaise) ||
    metalRatePaise < 0
  ) {
    throw new Error('A non-negative metal rate per gram in paise is required')
  }

  const totalWeightMg = safeAmount((BigInt(netWeightMg) * BigInt(input.qtyMilli) + 500n) / 1000n)
  const metalValuePaise = safeAmount(
    (BigInt(totalWeightMg) * BigInt(metalRatePaise) + 500n) / 1000n
  )
  const makingType = input.makingType ?? 'fixed'
  const makingValue = input.makingValue ?? 0
  if (!Number.isSafeInteger(makingValue) || makingValue < 0) {
    throw new Error('Making charge must be a non-negative integer')
  }
  let makingPaise: number
  if (makingType === 'per_gram') {
    makingPaise = safeAmount((BigInt(totalWeightMg) * BigInt(makingValue) + 500n) / 1000n)
  } else if (makingType === 'percent') {
    validateBasisPoints(makingValue)
    makingPaise = safeAmount((BigInt(metalValuePaise) * BigInt(makingValue) + 5000n) / 10000n)
  } else {
    makingPaise = safeAmount((BigInt(makingValue) * BigInt(input.qtyMilli) + 500n) / 1000n)
  }

  const wastageBp = input.wastageBp ?? 0
  validateBasisPoints(wastageBp)
  const wastagePaise = safeAmount((BigInt(metalValuePaise) * BigInt(wastageBp) + 5000n) / 10000n)
  const stoneChargesPaise = input.stoneChargesPaise ?? 0
  if (!Number.isSafeInteger(stoneChargesPaise) || stoneChargesPaise < 0) {
    throw new Error('Stone charges must be a non-negative integer in paise')
  }
  const grossPaise = safeAmount(
    BigInt(metalValuePaise) + BigInt(makingPaise) + BigInt(wastagePaise) + BigInt(stoneChargesPaise)
  )
  const discountBp = input.discountBp ?? 0
  validateBasisPoints(discountBp)
  const discountPaise = safeAmount((BigInt(grossPaise) * BigInt(discountBp) + 5000n) / 10000n)

  return {
    taxablePaise: grossPaise - discountPaise,
    calc: {
      totalWeightMg,
      metalValuePaise,
      makingPaise,
      wastagePaise,
      stoneChargesPaise,
      discountPaise
    }
  }
}

export const pricingStrategies: Record<'standard' | 'weight_based', PricingStrategy> = {
  standard,
  weight_based: weightBased
}

export function calculatePrice(input: PricingInput): PricingResult {
  return pricingStrategies[input.pricingModel](input)
}
