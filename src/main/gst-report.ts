import ExcelJS from 'exceljs'
import type { GstExportData } from './db'

interface GstLineGroup {
  rateBp: number
  taxablePaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  cessPaise: number
}

interface GstDocument {
  id: string
  number: string
  type: 'sale' | 'sale_return'
  date: string
  partyName: string
  gstin: string | null
  pos: string
  totalPaise: number
  lines: GstLineGroup[]
}

type GstReturn = Record<string, unknown>

const stateNames: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman and Diu',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory'
}

const uqcNames: Record<string, string> = {
  PCS: 'PCS-PIECES',
  PC: 'PCS-PIECES',
  PIECE: 'PCS-PIECES',
  KG: 'KGS-KILOGRAMS',
  KGS: 'KGS-KILOGRAMS',
  G: 'GMS-GRAMMES',
  GM: 'GMS-GRAMMES',
  GMS: 'GMS-GRAMMES',
  L: 'LTR-LITRES',
  LTR: 'LTR-LITRES',
  M: 'MTR-METERS',
  MTR: 'MTR-METERS',
  BOX: 'BOX-BOX',
  BTL: 'BTL-BOTTLES',
  PACK: 'PAC-PACKS',
  PAC: 'PAC-PACKS',
  OTH: 'OTH-OTHERS'
}

function roundRupees(paise: number): number {
  return Math.round(paise) / 100
}

function stateCode(value: string): string {
  return value.trim().padStart(2, '0')
}

function stateLabel(value: string): string {
  const code = stateCode(value)
  return `${code}-${stateNames[code] ?? 'Other Territory'}`
}

function isoDateToGstDate(date: string): string {
  const [year, month, day] = date.split('-')
  return `${day}-${month}-${year}`
}

function groupDocuments(data: GstExportData): GstDocument[] {
  const documents = new Map<string, GstDocument>()
  for (const row of data.rows) {
    let document = documents.get(row.documentId)
    if (!document) {
      document = {
        id: row.documentId,
        number: row.documentNumber,
        type: row.type,
        date: row.date,
        partyName: row.partyName ?? 'Unregistered (UR)',
        gstin: row.partyGstin,
        pos: stateCode(row.placeOfSupply),
        totalPaise: row.totalPaise,
        lines: []
      }
      documents.set(row.documentId, document)
    }
    let group = document.lines.find((line) => line.rateBp === row.taxRateBp)
    if (!group) {
      group = {
        rateBp: row.taxRateBp,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0
      }
      document.lines.push(group)
    }
    group.taxablePaise += row.taxablePaise
    group.cgstPaise += row.cgstPaise
    group.sgstPaise += row.sgstPaise
    group.igstPaise += row.igstPaise
    group.cessPaise += row.cessPaise
  }
  return Array.from(documents.values())
}

function gstItemDetails(line: GstLineGroup): Record<string, number> {
  return {
    rt: line.rateBp / 100,
    txval: roundRupees(line.taxablePaise),
    iamt: roundRupees(line.igstPaise),
    camt: roundRupees(line.cgstPaise),
    samt: roundRupees(line.sgstPaise),
    csamt: roundRupees(line.cessPaise)
  }
}

function gstItems(document: GstDocument): Record<string, unknown>[] {
  return document.lines.map((line, index) => ({
    num: index + 1,
    itm_det: gstItemDetails(line)
  }))
}

function documentValue(document: GstDocument): number {
  return roundRupees(document.totalPaise)
}

function cessRatePercent(line: GstLineGroup): number {
  return line.taxablePaise > 0 ? Math.round((line.cessPaise / line.taxablePaise) * 10000) / 100 : 0
}

