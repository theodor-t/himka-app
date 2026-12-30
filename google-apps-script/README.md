# Google Apps Script database

## User activity journal

Every successful add, edit, or delete made through the CRM is recorded in the
append-only `logs` collection in the same database write. Entries use
the username and role from the verified CRM session and include the time,
record, action, changed field names, and a safe before/after summary. Phone
numbers show only their last two digits; financial values are hidden. Long text
is shortened and collection data such as stock usage is not copied into the
journal. Administrators, managers, and read-only users can view the journal
from **Ещё → Журнал**. Technicians cannot view or edit it.

Existing journal entries are preserved and shown with new events. New audit
events start after this version is deployed; earlier changes cannot be
reconstructed. After changing `Code.gs`, update the deployed Apps Script web app
version so writes are recorded atomically.

## Internal application monitoring

The CRM stores internal monitoring events in a separate `Monitoring Events`
sheet. Client errors, unhandled browser rejections, heartbeat signals, Next.js
API failures, slow requests, authentication failures, and Apps Script 401/500
responses are sent to the authenticated monitoring endpoint. Administrators
and managers can view the HUD from **Ещё → Мониторинг**.

Monitoring events are retained for 365 days. The sheet is separate from the
active JSON database, so ordinary CRM syncs do not download monitoring events.

### Annual audit archive

The active journal keeps events from the most recent 365 days. Older entries
are moved to read-only sheets named `Audit Archive YYYY` in the same
spreadsheet, and the CRM can open them by year from the journal selector.
Archives are kept indefinitely; the script never deletes archived events.
Repeated archive runs are safe and deduplicate entries by event ID. The daily
archive trigger is a backup to normal database writes, which also archive
expired events.

After deploying this `Code.gs`, select `installAuditArchiveTrigger` in the Apps
Script editor and run it once to authorize the daily trigger. Re-running it
does not create a duplicate. The archived sheets are separate from the active
JSON database, so ordinary CRM syncs do not download them. They remain in the
same spreadsheet and therefore still count toward that spreadsheet's overall
storage limit.

### Automatic database backups and restore verification

Run `installDatabaseBackupTrigger` once from the Apps Script editor and approve
the time-driven trigger. It creates one JSON backup per day at 02:00 in the
private Google Drive folder `ANGEL DETAILING — Database Backups`. The backup
function immediately restores the JSON into a separate verification sheet
inside the same Spreadsheet and compares it with the original database.

The verification sheet is a restore test, not the live Database sheet. A
successful backup therefore proves that the file can be parsed, validated,
restored to a sheet, and read back. Production restore remains a deliberate
manual operation: inspect the backup, restore it to a test sheet first, then
replace the live Database sheet only after reviewing the restored data.

The trigger never deletes old backup files. Retention and monthly manual
restore drills should be documented separately; automatic deletion is
intentionally disabled.

## Expired appointment windows

The API removes expired free windows during database reads and writes. To also
remove them while nobody has the CRM open, run `installWindowExpirationTrigger`
once from the Apps Script editor and authorize the time-driven trigger. It runs
`cleanupExpiredWindows` hourly. Re-running the installer does not create a
duplicate trigger.

Each removed window receives one `Система` entry in the `logs` collection.

## Smart notifications

The CRM refreshes rule-based notifications when an employee opens the app. To
keep monitoring while nobody is signed in, configure these Apps Script
**Script properties**:

- `NOTIFICATION_REFRESH_URL`: the deployed CRM URL followed by
  `/api/notifications/refresh`
- `NOTIFICATION_CRON_SECRET`: the same randomly generated secret configured as
  `NOTIFICATION_CRON_SECRET` in the CRM hosting environment

Run `installSmartNotificationTrigger` once and approve the time-driven trigger.
It calls the protected CRM endpoint hourly. The CRM uses verified database
facts for the rules and sends only anonymized metrics to Gemini for optional
explanations. If Gemini is unavailable, rule-based alerts remain available.
`mergeNotifications` updates only the notification collection under the script
lock, preserving concurrent edits to other CRM data and legacy read receipts.
Gemini requests are also globally limited to one every five minutes by the
Apps Script lock and Script Properties.

After changing `Code.gs`, update the deployed Apps Script web app version before
installing the trigger. Resolved notification records are retained for 180 days.

## Migrating legacy `AUTOSPA_DB` data

If the current script stores its database in the `AUTOSPA_DB` Script Property,
copy the updated `Code.gs` into that same Apps Script project and save it. Before
deploying, select `migrateLegacyAutospaDb` in the function list and run it once.
The function validates the legacy JSON and copies it into the configured
spreadsheet's `Database` sheet. It refuses to overwrite a non-empty `Database`
sheet and keeps `AUTOSPA_DB` unchanged as a backup. Review the execution log for
the migration result, then update the existing web app deployment to a new
version.

## Inspection photos

Vehicle inspection photos are kept in a private Google Drive folder; only file
metadata and IDs are stored in the database. Deploy the Apps Script web app again
after updating `Code.gs`, then authorize its Google Drive access when prompted.
The script creates a private `ANGEL DETAILING — Осмотры` folder automatically
and saves its ID in the `INSPECTION_FOLDER_ID` script property. If setting that
property manually, use a folder that is not shared.

The CRM accepts JPEG, PNG, and WebP images up to 5 MB each, with up to 10 photos
per inspection. File viewing and upload require an authenticated CRM session.

## AI chat history and attachments

AI chats are stored separately from the CRM's single-cell JSON database. The
Apps Script creates `AI Chat Conversations`, `AI Chat Messages`, and
`AI Chat Attachments` sheets on first use. Every record is scoped to the
authenticated CRM username; the Next.js API checks ownership when listing,
opening, renaming, deleting, or sending a message in a conversation.

Chat attachments are uploaded by the Next.js server to Gemini Files API. Apps
Script stores only the Gemini URI and expiry metadata in `AI Chat Attachments`;
it does not store AI chat files in Google Drive. Gemini automatically deletes
uploaded files after 48 hours, and deleting a conversation also requests
immediate deletion. The application cannot download or preview originals from
Gemini, so chat history displays only the filename and expiry. Existing files
from the previous Drive-based chat storage are not migrated and will appear
unavailable. The attachment sheet adds an `expiresAt` column automatically.

After changing `Code.gs`, update the deployed Apps Script web app version and
authorize Google Sheets access. Google Drive access is still used for vehicle
inspection photos only. Existing `API_KEY` and spreadsheet settings remain in
place; no additional secret is exposed to the browser. Chat metadata remains
until an employee deletes the conversation. Localhost preview uses in-memory
storage and is not a persistence test for production.
