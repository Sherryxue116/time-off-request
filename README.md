# HR Portal Prototype

This is the first local prototype for a responsive HR Portal. It currently includes:

- Email/password registration
- Admin approval before login
- Admin approval as Employee or Supervisor/Manager
- Super Admin approval as Admin with module-level permissions
- User self-service password change after sign-in
- Admin password reset for employee and supervisor accounts
- SQLite-backed users and policy records
- Admin policy drafts, publishing, SMTP email notifications, retry logs, and employee acknowledgements
- SQLite-backed time off requests, payroll inquiries, and depot routing
- Time off request submission
- Automatic depot-to-approver assignment
- Admin-editable depot approver routing
- Supervisor/Manager leave requests routed to the Office approver
- Same-depot overlapping leave warnings for approvers
- Approval queue for admins and assigned approvers
- Google Workspace integration status tracking for low-cost Sheets, Drive, and Calendar mirroring
- Reserved modules for onboarding and future admin/operation tools

## Run locally

```powershell
cd "E:\HR Portal System"
npm install
node server.mjs
```

Open:

```text
http://127.0.0.1:4173/
```

## Default Super Admin

```text
Email: admin@markhammetal.ca
Password: admin123
```

Super Admin can approve new accounts as Employee, Supervisor/Manager, or Admin. Admin accounts receive selected permissions such as user management, policy management, time off report access, or payroll report access.

## Current data storage

Accounts, policies, policy recipients, email send logs, acknowledgements, leave requests, payroll inquiries, depot approver routing, onboarding placeholders, and sync event logs are stored in SQLite at `data/hr-portal.sqlite` by default.

The app database is the source of truth. Google Sheets, Drive, and Calendar are treated as low-cost mirrors/integrations. Until Google credentials are configured, the app records skipped or queued sync events in Admin > Overview.

If older prototype data exists in browser local storage, Super Admin can import it automatically on sign-in once. The original local data is left untouched.

## SMTP setup

Copy `.env.example` to `.env` and fill in the company mailbox settings before using Send:

```text
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
APP_BASE_URL=http://127.0.0.1:4173
```

If SMTP is not configured, publishing still records the policy and recipient rows, but each email attempt is marked failed with a configuration error. After SMTP is added, use Retry failed in Admin.

## Low-cost Google Workspace setup

These values are optional placeholders for the next integration step:

```text
GOOGLE_SHEETS_SPREADSHEET_ID=
GOOGLE_DRIVE_ROOT_FOLDER_ID=
GOOGLE_CALENDAR_ID=
```

When left blank, requests still save normally in SQLite. The portal logs sync events as skipped so HR can see which Google integrations still need configuration.