function buildReturn(data: GstExportData, period: string): GstReturn {
  const documents = groupDocuments(data)
  const sales = documents.filter((document) => document.type === 'sale')
  const b2bGroups = new Map<string, GstDocument[]>()
  for (const document of sales.filter((entry) => entry.gstin)) {
    const group = b2bGroups.get(document.gstin!) ?? []
    group.push(document)
    b2bGroups.set(document.gstin!, group)
  }

  const b2csGroups = new Map<
    string,
    { pos: string; supplyType: 'INTER' | 'INTRA'; rateBp: number; line: GstLineGroup }
  >()
  const b2clGroups = new Map<string, Record<string, unknown>[]>()
  for (const document of sales.filter((entry) => !entry.gstin)) {
    const interstate = document.pos !== stateCode(data.business.stateCode)
    if (interstate && document.totalPaise > 10_000_000) {
      const invoices = b2clGroups.get(document.pos) ?? []
      invoices.push({
        inum: document.number,
        idt: isoDateToGstDate(document.date),
        val: documentValue(document),
        itms: gstItems(document)
      })
      b2clGroups.set(document.pos, invoices)
      continue
    }
    for (const line of document.lines) {
      const key = `${interstate ? 'INTER' : 'INTRA'}:${document.pos}:${line.rateBp}`
      const group = b2csGroups.get(key) ?? {
        pos: document.pos,
        supplyType: interstate ? 'INTER' : 'INTRA',
        rateBp: line.rateBp,
        line: { ...line, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, cessPaise: 0 }
      }
      group.line.taxablePaise += line.taxablePaise
      group.line.cgstPaise += line.cgstPaise
      group.line.sgstPaise += line.sgstPaise
      group.line.igstPaise += line.igstPaise
      group.line.cessPaise += line.cessPaise
      b2csGroups.set(key, group)
    }
  }

  const hsnGroups = new Map<
    string,
    {
      hsn: string
      description: string
      uqc: string
      rateBp: number
      quantityMilli: number
      line: GstLineGroup
      b2b: boolean
    }
  >()
  const docTypes = new Map<string, GstDocument[]>()
  for (const document of documents) {
    const key = document.type
    const list = docTypes.get(key) ?? []
    list.push(document)
    docTypes.set(key, list)
  }

  for (const row of data.rows) {
    const document = documents.find((entry) => entry.id === row.documentId)
    const hsn = row.hsn?.trim() || 'NA'
    const uqc = (row.unit.trim().toUpperCase() || 'OTH').split('-')[0]
    const description = row.description || ''
    const b2b = Boolean(row.partyGstin)
    const key = `${b2b ? 'B2B' : 'B2C'}:${hsn}:${description}:${uqc}:${row.taxRateBp}`
    const group = hsnGroups.get(key) ?? {
      hsn,
      description,
      uqc,
      rateBp: row.taxRateBp,
      quantityMilli: 0,
      line: {
        rateBp: row.taxRateBp,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0
      },
      b2b
    }
    const sign = document?.type === 'sale_return' ? -1 : 1
    group.quantityMilli += row.qtyMilli * sign
    group.line.taxablePaise += row.taxablePaise * sign
    group.line.cgstPaise += row.cgstPaise * sign
    group.line.sgstPaise += row.sgstPaise * sign
    group.line.igstPaise += row.igstPaise * sign
    group.line.cessPaise += row.cessPaise * sign
    hsnGroups.set(key, group)
  }

  const hsnRows = Array.from(hsnGroups.values())
  const b2bNotes = documents.filter((document) => document.type === 'sale_return' && document.gstin)
  const unregisteredNotes = documents.filter(
    (document) => document.type === 'sale_return' && !document.gstin
  )
  const periodFp = `${period.slice(5, 7)}${period.slice(0, 4)}`
  const returnData: GstReturn = {
    gstin: data.business.gstin ?? '',
    fp: periodFp,
    version: 'GST3.2.2',
    b2b: Array.from(b2bGroups, ([ctin, invoices]) => ({
      ctin,
      inv: invoices.map((document) => ({
        inum: document.number,
        idt: isoDateToGstDate(document.date),
        val: documentValue(document),
        pos: document.pos,
        inv_typ: 'R',
        itms: gstItems(document),
        rchrg: 'N'
      }))
    })),
    b2cl: Array.from(b2clGroups, ([pos, invoices]) => ({ pos, inv: invoices })),
    b2cs: Array.from(b2csGroups.values(), (group) => ({
      sply_ty: group.supplyType,
      txval: roundRupees(group.line.taxablePaise),
      typ: 'OE',
      pos: group.pos,
      rt: group.rateBp / 100,
      iamt: roundRupees(group.line.igstPaise),
      camt: roundRupees(group.line.cgstPaise),
      samt: roundRupees(group.line.sgstPaise),
      csamt: roundRupees(group.line.cessPaise)
    })),
    cdnr: Array.from(
      b2bNotes.reduce((groups, document) => {
        const group = groups.get(document.gstin!) ?? []
        group.push(document)
        groups.set(document.gstin!, group)
        return groups
      }, new Map<string, GstDocument[]>()),
      ([ctin, notes]) => ({
        ctin,
        nt: notes.map((document) => ({
          nt_num: document.number,
          nt_dt: isoDateToGstDate(document.date),
          ntty: 'C',
          val: documentValue(document),
          pos: document.pos,
          rchrg: 'N',
          inv_typ: 'R',
          itms: gstItems(document)
        }))
      })
    ),
    cdnur: unregisteredNotes.length
      ? [
          {
            typ: 'B2CL',
            nt: unregisteredNotes.map((document) => ({
              nt_num: document.number,
              nt_dt: isoDateToGstDate(document.date),
              ntty: 'C',
              val: documentValue(document),
              pos: document.pos,
              itms: gstItems(document)
            }))
          }
        ]
      : [],
    hsn: {
      hsn_b2b: hsnRows.filter((row) => row.b2b).map((row, index) => hsnJsonRow(row, index)),
      hsn_b2c: hsnRows.filter((row) => !row.b2b).map((row, index) => hsnJsonRow(row, index))
    },
    doc_issue: {
      doc_det: Array.from(docTypes, ([type, issued]) => ({
        doc_num: type === 'sale' ? 1 : 2,
        doc_typ: type === 'sale' ? 'Invoices for outward supply' : 'Credit notes',
        docs: [
          {
            num: 1,
            from: issued[0].number,
            to: issued[issued.length - 1].number,
            totnum: issued.length,
            cancel: 0,
            net_issue: issued.length
          }
        ]
      }))
    }
  }
  return returnData
}

