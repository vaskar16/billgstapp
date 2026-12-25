# ক্যাশবাক্স User Manual

## 1. First launch and owner setup

Install the package supplied by your software provider, then start **ক্যাশবাক্স** from its desktop or Start menu shortcut.

1. Enter the owner's display name and choose a username (3–40 letters/numbers, dots, underscores, or hyphens).
2. Set and confirm a password of at least 10 characters.
3. ক্যাশবাক্স shows a one-time recovery code. Save it somewhere private and separate from the computer. Do not share it except when securely helping that account holder recover access.
4. Select **I have saved the code** to continue to business setup.
5. Enter the business name, optional GSTIN, and state code. If a GSTIN is supplied, its first two digits must match the state code.
6. Choose **FMCG & retail**, **Pharmacy**, or **Jewellery** and set the composition-scheme option only if applicable. These profiles apply starter defaults; the jewellery profile also enables weight-based jewellery item and metal-rate workflows described below.
7. Select **Create my workspace**.

Existing installations keep their database in `%APPDATA%\billing-app` on Windows so the application rename does not move or discard existing records. After upgrade, the previous owner can sign in using the owner name as the migrated username. If the old name contains spaces, enter it as before.

## 2. Sign in, recover, and sign out

- On each launch, sign in with your username and password.
- If you forget the password, select **Forgot password? Use recovery code**, enter your username and saved recovery code, then choose a new password. A replacement recovery code is shown; save it and discard the old code.
- If signed in, **Users & data → My password recovery** lets you replace your recovery code after confirming your current password. This is also how an existing account created before recovery codes were added can set one up.
- To sign out, select the circular profile button at the top-right and choose **Log out**. Logging out does not delete data.

If a user loses both their password and recovery code, an Owner can reset their password from **Users & data** and securely provide the temporary password and new recovery code. If the only Owner loses both, contact your application administrator before changing or deleting database files.

## 3. User accounts and roles

Owners open **Users & data** from the profile menu or sidebar. They can add accounts, assign roles, activate/deactivate accounts, and reset another account's password. New users receive a one-time recovery code when their account is created.

- **Owner:** Full access, user administration, database backup/restore, report exports, and updates.
- **Manager:** Routine business workflows, report exports, and update checks. Managers cannot administer users or restore data.
- **Staff:** Routine billing and business record workflows. Staff cannot manage users, restore backups, export the GST/stock reports, or check/install app updates.

All roles use the same local business data; roles restrict application actions, not per-customer data visibility. Choose unique passwords and share initial passwords/recovery codes through a secure channel.

## 4. Main workspace

The left navigation opens:

- **Overview:** sales, purchases, inventory, outstanding summary, and recent documents.
- **New sale:** create a customer invoice or walk-in sale.
- **New purchase:** record a supplier purchase and stock receipt.
- **Items & stock:** view item details and current stock; add items.
- **Customers & suppliers:** view and add party records.
- **Metal rates:** enter effective-dated gold and silver rates for a jewellery business.
- **Jewellery work:** review old-gold exchange history, place/fulfill custom orders, and manage repair tickets.
- **GST reports:** summary cards and finalized document register, with export and invoice PDF actions for Owners and Managers.
- **Users & data:** account/system tools for Owners and update checks for Managers.

The search field filters the item catalog when you are on **Items & stock**. The refresh button reloads workspace data.

## 5. Set up items and parties

### Items

1. Open **Items & stock** → **Add item**.
2. Enter the item name; SKU and HSN are optional.
3. Choose a base unit and enter sale price, purchase price, optional MRP, GST rate, stock tracking mode, and minimum stock.
4. Save the item. The GST rate must be configured in the app.

Current stock is derived from finalized stock movements. Purchases increase stock and sales decrease it. Items below their minimum appear as low stock. The current interface supports adding items but does not expose edit/deactivate workflows.

For a jewellery business, the item form also asks for metal, purity, gross and net weight, optional HUID, making-charge method/value, wastage percentage, and stone charges. Enter weights in grams; the app stores them in milligrams. Ensure net metal weight does not exceed gross weight. The item’s sale value is calculated from this data and the effective metal rate rather than a fixed sale price.

Open **Metal rates** to save an effective date, metal, purity, and price per gram. Rates are matched by metal and purity and the latest rate dated on or before the invoice date is used. Enter rates for every purity you sell; a missing rate prevents the sale from being finalized.

### Customers and suppliers

1. Open **Customers & suppliers** → **Add party**.
2. Choose customer, supplier, or both, then enter the name and any GSTIN, state, phone, address, and opening balance.
3. Save the party.

GSTIN must match the expected 15-character format, and its state prefix must match the party state. Suppliers are selectable on purchases; customers (or parties marked both) are selectable on sales.

## Jewellery workflows: old-gold exchange, custom orders, and repairs

These workflows are available from **Jewellery work** only in the jewellery profile.

### Old-gold exchange

