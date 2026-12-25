import { describe, expect, it } from 'vitest'
import type { GstExportData } from './db'
import { buildGstReturnJson, buildGstReturnWorkbook } from './gst-report'

function sampleData(profileKey: string): GstExportData {
  return {
    business: {
      name: 'Sample Shop',
      gstin: '19AAAAA0000A1Z5',
      stateCode: '19',
      profileKey
    },
    rows: [
      {
        documentId: 'b2b-sale',
        documentNumber: 'INV-001',
        type: 'sale',
        date: '2026-10-12',
        partyName: 'Registered buyer',
        partyGstin: '19BBBBB0000B1Z6',
        placeOfSupply: '19',
        totalPaise: 105000,
        description: 'Medicine',
        hsn: '300490',
        qtyMilli: 2000,
        unit: 'pcs',
        taxablePaise: 100000,
        taxRateBp: 500,
        cgstPaise: 2500,
        sgstPaise: 2500,
        igstPaise: 0,
        cessPaise: 0
      },
      {
        documentId: 'b2c-sale',
        documentNumber: 'INV-002',
        type: 'sale',
        date: '2026-10-13',
        partyName: 'Walk-in customer',
        partyGstin: null,
        placeOfSupply: '19',
        totalPaise: 21000,
        description: 'Medicine',
        hsn: '300490',
        qtyMilli: 1000,
        unit: 'pcs',
        taxablePaise: 20000,
        taxRateBp: 500,
        cgstPaise: 500,
        sgstPaise: 500,
        igstPaise: 0,
        cessPaise: 0
      }
    ]
  }
}

describe('GSTR-1 export formats', () => {
  it.each(['jeweller', 'medical', 'fmcg'])(
    'builds both formats for the %s profile',
    async (profile) => {
      const data = sampleData(profile)
      const gstReturn = buildGstReturnJson(data, '2026-10') as {
        gstin: string
        fp: string
        b2b: { ctin: string; inv: { inum: string; itms: { itm_det: { txval: number } }[] }[] }[]
        b2cs: { pos: string; txval: number; sply_ty: string }[]
        hsn: { hsn_b2b: unknown[]; hsn_b2c: unknown[] }
      }

      expect(gstReturn).toMatchObject({
        gstin: '19AAAAA0000A1Z5',
        fp: '102026',
        b2b: [
          {
            ctin: '19BBBBB0000B1Z6',
            inv: [{ inum: 'INV-001', itms: [{ itm_det: { txval: 1000 } }] }]
          }
        ],
        b2cs: [{ pos: '19', txval: 200, sply_ty: 'INTRA' }]
      })
      expect(gstReturn.hsn.hsn_b2b).toHaveLength(1)
      expect(gstReturn.hsn.hsn_b2c).toHaveLength(1)

      const workbook = buildGstReturnWorkbook(data, '2026-10')
      expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
        'GSTR1 Report',
        'b2b,sez,de',
        'b2cl',
        'b2cs',
        'cdnr',
        'cdnur',
        'exp',
        'at',
        'atadj',
        'exemp',
        'hsn(b2b)',
        'hsn(b2c)',
        'itemSummary',
        'docs'
      ])
      expect(workbook.getWorksheet('GSTR1 Report')?.getCell('B1').value).toBe('Period')
      expect((await workbook.xlsx.writeBuffer()).byteLength).toBeGreaterThan(0)
    }
  )

  it('rejects invalid reporting months', () => {
    expect(() => buildGstReturnJson(sampleData('medical'), '2026-13')).toThrow(
      'Invalid GST report period'
    )
  })

  it('groups large inter-state B2C invoices and registered credit notes', () => {
    const data = sampleData('fmcg')
    data.rows.push(
      {
        ...data.rows[1],
        documentId: 'b2cl-sale',
        documentNumber: 'INV-003',
        date: '2026-10-14',
        placeOfSupply: '29',
        totalPaise: 15_000_000,
        taxablePaise: 14_285_714,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 714_286
      },
      {
        ...data.rows[0],
        documentId: 'credit-note',
        documentNumber: 'CN-001',
        type: 'sale_return',
        date: '2026-10-20'
      }
    )

    const gstReturn = buildGstReturnJson(data, '2026-10') as {
      b2cl: { pos: string; inv: { inum: string }[] }[]
      cdnr: { ctin: string; nt: { nt_num: string }[] }[]
    }

    expect(gstReturn.b2cl).toMatchObject([{ pos: '29', inv: [{ inum: 'INV-003' }] }])
    expect(gstReturn.cdnr).toMatchObject([{ ctin: '19BBBBB0000B1Z6', nt: [{ nt_num: 'CN-001' }] }])
  })
})