function hsnJsonRow(
  row: {
    hsn: string
    description: string
    uqc: string
    rateBp: number
    quantityMilli: number
    line: GstLineGroup
  },
  index: number
): Record<string, unknown> {
  return {
    num: index + 1,
    hsn_sc: row.hsn,
    uqc: row.uqc,
    rt: row.rateBp / 100,
    qty: Math.round((row.quantityMilli / 1000) * 1000) / 1000,
    txval: roundRupees(row.line.taxablePaise),
    iamt: roundRupees(row.line.igstPaise),
    camt: roundRupees(row.line.cgstPaise),
    samt: roundRupees(row.line.sgstPaise),
    csamt: roundRupees(row.line.cessPaise),
    ...(row.description ? { desc: row.description } : {})
  }
}

function addTemplateSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  title: string,
  headers: unknown[],
  rows: unknown[][],
  summary: unknown[][] = []
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name)
  sheet.addRow([null, title])
  summary.forEach((row) => sheet.addRow([null, ...row]))
  sheet.addRow([])
  const headerRow = sheet.addRow([null, ...headers])
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF273C69' } }
  rows.forEach((row) => sheet.addRow([null, ...row]))
  sheet.views = [{ state: 'frozen', ySplit: headerRow.number }]
  sheet.columns.forEach((column) => {
    column.width = Math.min(
      34,
      Math.max(12, ...(column.values ?? []).map((value) => String(value ?? '').length + 2))
    )
  })
  return sheet
}