1. Set the gold/silver rate and purity for the invoice date in **Metal rates**.
2. Start a **New sale**, select a named customer, and add the new jewellery items.
3. Enable **Old-gold exchange**, enter the old ornament's metal, purity, gross/net weight, optional HUID, and any deduction.
4. Review the rate-based exchange credit, then finalize the sale.

The exchange value is recorded as a separately numbered customer credit and deducted from the invoice amount due after GST on the new items; the old ornament itself receives no automatic GST calculation. The invoice and exchange history retain the weight, rate, deduction, and credit. This workflow records an exchange against a new sale; it does not support a standalone cash purchase of old gold.

### Custom orders

1. Open **Jewellery work → Custom orders** and select a customer and catalog item.
2. Enter the customization, quantity, quoted rate, estimated final total, promised date, and any advance/payment mode.
3. Save the order. The app reserves that quantity from available stock and records the advance as a customer receipt.
4. Use **Fulfill** on the placed order to create its sale invoice. The reservation is consumed and the order advance is linked to the invoice; any excess advance remains a customer credit. Use **Cancel** to release reserved stock. An advance on a cancelled order remains on the customer's account for future settlement.

Orders reserve existing catalog stock only. They do not yet support custom production without stock on hand, multi-item order lines, or a separate workflow for supplier/manufacturing costs.

### Repair tickets

1. Open **Jewellery work → Repairs**, choose the customer, describe the work, enter metal/purity, weight received, estimated charge, and promised date. An advance can be collected when the ticket is created.
2. Save and print the **A5 slip** for the customer.
3. Enter the karigar name and select **Issue to karigar**. When the item returns, enter its weight-out and select **Receive back / mark ready**.
4. Record any repair collections against the remaining charge, then select **Mark delivered**.

The repair register highlights overdue jobs and displays status, weight-in/out, charges, amount collected, and balance. Repair records are standalone operational records: delivery does not create a sales invoice, calculate GST, or post a ledger entry.

## 6. Record a purchase

1. Open **New purchase**, select a supplier, and set the document date.
2. Choose an item. Its purchase price is the starting rate; adjust the rate and quantity as needed.
3. Select **Add line**. For batch-tracked items, include lot and expiry details where applicable. Free quantity and discount are optional.
4. Add other lines, enter any amount paid now, choose a payment method, and add an optional note.
5. Review the details and choose **Finalize purchase**.

The finalized purchase saves the document and adds stock. Check the supplier, date, lines, and amounts before finalizing.

## 7. Create a sale

1. Open **New sale**, choose a customer or leave the party blank for a walk-in sale, and set the date.
2. Select an item, confirm quantity and sale rate, add any discount/free quantity, and select **Add line**.
3. Add other lines as needed. Enter any payment received and choose a method.
4. Review the summary and select **Finalize invoice**.

Finalization applies configured GST calculations and updates stock. Finalized documents are immutable in this version; use the return workflow described in section 14 for eligible corrections.

For jewellery items, confirm that the displayed metal rate matches the invoice date and item purity. The app computes the metal value, making charge, wastage, and stone charge, then applies the item GST rate. The saved invoice retains the weights, purity, optional HUID, rate, and price components.

## 8. Print/save an A5 invoice PDF

1. Open **GST reports** and find the finalized document in the register.
2. Select **A5 PDF** on its row.
3. Choose where to save the PDF.
4. Open the saved file in a PDF viewer and print it using A5 paper settings.

Both finalized sales and purchases can be saved as A5 PDFs. Jewellery sale PDFs include gross/net weight, purity, HUID when supplied, metal rate, and making/wastage/stone amounts. Review the printed output and tax details; the app does not directly control the printer's paper stock or print settings.

## 9. Download GST and stock reports

Open **GST reports**, choose the **Reporting month**, then select one of the GSTR-1 export options:

- **GSTR-1 Excel** saves a workbook using the attached GSTR-1 layout, with invoice, B2B/B2C, credit-note, HSN, and document-issue worksheets.
- **GSTR-1 JSON** saves a structured return file using the attached GST JSON format.
- **Stock Excel** saves item, SKU/HSN, unit, quantity, purchase rate, and indicative stock value.
- **Stock PDF** saves a landscape PDF statement with the same core stock information.

GSTR-1 exports include finalized outward sales and sales returns for the chosen calendar month. Purchase documents are not outward supplies and are excluded. Export options are available for FMCG/retail (wholesaler), pharmacy, and jewellery profiles. GST report layouts are provided for preparation and review; verify the data and applicable filing requirements with your tax professional before uploading or filing. Stock value is calculated from current item purchase prices. It is an estimate, not an audited or bank-certified valuation. Verify physical quantities and valuation method before submitting the report to a bank.

GST exports do not submit a return to the GST portal or perform a filing. Confirm rates, periods, place of supply, and statutory treatment with a qualified tax professional before relying on an export for compliance.

## 10. Back up and restore data

