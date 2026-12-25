import { writeFile } from 'fs/promises'
import { BrowserWindow, dialog } from 'electron'
import ExcelJS from 'exceljs'
import {
  getAppState,
  getExpenseVoucherDetails,
  getGstExportData,
  getInvoiceDetails,
  getPaymentVoucherDetails,
  getRepairSlipDetails,
  getStockExportRows
} from './db'
import { buildGstReturnJson, buildGstReturnWorkbook } from './gst-report'

interface ExportResult {
  cancelled: boolean
  filePath?: string
}

function escapeHtml(value: string | null | undefined): string {
  return (value ?? '').replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }
    return entities[character]
  })
}

function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`
}

async function savePdf(
  parent: BrowserWindow | undefined,
  title: string,
  html: string,
  pageSize: 'A4' | 'A5',
  landscape = false
): Promise<ExportResult> {
  const options = {
    title,
    defaultPath: `${title.replace(/[^\w-]/g, '-')}.pdf`,
    filters: [{ name: 'PDF document', extensions: ['pdf'] }]
  }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { cancelled: true }

  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await printWindow.webContents.printToPDF({
      pageSize,
      landscape,
      printBackground: true,
      margins: { top: 0.35, bottom: 0.35, left: 0.35, right: 0.35 }
    })
    await writeFile(result.filePath, pdf)
    return { cancelled: false, filePath: result.filePath }
  } finally {
    printWindow.close()
  }
}

export async function exportInvoicePdf(
  id: string,
  parent: BrowserWindow | undefined
): Promise<ExportResult> {
  const invoice = getInvoiceDetails(id)
  const lines = invoice.lines
    .map(
      (line, index) => `<tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(line.description)}${line.hsn ? `<small>HSN ${escapeHtml(line.hsn)}</small>` : ''}${line.jewellery ? `<small>${escapeHtml(line.jewellery.metal)} · ${escapeHtml(line.jewellery.purity)} · Gross ${line.jewellery.grossWeightMg / 1000} g · Net ${line.jewellery.netWeightMg / 1000} g${line.jewellery.huid ? ` · HUID ${escapeHtml(line.jewellery.huid)}` : ''}</small><small>Metal ${rupees(line.jewellery.metalValuePaise)} · Making ${rupees(line.jewellery.makingPaise)} · Wastage ${rupees(line.jewellery.wastagePaise)} · Stones ${rupees(line.jewellery.stoneChargesPaise)}</small>` : ''}</td>
        <td>${line.qtyMilli / 1000} ${escapeHtml(line.unit)}${line.freeQtyMilli ? `<small>+ ${line.freeQtyMilli / 1000} free</small>` : ''}</td>
        <td>${rupees(line.ratePaise)}${line.jewellery ? '/g' : ''}</td>
        <td>${line.taxRateBp / 100}%</td>
        <td class="amount">${rupees(line.lineTotalPaise)}</td>
      </tr>`
    )
    .join('')
  const taxRows = [
    ['Taxable amount', invoice.taxablePaise],
    ...(invoice.cgstPaise ? [['CGST', invoice.cgstPaise] as [string, number]] : []),
    ...(invoice.sgstPaise ? [['SGST', invoice.sgstPaise] as [string, number]] : []),
    ...(invoice.igstPaise ? [['IGST', invoice.igstPaise] as [string, number]] : []),
    ...(invoice.cessPaise ? [['Cess', invoice.cessPaise] as [string, number]] : []),
    ['Total', invoice.grandTotalPaise],
    ...(invoice.oldGoldExchange
      ? [['Old-gold exchange credit', -invoice.oldGoldExchange.creditPaise] as [string, number]]
      : []),
    ...(invoice.cashPaidPaise
      ? [['Cash / other payments', -invoice.cashPaidPaise] as [string, number]]
      : []),
    ['Balance due', invoice.amountDuePaise],
    ...(invoice.customerCreditPaise
      ? [['Customer credit remaining', invoice.customerCreditPaise] as [string, number]]
      : [])
  ]
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(String(label))}</th><td class="amount">${rupees(Number(value))}</td></tr>`
    )
    .join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(invoice.number)}</title>
    <style>
      @page { size: A5 portrait; margin: 11mm; }
      * { box-sizing: border-box; }
      body { color:#172033; font:10px Arial,sans-serif; }
      h1 { margin:0; font-size:20px; } h2 { margin:0 0 5px; font-size:13px; }
      p { margin:4px 0; } .muted { color:#5f6b7b; }
      header { display:flex; justify-content:space-between; border-bottom:2px solid #273c69; padding-bottom:12px; }
      .doc-title { text-align:right; } .parties { display:flex; justify-content:space-between; gap:20px; margin:16px 0; }
      table { width:100%; border-collapse:collapse; } th,td { border-bottom:1px solid #dfe4ec; padding:6px 4px; text-align:left; }
      thead th { background:#f0f3f9; } .amount { text-align:right; white-space:nowrap; }
      td small { display:block; margin-top:3px; color:#657083; } .totals { width:56%; margin:12px 0 0 auto; }
      .totals th,.totals td { border:0; padding:4px; } .totals tr:last-child { border-top:2px solid #273c69; font-size:12px; }
      footer { margin-top:25px; padding-top:9px; border-top:1px solid #dfe4ec; text-align:center; }
    </style></head><body>
    <header><div><h1>ক্যাশবাক্স</h1><h2>${escapeHtml(invoice.businessName)}</h2>
    <p class="muted">${escapeHtml(invoice.businessAddress)}</p><p class="muted">${escapeHtml(invoice.businessPhone)}</p>
    <p class="muted">GSTIN: ${escapeHtml(invoice.businessGstin)} · State: ${escapeHtml(invoice.businessStateCode)}</p></div>
    <div class="doc-title"><h1>${invoice.type === 'sale' ? 'TAX INVOICE' : invoice.type === 'purchase' ? 'PURCHASE' : invoice.type === 'sale_return' ? 'CREDIT NOTE' : 'DEBIT NOTE'}</h1>
    <p><strong>${escapeHtml(invoice.number)}</strong></p><p>Date: ${escapeHtml(invoice.date)}</p></div></header>
    <section class="parties"><div><h2>${invoice.type === 'sale' || invoice.type === 'sale_return' ? 'Bill to' : 'Supplier'}</h2>
    <p>${escapeHtml(invoice.partyName || 'Walk-in customer')}</p><p class="muted">${escapeHtml(invoice.partyAddress)}</p>
    <p class="muted">GSTIN: ${escapeHtml(invoice.partyGstin)}</p></div>
    <div><h2>Place of supply</h2><p>${escapeHtml(invoice.placeOfSupply)}</p></div></section>
    <table><thead><tr><th>#</th><th>Description</th><th>Quantity</th><th>Rate</th><th>GST</th><th class="amount">Amount</th></tr></thead>
    <tbody>${lines}</tbody></table>
    ${invoice.oldGoldExchange ? `<p><strong>Old-gold exchange:</strong> ${escapeHtml(invoice.oldGoldExchange.metal)} ${escapeHtml(invoice.oldGoldExchange.purity)} · gross ${invoice.oldGoldExchange.grossWeightMg / 1000} g · net ${invoice.oldGoldExchange.netWeightMg / 1000} g · rate ${rupees(invoice.oldGoldExchange.ratePerGPaise)}/g · deduction ${rupees(invoice.oldGoldExchange.deductionPaise)} · credit ${rupees(invoice.oldGoldExchange.creditPaise)}${invoice.oldGoldExchange.huid ? ` · HUID ${escapeHtml(invoice.oldGoldExchange.huid)}` : ''}</p>` : ''}
    <table class="totals">${taxRows}</table>
    ${invoice.notes ? `<p><strong>Notes:</strong> ${escapeHtml(invoice.notes)}</p>` : ''}
    <footer class="muted">Generated by ক্যাশবাক্স. Verify tax details before filing.</footer>
    </body></html>`

  return savePdf(parent, invoice.number, html, 'A5')
}

export async function exportPaymentVoucherPdf(
  id: string,
  parent: BrowserWindow | undefined
): Promise<ExportResult> {
  const voucher = getPaymentVoucherDetails(id)
  const direction = voucher.direction === 'receipt' ? 'RECEIPT VOUCHER' : 'PAYMENT VOUCHER'
  const paymentMode =
    voucher.mode === 'old_gold' ? 'Old-gold exchange credit' : String(voucher.mode)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(String(voucher.voucherNo ?? direction))}</title>
    <style>
      @page { size: A5 portrait; margin: 14mm; }
      * { box-sizing: border-box; } body { color:#172033; font:12px Arial,sans-serif; }
      header { border-bottom:2px solid #273c69; padding-bottom:12px; }
      h1 { margin:0 0 5px; font-size:20px; } h2 { margin:18px 0 8px; font-size:15px; }
      p { margin:5px 0; } .muted { color:#657083; } table { width:100%; border-collapse:collapse; margin-top:18px; }
      th,td { border-bottom:1px solid #dfe4ec; padding:9px 5px; text-align:left; }
      td:last-child,th:last-child { text-align:right; } .total { font-size:16px; font-weight:bold; }
      footer { margin-top:35px; border-top:1px solid #dfe4ec; padding-top:9px; text-align:right; }
    </style></head><body>
    <header><h1>${escapeHtml(String(voucher.businessName))}</h1>
      <p class="muted">${escapeHtml(String(voucher.businessAddress ?? ''))}</p>
      <p class="muted">GSTIN: ${escapeHtml(String(voucher.businessGstin ?? ''))} · ${escapeHtml(String(voucher.businessPhone ?? ''))}</p></header>
    <h2>${direction}</h2><p><strong>Voucher:</strong> ${escapeHtml(String(voucher.voucherNo ?? 'Legacy entry'))}</p>
    <p><strong>Date:</strong> ${escapeHtml(String(voucher.date))}</p>
    <p><strong>${voucher.direction === 'receipt' ? 'Received from' : 'Paid to'}:</strong> ${escapeHtml(String(voucher.partyName ?? 'Walk-in customer'))}</p>
    <p><strong>Mode:</strong> ${escapeHtml(paymentMode)}</p>
    <p><strong>Bill:</strong> ${escapeHtml(String(voucher.documentNumber ?? 'On account / advance'))}</p>
    <p><strong>Reference:</strong> ${escapeHtml(String(voucher.reference ?? '—'))}</p>
    <table><tbody><tr><th>Amount</th><td class="total">${rupees(Number(voucher.amountPaise))}</td></tr></tbody></table>
    ${voucher.notes ? `<p><strong>Notes:</strong> ${escapeHtml(String(voucher.notes))}</p>` : ''}
    <footer class="muted">Authorized signature</footer></body></html>`
  return savePdf(parent, String(voucher.voucherNo ?? 'payment-voucher'), html, 'A5')
}

export async function exportExpenseVoucherPdf(
  id: string,
  parent: BrowserWindow | undefined
): Promise<ExportResult> {
  const voucher = getExpenseVoucherDetails(id)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(String(voucher.voucherNo))}</title>
    <style>
      @page { size: A5 portrait; margin: 14mm; }
      * { box-sizing: border-box; } body { color:#172033; font:12px Arial,sans-serif; }
      header { border-bottom:2px solid #273c69; padding-bottom:12px; }
      h1 { margin:0 0 5px; font-size:20px; } h2 { margin:18px 0 8px; font-size:15px; }
      p { margin:5px 0; } .muted { color:#657083; } table { width:100%; border-collapse:collapse; margin-top:18px; }
      th,td { border-bottom:1px solid #dfe4ec; padding:9px 5px; text-align:left; }
      td:last-child,th:last-child { text-align:right; } .total { font-size:16px; font-weight:bold; }
      footer { margin-top:35px; border-top:1px solid #dfe4ec; padding-top:9px; text-align:right; }
    </style></head><body>
    <header><h1>${escapeHtml(String(voucher.businessName))}</h1>
      <p class="muted">${escapeHtml(String(voucher.businessAddress ?? ''))}</p>
      <p class="muted">GSTIN: ${escapeHtml(String(voucher.businessGstin ?? ''))} · ${escapeHtml(String(voucher.businessPhone ?? ''))}</p></header>
    <h2>EXPENSE VOUCHER</h2><p><strong>Voucher:</strong> ${escapeHtml(String(voucher.voucherNo))}</p>
    <p><strong>Date:</strong> ${escapeHtml(String(voucher.date))}</p>
    <p><strong>Category:</strong> ${escapeHtml(String(voucher.category))}</p>
    <p><strong>Payment mode:</strong> ${escapeHtml(String(voucher.mode))}</p>
    <table><tbody><tr><th>Amount</th><td class="total">${rupees(Number(voucher.amountPaise))}</td></tr></tbody></table>
    ${voucher.notes ? `<p><strong>Notes:</strong> ${escapeHtml(String(voucher.notes))}</p>` : ''}
    <footer class="muted">Authorized signature</footer></body></html>`
  return savePdf(parent, String(voucher.voucherNo), html, 'A5')
}

export async function exportRepairSlipPdf(
  id: string,
  parent: BrowserWindow | undefined
): Promise<ExportResult> {
  const repair = getRepairSlipDetails(id)
  const charge = Number(repair.chargePaise)
  const paid = Number(repair.paidPaise)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(String(repair.ticketNo))}</title>
    <style>
      @page { size: A5 portrait; margin: 14mm; }
      * { box-sizing: border-box; } body { color:#172033; font:11px Arial,sans-serif; }
      header { border-bottom:2px solid #273c69; padding-bottom:12px; }
      h1 { margin:0 0 5px; font-size:20px; } h2 { margin:18px 0 8px; font-size:15px; }
      p { margin:6px 0; } .muted { color:#657083; } table { width:100%; border-collapse:collapse; margin-top:16px; }
      th,td { border-bottom:1px solid #dfe4ec; padding:8px 5px; text-align:left; }
      td:last-child,th:last-child { text-align:right; } .total { font-size:14px; font-weight:bold; }
      footer { margin-top:28px; border-top:1px solid #dfe4ec; padding-top:9px; }
    </style></head><body>
    <header><h1>${escapeHtml(String(repair.businessName))}</h1>
      <p class="muted">${escapeHtml(String(repair.businessAddress ?? ''))}</p>
      <p class="muted">${escapeHtml(String(repair.businessPhone ?? ''))} · GSTIN: ${escapeHtml(String(repair.businessGstin ?? ''))}</p></header>
    <h2>REPAIR RECEIPT</h2>
    <p><strong>Ticket:</strong> ${escapeHtml(String(repair.ticketNo))} · <strong>Status:</strong> ${escapeHtml(String(repair.status))}</p>
    <p><strong>Customer:</strong> ${escapeHtml(String(repair.partyName))} · ${escapeHtml(String(repair.partyPhone ?? ''))}</p>
    <p><strong>Received:</strong> ${escapeHtml(String(repair.receivedDate))} · <strong>Promised:</strong> ${escapeHtml(String(repair.promisedDate))}</p>
    <p><strong>Item / work:</strong> ${escapeHtml(String(repair.description))}</p>
    <p><strong>Metal / purity:</strong> ${escapeHtml(String(repair.metal))} / ${escapeHtml(String(repair.purity))}</p>
    <p><strong>Weight in:</strong> ${Number(repair.weightInMg) / 1000} g${repair.weightOutMg ? ` · <strong>Weight out:</strong> ${Number(repair.weightOutMg) / 1000} g` : ''}</p>
    ${repair.karigar ? `<p><strong>Karigar:</strong> ${escapeHtml(String(repair.karigar))}</p>` : ''}
    <table><tbody><tr><th>Estimated / final charge</th><td>${rupees(charge)}</td></tr>
      <tr><th>Collected</th><td>${rupees(paid)}</td></tr>
      <tr><th>Balance</th><td class="total">${rupees(Math.max(0, charge - paid))}</td></tr></tbody></table>
    ${repair.notes ? `<p><strong>Notes:</strong> ${escapeHtml(String(repair.notes))}</p>` : ''}
    <footer class="muted">Keep this slip to collect the repaired item. Final charges may be confirmed by the shop.</footer>
    </body></html>`
  return savePdf(parent, String(repair.ticketNo), html, 'A5')
}

function addWorksheet(
  workbook: ExcelJS.Workbook,
  name: string,
  headers: string[],
  rows: (string | number)[][]
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name)
  sheet.addRow(headers)
  rows.forEach((row) => sheet.addRow(row))
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + headers.length)}1` }
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF273C69' } }
  sheet.columns.forEach((column) => {
    column.width = Math.min(
      32,
      Math.max(
        12,
        ...sheet.getColumn(column.number ?? 1).values.map((value) => String(value ?? '').length + 2)
      )
    )
  })
  return sheet
}

async function exportWorkbook(
  parent: BrowserWindow | undefined,
  title: string,
  workbook: ExcelJS.Workbook
): Promise<ExportResult> {
  const options = {
    title,
    defaultPath: `${title.replace(/[^\w-]/g, '-')}.xlsx`,
    filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
  }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { cancelled: true }
  await workbook.xlsx.writeFile(result.filePath)
  return { cancelled: false, filePath: result.filePath }
}

export async function exportGstExcel(
  parent: BrowserWindow | undefined,
  period: string
): Promise<ExportResult> {
  const data = getGstExportData(period)
  const workbook = buildGstReturnWorkbook(data, period)
  return exportWorkbook(parent, `GSTR1-${period}`, workbook)
}

export async function exportGstJson(
  parent: BrowserWindow | undefined,
  period: string
): Promise<ExportResult> {
  const data = getGstExportData(period)
  const options = {
    title: 'Save GSTR-1 JSON',
    defaultPath: `GSTR1-${period}.json`,
    filters: [{ name: 'JSON return file', extensions: ['json'] }]
  }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { cancelled: true }
  const gstReturn = buildGstReturnJson(data, period)
  await writeFile(result.filePath, `${JSON.stringify(gstReturn, null, 2)}\n`, 'utf8')
  return { cancelled: false, filePath: result.filePath }
}

function stockRows(): {
  name: string
  sku: string
  hsn: string
  unit: string
  quantity: number
  purchaseRate: number
  value: number
}[] {
  return getStockExportRows().map((row) => ({
    name: String(row.name),
    sku: String(row.sku ?? ''),
    hsn: String(row.hsn ?? ''),
    unit: String(row.unit),
    quantity: Number(row.quantityMilli) / 1000,
    purchaseRate: Number(row.purchasePricePaise) / 100,
    value: Number(row.stockValuePaise) / 100
  }))
}

export async function exportStockExcel(parent: BrowserWindow | undefined): Promise<ExportResult> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ক্যাশবাক্স'
  const sheet = addWorksheet(
    workbook,
    'Stock Report',
    ['Item', 'SKU', 'HSN', 'Unit', 'Quantity', 'Purchase Rate (₹)', 'Stock Value (₹)'],
    stockRows().map((row) => [
      row.name,
      row.sku,
      row.hsn,
      row.unit,
      row.quantity,
      row.purchaseRate,
      row.value
    ])
  )
  sheet.getColumn(6).numFmt = '₹#,##0.00'
  sheet.getColumn(7).numFmt = '₹#,##0.00'
  return exportWorkbook(parent, 'stock-report', workbook)
}

export async function exportStockPdf(parent: BrowserWindow | undefined): Promise<ExportResult> {
  const business = getAppState() as { business?: { name?: string; gstin?: string | null } }
  const stock = stockRows()
  const rows = stock
    .map(
      (row) => `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.sku)}</td>
      <td>${escapeHtml(row.hsn)}</td><td>${escapeHtml(row.unit)}</td>
      <td class="number">${row.quantity.toLocaleString('en-IN')}</td>
      <td class="number">${rupees(Math.round(row.purchaseRate * 100))}</td>
      <td class="number">${rupees(Math.round(row.value * 100))}</td></tr>`
    )
    .join('')
  const totalValue = stock.reduce((sum, row) => sum + row.value, 0)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Stock report</title>
    <style>@page{size:A4 landscape;margin:12mm}body{font:10px Arial,sans-serif;color:#172033}
    h1{margin-bottom:4px}p{color:#5f6b7b}table{width:100%;border-collapse:collapse;margin-top:18px}
    th,td{border:1px solid #dfe4ec;padding:6px;text-align:left}th{background:#edf1f8}
    .number{text-align:right;white-space:nowrap}.total{font-weight:bold;background:#f4f6fa}
    footer{margin-top:20px;color:#667085;font-size:9px}</style></head><body>
    <h1>ক্যাশবাক্স — Stock statement</h1>
    <p>${escapeHtml(business.business?.name)} · GSTIN: ${escapeHtml(business.business?.gstin)} ·
    Generated: ${new Date().toLocaleDateString('en-IN')}</p>
    <table><thead><tr><th>Item</th><th>SKU</th><th>HSN</th><th>Unit</th><th>Quantity</th>
    <th>Purchase rate</th><th>Stock value</th></tr></thead><tbody>${rows}
    <tr class="total"><td colspan="6">Indicative total stock value (at current purchase rates)</td>
    <td class="number">${rupees(Math.round(totalValue * 100))}</td></tr></tbody></table>
    <footer>Stock quantities are derived from recorded movements. Values are indicative estimates, not an audited or bank-certified valuation. Verify physical stock and valuation methodology before submission.</footer>
    </body></html>`
  return savePdf(parent, 'stock-report', html, 'A4', true)
}