function hsnExcelRows(data: GstExportData): Map<string, unknown[][]> {
  const grouped = new Map<
    string,
    {
      hsn: string
      description: string
      uqc: string
      qty: number
      valuePaise: number
      line: GstLineGroup
      rateBp: number
      b2b: boolean
    }
  >()
  const documents = new Map(groupDocuments(data).map((document) => [document.id, document]))
  for (const row of data.rows) {
    const doc = documents.get(row.documentId)
    const b2b = Boolean(row.partyGstin)
    const hsn = row.hsn?.trim() || 'NA'
    const uqc = (row.unit.trim().toUpperCase() || 'OTH').split('-')[0]
    const description = row.description || ''
    const key = `${b2b}:${hsn}:${description}:${uqc}:${row.taxRateBp}`
    const group = grouped.get(key) ?? {
      hsn,
      description,
      uqc,
      qty: 0,
      valuePaise: 0,
      line: {
        rateBp: row.taxRateBp,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0
      },
      rateBp: row.taxRateBp,
      b2b
    }
    const sign = doc?.type === 'sale_return' ? -1 : 1
    group.qty += row.qtyMilli * sign
    group.valuePaise +=
      (row.taxablePaise + row.cgstPaise + row.sgstPaise + row.igstPaise + row.cessPaise) * sign
    group.line.taxablePaise += row.taxablePaise * sign
    group.line.cgstPaise += row.cgstPaise * sign
    group.line.sgstPaise += row.sgstPaise * sign
    group.line.igstPaise += row.igstPaise * sign
    group.line.cessPaise += row.cessPaise * sign
    grouped.set(key, group)
  }
  const rowsByType = new Map<string, unknown[][]>()
  for (const [type, groupRows] of [
    ['hsn(b2b)', Array.from(grouped.values()).filter((row) => row.b2b)],
    ['hsn(b2c)', Array.from(grouped.values()).filter((row) => !row.b2b)],
    ['itemSummary', Array.from(grouped.values())]
  ] as [string, typeof grouped extends Map<string, infer T> ? T[] : never][]) {
    rowsByType.set(
      type,
      groupRows.map((row) => [
        row.hsn,
        row.description,
        uqcNames[row.uqc] ?? `${row.uqc}-${row.uqc}`,
        Math.round((row.qty / 1000) * 1000) / 1000,
        roundRupees(row.valuePaise),
        row.rateBp / 100,
        roundRupees(row.line.taxablePaise),
        roundRupees(row.line.igstPaise),
        roundRupees(row.line.cgstPaise),
        roundRupees(row.line.sgstPaise),
        roundRupees(row.line.cessPaise)
      ])
    )
  }
  return rowsByType
}

export function buildGstReturnJson(data: GstExportData, period: string): GstReturn {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Invalid GST report period')
  return buildReturn(data, period)
}