Owners open **Users & data**:

1. Select **Create backup** and choose a secure location for the `.db` backup file.
2. Keep more than one backup copy, preferably on separate protected storage. Backups contain sensitive business and account data.
3. To restore, select **Restore backup**, confirm replacement, and choose a valid ক্যাশবাক্স database backup.
4. The app validates the selected database and automatically creates a safety copy of the current data before replacement. After restore, you are signed out and must sign in using an account included in the restored backup.

Do not delete or manually replace `%APPDATA%\billing-app\billing.db` while the app is running. Keep backups private and periodically test that a backup can be restored.

## 11. Check customer app updates

Owners and Managers can select **Check for updates** in **Users & data**. The update client checks the configured GitHub Releases repository, downloads a published update, then offers **Restart to install**.

The release repository has not yet been provided/configured in this build. Until the software provider configures it and publishes release metadata/installers, the app will report that updates are not configured. This checks for software updates only; it does not sync customer/business records between devices.

## 12. Keyboard shortcuts

| Shortcut                   | Action                           |
| -------------------------- | -------------------------------- |
| Ctrl+K (or Cmd+K on macOS) | Focus item search                |
| F2 on a sale/purchase      | Focus line-item selector         |
| F4 on a sale/purchase      | Focus payment amount             |
| F9 on a sale/purchase      | Submit/finalize current document |
| Esc                        | Dismiss the current notice       |

The form still validates required fields when a shortcut is used.

## 13. Data protection and limitations

Business and user records are stored in a local SQLite database. Passwords and recovery codes are stored as salted hashes, but the database itself is not encrypted by the app. A local app password is not a substitute for OS user accounts, device encryption, or physical security.

Profile presets provide starter defaults, not proof of pharmacy/jewellery regulatory compliance. Jewellery pricing and the old-gold exchange, custom-order, and repair workflows are operational features, not a complete jewellery ERP. The app currently has no cloud record synchronization, direct GST portal filing, or per-user data separation. Confirm business, GST, invoice, and stock valuation requirements with qualified professionals before relying on records for statutory or bank purposes.

## 14. Expenses, payments, collections, and returns

Open **Expenses & payments** from the left navigation. Its tabs provide these workflows:

- **Expenses:** Enter the date, category, amount, payment mode, and optional notes. Categories are created by entering their names and are suggested later. The page shows today's and current-month totals grouped by category, plus recent numbered expense vouchers. Select **A5 PDF** to save or print a voucher.
- **Payments & collections:** Choose a customer collection or supplier payment, then enter the party, date, amount, payment mode, and optional reference/notes. Link it to an open sale/purchase bill for a partial or full bill payment, or select **On account / advance** for an advance. A bill-linked payment cannot exceed that bill's remaining amount. Each receipt or payment gets a fiscal-year voucher number and can be saved as an A5 PDF.
- **Sales / purchase returns:** Select a finalized original bill and enter return quantities for its remaining billed quantities. A sales return creates a credit note and restores the original sold stock lots. A supplier return creates a debit note and is allowed only if the corresponding stock is still available. Tax is reversed proportionally from the original bill. Return notes appear in the GST document register and can be saved as A5 PDFs there.
- **Party balances & history:** Review the net balance for each party and open its statement. Positive balances are receivables; negative balances are payables. Ageing applies receipts/returns and supplier payments/debit notes to older open bills first. Opening balances have no original due date, so their age is not separately verifiable.

These are operational registers, not a double-entry accounting system. Expense, receipt, and payment vouchers are not yet posted to formal ledgers. This release also does not yet include sectioned stock transfers, GSTR-3B, certified filing-ready returns, trial balance/financial statements, bank reconciliation, depreciation, Tally export, dashboard customization, or Google Drive/Sheets backup.

## 15. Manager bill edits and stock adjustments

Owners and Managers can correct eligible finalized bills from **Reports**:

1. Find the bill in the **Document register** and select **Edit**. The action appears only for bills eligible for editing.
2. Update the date, party, items, quantities, prices, discounts, free quantities, and notes as needed.
3. Enter a reason for the change and select **Save bill changes**. Previous edits show the responsible user, time, and reason.

Bills with linked payments or returns cannot be edited. Bills with old-gold exchange credits or custom-order fulfillment are also locked against edits. If a bill cannot be edited, use the appropriate correction workflow rather than changing the underlying records. Editing recalculates GST from the items' currently configured tax rates; jewellery sale pricing uses the metal rate effective on the edited bill date. Review the revised bill and its tax treatment before relying on it for filing.

To correct inventory independently, open **Items & stock** and choose **Adjust stock**. Select the item, increase or decrease, date, quantity, and a reason. Tracked items require a lot/batch for an increase or a specific available lot for a decrease. The app prevents a decrease below unreserved available stock. Each adjustment is recorded with the responsible user and appears in **Stock adjustment history**; use purchase and sales documents for ordinary stock receipts and issues.
