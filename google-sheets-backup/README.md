# UR ISP Google Sheets Read-only Backup

Owner account: **projet.digitalsolutions@gmail.com**

## Architecture
- Supabase remains the only source of truth.
- One spreadsheet is created per ISP in the Owner's Google Drive.
- Each ISP spreadsheet has one tab per backed-up table.
- Current active ISP Admin receives Viewer access only.
- When the active Admin Gmail changes, the worker grants Viewer to the new email and removes the previously recorded Admin viewer. The spreadsheet ID and existing data remain unchanged.
- Database changes are queued in Supabase; the Apps Script worker processes them every minute. Deletes are represented by a `_deleted=TRUE` tombstone so the backup retains evidence of the deleted row.
- Existing rows were queued for the initial snapshot during database setup.

## Tables included
customers, tickets, ticket_reports, finance_invoices, finance_payments, finance_ledger, inventory, inventory_movements, hardware_orders, pppoe_accounts, pppoe_assignments, isp_billing_settings, finance_invoice_counters, monthly_usage, internet_packages, audit_logs.

The backup stores database row values and attachment references/URLs; it does not copy the underlying image/receipt files themselves.

## One-time Owner setup
1. Sign in to Google Apps Script as **projet.digitalsolutions@gmail.com** and create a new project.
2. Copy `Code.gs` from this folder into the Apps Script editor.
3. In Project Settings → Script Properties, add:
   - `SUPABASE_URL` = `https://tnwpqqaqngeaijxzrdvo.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY` = the project's **service_role/secret key** (never the publishable/anon key). Do not share it or put it in GitHub.
   - `BACKUP_OWNER_EMAIL` = `projet.digitalsolutions@gmail.com`
4. Run `setupBackup()` once and approve the Google permissions. This creates a one-minute time trigger and enables the backup queue.
5. Keep the Apps Script project owned by the Owner Gmail. Do not share edit access to ISP admins.

## Important
- The Supabase migration creates the queue and triggers, and pre-queues a snapshot. The backup remains disabled until the Owner completes step 4.
- Do not paste the service_role key into ChatGPT, GitHub, or the portal's frontend.
- Apps Script quotas and Google Drive sharing policies apply. Check Apps Script Executions if a sync error occurs.