export function buildGstReturnWorkbook(data: GstExportData, period: string): ExcelJS.Workbook {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Invalid GST report period')
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ক্যাশবাক্স'
  const documents = groupDocuments(data)
  const sales = documents.filter((document) => document.type === 'sale')
  const returns = documents.filter((document) => document.type === 'sale_return')
  const monthName = new Date(`${period}-01T00:00:00`).toLocaleString('en-IN', {
    month: 'long',
    year: 'numeric'
  })
  const mainRows = documents.flatMap((document) =>
    document.lines.map((line) => {
      const sign = document.type === 'sale_return' ? -1 : 1
      return [
        document.gstin ?? '',
        document.partyName,
        document.type === 'sale' ? 'Sale' : 'Credit Note',
        document.number,
        isoDateToGstDate(document.date),
        roundRupees(
          line.taxablePaise + line.cgstPaise + line.sgstPaise + line.igstPaise + line.cessPaise
        ),
        line.rateBp / 100,
        cessRatePercent(line),
        roundRupees(line.taxablePaise * sign),
        'N',
        roundRupees(line.igstPaise * sign),
        roundRupees(line.cgstPaise * sign),
        roundRupees(line.sgstPaise * sign),
        roundRupees(line.cessPaise * sign),
        stateLabel(document.pos)
      ]
    })
  )
  const main = workbook.addWorksheet('GSTR1 Report')
  main.addRow([null, 'Period', `${monthName} - ${monthName}`])
  main.addRow([])
  main.addRow([null, '1. GSTIN', data.business.gstin ?? ''])
  main.addRow([null, '2.a Legal name of the registered person.', data.business.name])
  main.addRow([null, '2.b Trade name, if any', data.business.name])
  main.addRow([null, '3.a Aggregate turnover of the preceding Financial Year', ''])
  main.addRow([null, '3.b Aggregate turnover, April to June 2017', ''])
  main.addRow([])
  const mainHeaders = [
    'GSTIN/UIN',
    'Party Name',
    'Transaction Type',
    'Invoice No.',
    'Invoice Date',
    'Invoice Value',
    'Rate',
    'Cess Rate',
    'Taxable value',
    'Reverse Charge',
    'Integrated Tax Amount',
    'Central Tax Amount',
    'State/UT Tax Amount',
    'Cess Amount',
    'Place Of Supply(Name of state)'
  ]
  const headerRow = main.addRow([null, ...mainHeaders])
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF273C69' } }
  mainRows.forEach((row) => main.addRow([null, ...row]))
  const totalRow = main.addRow([
    null,
    'Total',
    null,
    null,
    null,
    null,
    roundRupees(
      documents.reduce(
        (total, document) =>
          total + document.totalPaise * (document.type === 'sale_return' ? -1 : 1),
        0
      )
    ),
    null,
    null,
    roundRupees(
      documents.reduce(
        (total, document) =>
          total +
          document.lines.reduce((sum, line) => sum + line.taxablePaise, 0) *
            (document.type === 'sale_return' ? -1 : 1),
        0
      )
    ),
    null,
    roundRupees(
      documents.reduce(
        (total, document) =>
          total +
          document.lines.reduce((sum, line) => sum + line.igstPaise, 0) *
            (document.type === 'sale_return' ? -1 : 1),
        0
      )
    ),
    roundRupees(
      documents.reduce(
        (total, document) =>
          total +
          document.lines.reduce((sum, line) => sum + line.cgstPaise, 0) *
            (document.type === 'sale_return' ? -1 : 1),
        0
      )
    ),
    roundRupees(
      documents.reduce(
        (total, document) =>
          total +
          document.lines.reduce((sum, line) => sum + line.sgstPaise, 0) *
            (document.type === 'sale_return' ? -1 : 1),
        0
      )
    ),
    roundRupees(
      documents.reduce(
        (total, document) =>
          total +
          document.lines.reduce((sum, line) => sum + line.cessPaise, 0) *
            (document.type === 'sale_return' ? -1 : 1),
        0
      )
    )
  ])
  totalRow.font = { bold: true }
  main.views = [{ state: 'frozen', ySplit: headerRow.number }]
  main.autoFilter = { from: `B${headerRow.number}`, to: `P${headerRow.number}` }
  main.columns.forEach((column) => {
    column.width = Math.min(
      34,
      Math.max(12, ...(column.values ?? []).map((value) => String(value ?? '').length + 2))
    )
  })

  const b2bRows = sales
    .filter((document) => document.gstin)
    .flatMap((document) =>
      document.lines.map((line) => [
        document.gstin,
        document.partyName,
        document.number,
        isoDateToGstDate(document.date),
        roundRupees(
          line.taxablePaise + line.cgstPaise + line.sgstPaise + line.igstPaise + line.cessPaise
        ),
        stateLabel(document.pos),
        'N',
        null,
        'Regular B2B',
        null,
        line.rateBp / 100,
        roundRupees(line.taxablePaise),
        roundRupees(line.cessPaise)
      ])
    )
  const b2bValue = sales
    .filter((document) => document.gstin)
    .reduce((sum, document) => sum + document.totalPaise, 0)
  const b2bTaxable = sales
    .filter((document) => document.gstin)
    .flatMap((document) => document.lines)
    .reduce((sum, line) => sum + line.taxablePaise, 0)
  addTemplateSheet(
    workbook,
    'b2b,sez,de',
    'Summary For B2B, SEZ, DE (4A, 4B, 6B, 6C)',
    [
      'GSTIN/UIN of Recipient',
      'Receiver Name',
      'Invoice Number',
      'Invoice date',
      'Invoice Value',
      'Place Of Supply',
      'Reverse Charge',
      'Applicable % of Tax Rate',
      'Invoice Type',
      'E-Commerce GSTIN',
      'Rate',
      'Taxable Value',
      'Cess Amount'
    ],
    b2bRows,
    [
      [
        'No. of Recipients',
        new Set(sales.filter((document) => document.gstin).map((doc) => doc.gstin)).size
      ],
      ['No. of Invoices', sales.filter((document) => document.gstin).length],
      [
        'Total Invoice Value',
        roundRupees(b2bValue),
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        roundRupees(b2bTaxable),
        0
      ]
    ]
  )

  const b2clRows = sales
    .filter(
      (document) =>
        !document.gstin &&
        document.pos !== stateCode(data.business.stateCode) &&
        document.totalPaise > 10_000_000
    )
    .flatMap((document) =>
      document.lines.map((line) => [
        document.number,
        isoDateToGstDate(document.date),
        roundRupees(
          line.taxablePaise + line.cgstPaise + line.sgstPaise + line.igstPaise + line.cessPaise
        ),
        stateLabel(document.pos),
        null,
        line.rateBp / 100,
        roundRupees(line.taxablePaise),
        roundRupees(line.cessPaise),
        null
      ])
    )
  addTemplateSheet(
    workbook,
    'b2cl',
    'Summary For B2CL(5)',
    [
      'Invoice Number',
      'Invoice date',
      'Invoice Value',
      'Place Of Supply',
      'Applicable % of Tax Rate',
      'Rate',
      'Taxable Value',
      'Cess Amount',
      'E-Commerce GSTIN'
    ],
    b2clRows,
    [
      ['No. of Invoices', b2clRows.length],
      ['Total Invoice Value', b2clRows.reduce((sum, row) => sum + Number(row[2] ?? 0), 0)]
    ]
  )

  const b2csGroups = new Map<string, { pos: string; rate: number; taxable: number; cess: number }>()
  for (const document of sales.filter((entry) => !entry.gstin)) {
    if (document.pos !== stateCode(data.business.stateCode) && document.totalPaise > 10_000_000)
      continue
    for (const line of document.lines) {
      const key = `${document.pos}:${line.rateBp}`
      const group = b2csGroups.get(key) ?? {
        pos: document.pos,
        rate: line.rateBp,
        taxable: 0,
        cess: 0
      }
      group.taxable += line.taxablePaise
      group.cess += line.cessPaise
      b2csGroups.set(key, group)
    }
  }
  const b2csRows = Array.from(b2csGroups.values(), (group) => [
    'OE',
    stateLabel(group.pos),
    null,
    group.rate / 100,
    roundRupees(group.taxable),
    roundRupees(group.cess),
    null
  ])
  addTemplateSheet(
    workbook,
    'b2cs',
    'Summary For B2CS(7)',
    [
      'Type',
      'Place Of Supply',
      'Applicable % of Tax Rate',
      'Rate',
      'Taxable Value',
      'Cess Amount',
      'E-Commerce GSTIN'
    ],
    b2csRows,
    [['Total Taxable Value', b2csRows.reduce((sum, row) => sum + Number(row[4] ?? 0), 0)]]
  )

  const b2bReturnRows = returns
    .filter((document) => document.gstin)
    .flatMap((document) =>
      document.lines.map((line) => [
        document.gstin,
        document.partyName,
        document.number,
        isoDateToGstDate(document.date),
        'C',
        stateLabel(document.pos),
        'N',
        'Regular',
        roundRupees(
          line.taxablePaise + line.cgstPaise + line.sgstPaise + line.igstPaise + line.cessPaise
        ),
        null,
        line.rateBp / 100,
        roundRupees(line.taxablePaise),
        roundRupees(line.cessPaise)
      ])
    )
  const unregisteredReturnRows = returns
    .filter((document) => !document.gstin)
    .flatMap((document) =>
      document.lines.map((line) => [
        'B2CL',
        document.number,
        isoDateToGstDate(document.date),
        'C',
        stateLabel(document.pos),
        roundRupees(
          line.taxablePaise + line.cgstPaise + line.sgstPaise + line.igstPaise + line.cessPaise
        ),
        null,
        line.rateBp / 100,
        roundRupees(line.taxablePaise),
        roundRupees(line.cessPaise)
      ])
    )
  addTemplateSheet(
    workbook,
    'cdnr',
    'Summary For CDNR(9B)',
    [
      'GSTIN/UIN of Recipient',
      'Receiver Name',
      'Note Number',
      'Note Date',
      'Note Type',
      'Place Of Supply',
      'Reverse Charge',
      'Note Supply Type',
      'Note Value',
      'Applicable % of Tax Rate',
      'Rate',
      'Taxable Value',
      'Cess Amount'
    ],
    b2bReturnRows,
    [
      [
        'No. of Recipients',
        new Set(returns.filter((doc) => doc.gstin).map((doc) => doc.gstin)).size
      ],
      ['No. of Notes', returns.filter((doc) => doc.gstin).length]
    ]
  )
  addTemplateSheet(
    workbook,
    'cdnur',
    'Summary For CDNUR(9B)',
    [
      'UR Type',
      'Note Number',
      'Note Date',
      'Note Type',
      'Place Of Supply',
      'Note Value',
      'Applicable % of Tax Rate',
      'Rate',
      'Taxable Value',
      'Cess Amount'
    ],
    unregisteredReturnRows,
    [['No. of Notes/Vouchers', returns.filter((doc) => !doc.gstin).length]]
  )

  addTemplateSheet(
    workbook,
    'exp',
    'Summary For EXP(6)',
    [
      'Export Type',
      'Invoice Number',
      'Invoice date',
      'Invoice Value',
      'Port Code',
      'Shipping Bill Number',
      'Shipping Bill Date',
      'Rate',
      'Taxable Value'
    ],
    []
  )
  addTemplateSheet(
    workbook,
    'at',
    'Summary For Advance Received(11B)',
    [
      'Place Of Supply',
      'Applicable % of Tax Rate',
      'Rate',
      'Gross Advance Received',
      'Cess Amount'
    ],
    []
  )
  addTemplateSheet(
    workbook,
    'atadj',
    'Summary For Advance Adjusted(11B)',
    [
      'Place Of Supply',
      'Applicable % of Tax Rate',
      'Rate',
      'Gross Advance Adjusted',
      'Cess Amount'
    ],
    []
  )
  addTemplateSheet(
    workbook,
    'exemp',
    'Summary For Nil rated, exempted and non GST outward supplies (8)',
    [
      'Description',
      'Nil Rated Supplies',
      'Exempted (other than nil rated/non GST supply)',
      'Non-GST Supplies'
    ],
    [
      ['Inter-State supplies to registered persons', 0, 0, 0],
      ['Intra-State supplies to registered persons', 0, 0, 0],
      ['Inter-State supplies to unregistered persons', 0, 0, 0],
      ['Intra-State supplies to unregistered persons', 0, 0, 0]
    ],
    [
      ['Total Nil Rated Supplies', 0],
      ['Total Exempted Supplies', 0],
      ['Total Non-GST Supplies', 0]
    ]
  )

  const hsnRows = hsnExcelRows(data)
  for (const name of ['hsn(b2b)', 'hsn(b2c)', 'itemSummary']) {
    const rows = hsnRows.get(name) ?? []
    const b2b = name === 'hsn(b2b)'
    const selected =
      name === 'itemSummary'
        ? data.rows
        : data.rows.filter((row) => Boolean(row.partyGstin) === b2b)
    const taxable = rows.reduce((sum, row) => sum + Number(row[6] ?? 0), 0)
    const value = rows.reduce((sum, row) => sum + Number(row[4] ?? 0), 0)
    const summary = [
      ['No. of HSN', new Set(selected.map((row) => row.hsn ?? 'NA')).size],
      ['Total Value', value, null, null, null, null, taxable]
    ]
    const sheet = addTemplateSheet(
      workbook,
      name,
      'Summary For HSN(12)',
      [
        'HSN',
        'Description',
        'UQC',
        'Total Quantity',
        'Total Value',
        'Rate',
        'Taxable Value',
        'Integrated Tax',
        'Central Tax',
        'State/UT Tax',
        'Cess'
      ],
      rows,
      summary
    )
    for (let column = 6; column <= 12; column++) {
      sheet.getColumn(column).numFmt = '#,##0.00'
    }
  }

  const documentRows = [
    ...(sales.length
      ? [
          [
            'Invoices for outward supply',
            sales[0].number,
            sales[sales.length - 1].number,
            sales.length,
            0
          ]
        ]
      : []),
    ...(returns.length
      ? [['Credit notes', returns[0].number, returns[returns.length - 1].number, returns.length, 0]]
      : [])
  ]
  addTemplateSheet(
    workbook,
    'docs',
    'Summary of documents issued during the tax period (13)',
    ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    documentRows,
    [
      ['Total Number', documentRows.reduce((sum, row) => sum + Number(row[3] ?? 0), 0)],
      ['Total Cancelled', 0]
    ]
  )
  return workbook
}
