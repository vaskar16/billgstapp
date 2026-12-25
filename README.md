# ক্যাশবাক্স — GST billing and inventory

ক্যাশবাক্স is a Windows/macOS/Linux desktop billing and inventory application built with Electron, React, TypeScript, SQLite, and ExcelJS. It stores business data locally on the computer; it does not sync customer records to a cloud service.

## Features

- Local user accounts with Owner, Manager, and Staff roles.
- Password recovery using a one-time recovery code.
- Business setup for FMCG/retail, pharmacy, or jewellery profile presets.
- Item, customer, supplier, sales, purchase, and stock records.
- Jewellery item weights, purity, making/wastage/stone charges, effective-dated metal rates, and calculated sale invoices for the jewellery profile.
- Jewellery old-gold exchange credits, stock-reserving custom orders, and repair tickets with A5 slips.
- Expense vouchers, customer receipts, supplier payments, partial sales/purchase returns, and party statements with ageing.
- Sequential expense/payment voucher numbering and printable A5 voucher PDFs.
- Period-based GSTR-1 exports to the attached multi-sheet Excel layout or GST JSON layout, available in FMCG/retail, pharmacy, and jewellery profiles; stock report export to Excel and PDF.
- A5 invoice PDF output that can be printed from a PDF viewer.
- In-app SQLite backup and validated restore with a pre-restore safety copy.
- GitHub Releases update checking, ready to configure when the release repository exists.

See [FEATURE_OVERVIEW.md](./FEATURE_OVERVIEW.md) for product copy and [USER_MANUAL.md](./USER_MANUAL.md) for customer instructions and limitations. The jewellery and financial-accounting modules in `plan.txt` are not all implemented yet; see the scope note in the feature overview.

## Development

```powershell
npm.cmd ci
npm.cmd run dev
```

Run checks:

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

## Build and download installers

```powershell
npm.cmd run build:win
npm.cmd run build:mac
npm.cmd run build:linux
```

Electron Builder writes distributables to `dist`. The Windows build produces an NSIS installer. To distribute a first install, publish the installer as an asset on a GitHub Release; customers can download it from the repository's **Releases** page. GitHub Actions artifacts can be used to share a test build, but they are temporary build downloads and are not the update feed.

The local database remains under `%APPDATA%\billing-app`, separate from the installed application, so installing an update does not replace the customer's business data.

## Publish an update for existing installations

The in-app updater checks GitHub Releases. The release repository URL is compiled into the app at build time. Set it before building the version customers will install:

In PowerShell, before building a release:

```powershell
$env:KASHBAKSH_GITHUB_REPOSITORY = "https://github.com/<owner>/<repo>"
npm.cmd run build:win
```

For each update:

1. Increase the application version in `package.json` and build the installer for each supported operating system. Keep the GitHub repository setting the same as the one compiled into the installed app.
2. Create a **published, non-draft, non-prerelease** GitHub Release for that version. Upload the generated installer and its update metadata from `dist` (for Windows, include `latest.yml` and the installer `.blockmap`). Keep these release assets available; the updater downloads them from GitHub Releases.
3. Tell customers to open the app's update controls and choose **Check for updates**. When the update is downloaded, choose **Restart to install**. For a fresh install, customers download and run the installer from the Releases page instead.
4. Test the published release using an installed copy of the previous version before announcing it. Confirm the update downloads, restarts into the new version, and retains the local data.

This repository does not currently include a GitHub Actions release workflow. You can build locally using the commands above or add an Actions workflow to build and attach installers to a GitHub Release. Merely uploading a build as an Actions artifact does not make it discoverable by the in-app updater; the installer and metadata must be attached to a published GitHub Release. The generic update URL in `electron-builder.yml` is packaging metadata, not a hosted update service.

## Before shipping to customers

1. Replace example publisher/author, homepage, app identity if needed, and platform-specific signing/notarization identity.
2. Configure the GitHub release repository as described above; publish a release and test the complete customer update flow.
3. Run tests, type checks, and lint; test first installation, account/role access, recovery, backup/restore, billing, A5 invoices, exports, and upgrades on a clean machine.
4. Sign installers with a trusted code-signing certificate. Keep signing keys and passwords in a secure release environment.
5. Give customers the installer, release notes, minimum OS requirements, recovery-code handling instructions, and support contact.
6. Confirm GST rates, invoice presentation, and statutory obligations with a qualified tax professional before production use.

Stock valuation in the PDF/Excel report uses current item purchase prices and is indicative, not a certified valuation. Verify physical quantities and valuation methodology before giving a report to a bank.
