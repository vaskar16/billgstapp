# ক্যাশবাক্স — GST billing and stock, together

## Short description

ক্যাশবাক্স helps small businesses manage day-to-day billing, inventory, customers, and suppliers from one desktop workspace. It includes local user access, GST-oriented reports, invoice PDFs, and data backup tools.

## Customer-facing feature text

Keep everyday billing and stock records together. ক্যাশবাক্স brings your item catalog, customer and supplier details, sales, purchases, and inventory movements into a desktop application built for local use. Finalizing sales and purchases records the document and its stock movement together, while tax amounts are calculated from configured item rates and state information.

Choose an FMCG/retail, pharmacy, or jewellery profile during setup to apply starter labels and defaults. Jewellery businesses can maintain effective-dated gold and silver rates and use item weight, purity, making, wastage, and stone charges to calculate sales. Review business activity from the dashboard, export a GST register to Excel, and prepare stock statements in PDF or Excel. A5 invoice PDFs can be saved and printed from a PDF viewer.

Protect access with Owner, Manager, and Staff accounts. Owners manage users and backups; one-time recovery codes help users reset forgotten passwords. Create a database backup from the app and restore a validated backup if needed. The GitHub update client can check and install published software releases once the release repository has been configured.

ক্যাশবাক্স helps organize business records; it does not replace professional tax advice or certify stock valuation. Confirm GST settings and bank-report valuation with your accountant or other qualified professional.

## Included features

- **Local user accounts and roles:** Owner controls user accounts and system administration. Manager can operate the business, export reports, and check updates. Staff can use routine billing and record workflows. All users share the same local business data.
- **Password recovery:** Each new account receives a one-time recovery code. A user can regenerate their code after signing in, or reset a forgotten password with the saved code. Owners can reset another user's password and issue a replacement code.
- **Business profiles:** FMCG/retail, pharmacy, or jewellery presets, business name, GSTIN/state code, and composition-scheme flag.
- **Items and parties:** Catalog, pricing, HSN, units, tracking mode, GST rates, customers, suppliers, and opening balances.
- **Sales, purchases, and stock:** Finalized sales/purchases record stock movements; batch-tracked purchase entries accept lot and expiry details.
- **Audited bill corrections:** Owners and Managers can edit eligible finalized sales and purchases with a required reason. Linked payments, returns, old-gold exchange credits, and custom-order invoices block edits; each change preserves before/after snapshots and actor history.
- **Audited stock adjustments:** Owners and Managers can record reasoned stock increases/decreases outside bills. Tracked stock adjustments require a new lot for increases or an available lot for decreases, and stock cannot be reduced below available/reservation-protected quantities.
- **Jewellery billing:** Define metal, purity, gross/net weight, HUID, making, wastage, and stone charges per item. Maintain dated gold/silver rates; jewellery sale prices are calculated using the latest matching rate effective on the invoice date. Saved invoices and A5 PDFs include the rate and price breakdown.
- **Old-gold exchange:** Capture the customer's old metal, purity, gross/net weight, HUID, effective rate, and deduction on a sale. The net value is recorded as an exchange credit after GST on new items; no automatic GST is calculated on old gold.
- **Custom orders:** Create customer orders against available catalog stock, reserve that stock, collect an advance, then fulfill the order into a sale invoice. Cancelling an order releases its reservation.
- **Repair register:** Issue repair tickets with received weight and promised date; track karigar handoff, returned weight, ready/delivered status, charges, advances, and collections. Print A5 customer slips.
- **Daily operations:** Record categorized expenses, customer collections, supplier payments, and on-account advances with cash, UPI, card, bank, or cheque modes.
- **Automatic vouchers:** Expenses, receipts, and supplier payments receive sequential fiscal-year numbers; A5 PDF vouchers can be saved or printed.
- **Returns:** Create partial credit notes for sales or debit notes for purchases against original finalized bills. Tax components reverse proportionally, sale returns restore the original sold stock lots, and supplier returns require the corresponding stock to remain available.
- **Party history and balances:** Review party statements, current net receivable/payable balances, and FIFO 0–30/31–60/61–90/90+ day ageing.
- **Expense summaries:** Review today's and this month's totals grouped by category and print recent expense vouchers.
- **GSTR-1 report exports:** Choose a reporting month and export sales and sales returns to the attached multi-sheet Excel layout or GST JSON layout in FMCG/retail, pharmacy, and jewellery profiles.
- **Stock report export:** Save the current stock statement to Excel or PDF. The report includes quantity, item, HSN/SKU, current purchase rate, and indicative stock value.
- **A5 invoice PDF:** Save a finalized sale or purchase document as an A5 PDF suitable for printing.
- **Backup and restore:** Save a consistent SQLite backup through the app. Restore validates the database and creates a safety copy of current data before replacement.
- **GitHub release updates:** Check for and download a published application update. A GitHub repository URL must be configured at release build time.
- **Keyboard shortcuts:** Ctrl+K focuses item search, F2 focuses the line selector during billing, F4 focuses payment, and F9 submits the current sale or purchase.

## Important scope notes

The application is local-first: there is no cloud synchronization of customer/business records. Users on the same installation share the same business database; roles control application actions, not per-customer data visibility. The local SQLite file is not encrypted by the app. Recovery codes and backups contain sensitive access/business information and must be stored securely.

Bill corrections recalculate taxes from current item tax configuration (and jewellery rates effective on the edited invoice date), rather than preserving a historical tax-rate snapshot. Bills linked to payments, returns, old-gold exchange credits, or custom-order fulfillment cannot be edited. Payment, expense, receipt, and return vouchers do not yet have edit workflows.

The GitHub update flow remains inactive until a release repository is configured and the required release assets are published. Stock valuation is calculated from current item purchase prices and is not a bank-certified or audited valuation. Profile presets are starter defaults, not a complete specialized pharmacy/jewellery compliance module. GST rates and statutory treatment must be reviewed before business use.

The remaining jewellery/accounting plan is not yet implemented: standalone old-gold purchases outside a new-sale exchange, made-to-order stock without reservable inventory, stock sections/transfers, GSTR-3B reports, double-entry ledgers and financial statements, bank reconciliation, depreciation, Tally export, customizable dashboard layouts, or Google Drive/Sheets backup. GSTR-1 exports follow the supplied Excel and JSON layouts, but they are preparation files and do not guarantee statutory correctness or replace professional review. Jewellery rates and pricing are operational features, not a complete jewellery ERP or compliance package. Repair charges are tracked in the repair register but do not generate GST sales invoices or post to a general ledger. Expense, payment, and return entries are not yet posted to a general ledger.
