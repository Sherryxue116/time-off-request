import "dotenv/config";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";

const root = process.cwd();
const port = Number(process.env.PORT || 4173);
const dbPath = process.env.DB_PATH || join(root, "data", "hr-portal.sqlite");
const sessions = new Map();
const ADMIN_PERMISSIONS = [
  "manage_users",
  "manage_depot_routing",
  "view_all_time_off",
  "approve_time_off",
  "view_onboarding",
  "manage_onboarding",
  "view_payroll_reports",
  "export_reports",
  "manage_policies"
];

const DEFAULT_DEPOT_APPROVERS = [
  { depot: "Office", name: "Brandon", email: "brandon@markhammetal.ca", backupEmail: "" },
  { depot: "Richmond Hill Depot", name: "Perry", email: "pliu@markhammetal.ca", backupEmail: "" },
  { depot: "Bentley Depot", name: "Steven", email: "markhamindustriescorp@gmail.com", backupEmail: "" },
  { depot: "Brampton Depot", name: "Mark", email: "mark@markhammetal.ca", backupEmail: "" },
  { depot: "Whitby Depot", name: "Raymond", email: "rlu@markhammetal.ca", backupEmail: "" },
  { depot: "Markham Motor", name: "Brandon", email: "brandon@markhammetal.ca", backupEmail: "" },
  { depot: "Milner Depot", name: "William", email: "scarborough@myrecycling.ca", backupEmail: "" },
  { depot: "Cobourg Depot", name: "Aaron", email: "aaron.hall@markhammetal.ca", backupEmail: "" },
  { depot: "Howden Depot", name: "Carlos", email: "howdenrecycling@gmail.com", backupEmail: "" },
  {
    depot: "Other (please specify details in the Reason for Leave section)",
    name: "Sherry",
    email: "sxue@markhammetal.ca",
    backupEmail: ""
  }
];

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

await mkdir(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec("PRAGMA foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    role TEXT NOT NULL DEFAULT 'employee',
    permissions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS policies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    body TEXT NOT NULL,
    effective_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT,
    FOREIGN KEY (created_by) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS policy_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    policy_id INTEGER NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (policy_id) REFERENCES policies(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS policy_recipients (
    policy_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    email_status TEXT NOT NULL DEFAULT 'pending',
    email_error TEXT,
    sent_at TEXT,
    acknowledged_at TEXT,
    PRIMARY KEY (policy_id, user_id),
    FOREIGN KEY (policy_id) REFERENCES policies(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    policy_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (policy_id) REFERENCES policies(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS depot_approvers (
    depot TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    backup_email TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS time_off_requests (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    employee_name TEXT NOT NULL,
    employee_email TEXT NOT NULL,
    depot TEXT NOT NULL,
    start_date TEXT NOT NULL,
    return_date TEXT NOT NULL,
    leave_type TEXT NOT NULL,
    employee_role TEXT NOT NULL DEFAULT 'Employee',
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Pending',
    manager_note TEXT NOT NULL DEFAULT '',
    decision TEXT NOT NULL DEFAULT '',
    decision_timestamp TEXT,
    decided_by TEXT NOT NULL DEFAULT '',
    routing_reason TEXT NOT NULL,
    overlap_warnings TEXT NOT NULL DEFAULT '[]',
    approval_email_note TEXT NOT NULL DEFAULT '',
    assigned_approver_name TEXT NOT NULL,
    assigned_approver_email TEXT NOT NULL,
    calendar_event_id TEXT,
    sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
    calendar_sync_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS payroll_inquiries (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    topic TEXT NOT NULL,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS onboarding_records (
    id TEXT PRIMARY KEY,
    user_id INTEGER,
    employee_name TEXT NOT NULL,
    employee_email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Draft',
    details TEXT NOT NULL DEFAULT '{}',
    drive_folder_id TEXT,
    sheet_sync_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS integration_sync_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    module TEXT NOT NULL,
    record_id TEXT NOT NULL,
    target TEXT NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

migrateSchema();

seedAdmin();
seedDepotApprovers();

function migrateSchema() {
  const userColumns = db.prepare("PRAGMA table_info(users)").all().map((column) => column.name);
  if (!userColumns.includes("permissions")) {
    db.exec("ALTER TABLE users ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]'");
  }
  if (!userColumns.includes("terminated_at")) {
    db.exec("ALTER TABLE users ADD COLUMN terminated_at TEXT");
  }
  if (!userColumns.includes("terminated_by")) {
    db.exec("ALTER TABLE users ADD COLUMN terminated_by INTEGER");
  }
}

function seedAdmin() {
  const existing = db.prepare("SELECT id FROM users WHERE lower(email) = lower(?)").get("admin@markhammetal.ca");
  if (existing) {
    db.prepare("UPDATE users SET role = 'super_admin', permissions = ? WHERE id = ?").run(JSON.stringify(ADMIN_PERMISSIONS), existing.id);
    return;
  }
  db.prepare(`
    INSERT INTO users (name, email, password_hash, status, role, permissions, approved_at)
    VALUES (?, ?, ?, 'approved', 'super_admin', ?, CURRENT_TIMESTAMP)
  `).run("Portal Admin", "admin@markhammetal.ca", bcrypt.hashSync("admin123", 12), JSON.stringify(ADMIN_PERMISSIONS));
}

function seedDepotApprovers() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO depot_approvers (depot, name, email, backup_email)
    VALUES (?, ?, ?, ?)
  `);
  DEFAULT_DEPOT_APPROVERS.forEach((approver) => {
    insert.run(approver.depot, approver.name, approver.email, approver.backupEmail || "");
  });
}

function json(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extraHeaders });
  response.end(JSON.stringify(payload));
}

function text(response, status, payload) {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(payload);
}

async function readJson(request) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error("Invalid JSON body.");
    error.statusCode = 400;
    throw error;
  }
}

function parseCookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=");
        return [decodeURIComponent(part.slice(0, index)), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function normalizeEmail(value = "") {
  return String(value).trim().toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function generateRecordId(prefix) {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const suffix = Math.floor(Math.random() * 900 + 100);
  return `${prefix}-${stamp}-${suffix}`;
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function rangesOverlap(startA, endA, startB, endB) {
  return startA <= endB && startB <= endA;
}

function depotApprovers() {
  return db.prepare(`
    SELECT depot, name, email, backup_email AS backupEmail
    FROM depot_approvers
    ORDER BY
      CASE depot WHEN 'Office' THEN 0 ELSE 1 END,
      depot
  `).all();
}

function findDepotApprover(depot) {
  return db.prepare(`
    SELECT depot, name, email, backup_email AS backupEmail
    FROM depot_approvers
    WHERE depot = ?
  `).get(depot);
}

function googleTargetConfigured(target) {
  if (target === "sheets") return Boolean(process.env.GOOGLE_SHEETS_SPREADSHEET_ID);
  if (target === "drive") return Boolean(process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID);
  if (target === "calendar") return Boolean(process.env.GOOGLE_CALENDAR_ID);
  return false;
}

function recordSyncEvent(module, recordId, target, action, status, message) {
  db.prepare(`
    INSERT INTO integration_sync_events (module, record_id, target, action, status, message)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(module, recordId, target, action, status, message || "");
}

function queueGoogleSync(module, recordId, targets, action) {
  targets.forEach((target) => {
    if (!googleTargetConfigured(target)) {
      recordSyncEvent(module, recordId, target, action, "skipped", `Google ${target} is not configured yet.`);
    } else {
      recordSyncEvent(module, recordId, target, action, "queued", `Google ${target} sync is ready for connector implementation.`);
    }
  });
}

function buildApprovalEmailNote(overlaps) {
  if (!overlaps.length) return "";
  return [
    "Coverage warning: The following people in this depot also have leave during this period.",
    ...overlaps.map((item) => `- ${item.name} (${item.status}) is also off from ${item.startDate} to ${item.returnDate}. Request ID: ${item.requestId}`),
    "Please review depot coverage before making a decision."
  ].join("\n");
}

function timeOffRowToPublic(row) {
  return {
    id: row.id,
    timestamp: row.created_at,
    name: row.employee_name,
    email: row.employee_email,
    depot: row.depot,
    startDate: row.start_date,
    returnDate: row.return_date,
    leaveType: row.leave_type,
    role: row.employee_role,
    reason: row.reason,
    status: row.status,
    managerNote: row.manager_note,
    decisionTimestamp: row.decision_timestamp,
    decidedBy: row.decided_by,
    decision: row.decision,
    routingReason: row.routing_reason,
    overlapWarnings: parseJsonArray(row.overlap_warnings),
    approvalEmailNote: row.approval_email_note,
    assignedApproverName: row.assigned_approver_name,
    assignedApproverEmail: row.assigned_approver_email,
    calendarEventId: row.calendar_event_id,
    sheetSyncStatus: row.sheet_sync_status,
    calendarSyncStatus: row.calendar_sync_status
  };
}

function payrollRowToPublic(row) {
  return {
    id: row.id,
    topic: row.topic,
    details: row.details,
    timestamp: row.created_at,
    email: row.email,
    status: row.status,
    sheetSyncStatus: row.sheet_sync_status
  };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    status: user.status,
    role: user.role,
    permissions: parsePermissions(user.permissions),
    createdAt: user.created_at,
    approvedAt: user.approved_at,
    terminatedAt: user.terminated_at,
    terminatedBy: user.terminated_by
  };
}

function parsePermissions(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((permission) => ADMIN_PERMISSIONS.includes(permission)) : [];
  } catch {
    return [];
  }
}

function can(user, permission) {
  if (!user) return false;
  if (user.role === "super_admin") return true;
  if (user.role !== "admin") return false;
  return parsePermissions(user.permissions).includes(permission);
}

function getSessionUser(request) {
  const sid = parseCookies(request.headers.cookie).portal_session;
  const userId = sid ? sessions.get(sid) : null;
  if (!userId) return null;
  return db.prepare("SELECT * FROM users WHERE id = ?").get(userId) || null;
}

function requireUser(request, response) {
  const user = getSessionUser(request);
  if (!user) {
    json(response, 401, { error: "Please sign in." });
    return null;
  }
  if (user.status !== "approved") {
    json(response, 403, { error: "This account is no longer active." });
    return null;
  }
  return user;
}

function requireAdmin(request, response) {
  const user = requireUser(request, response);
  if (!user) return null;
  if (!["admin", "super_admin"].includes(user.role)) {
    json(response, 403, { error: "Admin permission is required." });
    return null;
  }
  return user;
}

function requirePermission(request, response, permission) {
  const user = requireAdmin(request, response);
  if (!user) return null;
  if (!can(user, permission)) {
    json(response, 403, { error: "You do not have permission for this admin function." });
    return null;
  }
  return user;
}

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransporter() {
  if (!smtpConfigured()) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || "false").toLowerCase() === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function sendPolicyEmail({ request, policy, recipient }) {
  const transporter = createTransporter();
  if (!transporter) {
    throw new Error("SMTP is not configured. Add SMTP_HOST, SMTP_USER, and SMTP_PASS to .env.");
  }

  const origin = process.env.APP_BASE_URL || `http://${request.headers.host}`;
  const attachments = policyAttachments(policy.id).map((attachment) => ({
    filename: attachment.file_name,
    contentType: attachment.mime_type,
    content: Buffer.from(attachment.data_base64, "base64")
  }));
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: recipient.email,
    subject: `New company policy: ${policy.title}`,
    text: [
      `Hello ${recipient.name},`,
      "",
      `A new company policy has been posted: ${policy.title}`,
      policy.summary,
      "",
      "Please log in to the HR Portal to review and acknowledge it:",
      origin,
      "",
      "This email does not include the full policy content."
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(recipient.name)},</p>
      <p>A new company policy has been posted: <strong>${escapeHtml(policy.title)}</strong></p>
      <p>${escapeHtml(policy.summary)}</p>
      <p><a href="${origin}">Log in to the HR Portal</a> to review and acknowledge it.</p>
      <p>This email does not include the full policy content.</p>
    `,
    attachments
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function policySummaryRows(where = "", params = []) {
  return db.prepare(`
    SELECT
      p.*,
      u.name AS created_by_name,
      COUNT(DISTINCT pr.user_id) AS recipient_count,
      COUNT(DISTINCT CASE WHEN pr.email_status = 'sent' THEN pr.user_id END) AS sent_count,
      COUNT(DISTINCT CASE WHEN pr.email_status = 'failed' THEN pr.user_id END) AS failed_count,
      COUNT(DISTINCT CASE WHEN pr.acknowledged_at IS NOT NULL THEN pr.user_id END) AS acknowledged_count,
      COUNT(DISTINCT pa.id) AS attachment_count
    FROM policies p
    JOIN users u ON u.id = p.created_by
    LEFT JOIN policy_recipients pr ON pr.policy_id = p.id
    LEFT JOIN policy_attachments pa ON pa.policy_id = p.id
    ${where}
    GROUP BY p.id
    ORDER BY COALESCE(p.sent_at, p.created_at) DESC
  `).all(...params);
}

function policyForUser(policyId, userId) {
  const policy = db.prepare(`
    SELECT p.*, pr.acknowledged_at, pr.email_status
    FROM policies p
    LEFT JOIN policy_recipients pr ON pr.policy_id = p.id AND pr.user_id = ?
    WHERE p.id = ? AND p.status = 'published'
  `).get(userId, policyId);
  if (!policy) return null;
  policy.attachments = policyAttachments(policyId).map((attachment) => ({
    id: attachment.id,
    fileName: attachment.file_name,
    mimeType: attachment.mime_type
  }));
  return policy;
}

function userCanAccessPolicy(policyId, user) {
  if (!user) return false;
  if (can(user, "manage_policies")) return true;
  const row = db.prepare(`
    SELECT 1
    FROM policy_recipients pr
    JOIN policies p ON p.id = pr.policy_id
    WHERE pr.policy_id = ? AND pr.user_id = ? AND p.status = 'published'
  `).get(policyId, user.id);
  return Boolean(row);
}

function policyAttachments(policyId) {
  return db.prepare("SELECT * FROM policy_attachments WHERE policy_id = ? ORDER BY id").all(policyId);
}

function savePolicyAttachments(policyId, attachments = []) {
  db.prepare("DELETE FROM policy_attachments WHERE policy_id = ?").run(policyId);
  const insert = db.prepare(`
    INSERT INTO policy_attachments (policy_id, file_name, mime_type, data_base64)
    VALUES (?, ?, ?, ?)
  `);
  attachments.forEach((attachment) => {
    const fileName = String(attachment.fileName || "").trim();
    const mimeType = String(attachment.mimeType || "application/octet-stream").trim();
    const dataBase64 = String(attachment.dataBase64 || "").trim();
    if (!fileName || !dataBase64) return;
    insert.run(policyId, fileName, mimeType, dataBase64);
  });
}

async function sendPolicyToRecipients(request, policyId, onlyFailed = false) {
  const policy = db.prepare("SELECT * FROM policies WHERE id = ?").get(policyId);
  if (!policy) return { error: "Policy was not found.", statusCode: 404 };

  const approvedUsers = db.prepare("SELECT id FROM users WHERE status = 'approved'").all();
  const insertRecipient = db.prepare(`
    INSERT OR IGNORE INTO policy_recipients (policy_id, user_id, email_status)
    VALUES (?, ?, 'pending')
  `);
  approvedUsers.forEach((user) => insertRecipient.run(policyId, user.id));

  db.prepare(`
    UPDATE policies
    SET status = 'published', sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(policyId);

  const targetStatus = onlyFailed ? "failed" : "sent";
  const operator = onlyFailed ? "=" : "!=";
  const recipients = db.prepare(`
    SELECT pr.policy_id, pr.user_id, u.name, u.email
    FROM policy_recipients pr
    JOIN users u ON u.id = pr.user_id
    WHERE pr.policy_id = ? AND pr.email_status ${operator} ?
  `).all(policyId, targetStatus);

  for (const recipient of recipients) {
    try {
      await sendPolicyEmail({ request, policy, recipient });
      db.prepare(`
        UPDATE policy_recipients
        SET email_status = 'sent', email_error = NULL, sent_at = CURRENT_TIMESTAMP
        WHERE policy_id = ? AND user_id = ?
      `).run(policyId, recipient.user_id);
      db.prepare(`
        INSERT INTO email_logs (policy_id, user_id, email, status)
        VALUES (?, ?, ?, 'sent')
      `).run(policyId, recipient.user_id, recipient.email);
    } catch (error) {
      db.prepare(`
        UPDATE policy_recipients
        SET email_status = 'failed', email_error = ?
        WHERE policy_id = ? AND user_id = ?
      `).run(error.message, policyId, recipient.user_id);
      db.prepare(`
        INSERT INTO email_logs (policy_id, user_id, email, status, error)
        VALUES (?, ?, ?, 'failed', ?)
      `).run(policyId, recipient.user_id, recipient.email, error.message);
    }
  }

  return { policy: policySummaryRows("WHERE p.id = ?", [policyId])[0] };
}

async function handleApi(request, response, url) {
  const method = request.method;
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/me") {
    return json(response, 200, { user: publicUser(getSessionUser(request)) });
  }

  if (method === "POST" && pathname === "/api/register") {
    const body = await readJson(request);
    const name = String(body.name || "").trim();
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");

    if (!name || !isValidEmail(email) || password.length < 6) {
      return json(response, 400, { error: "Please enter a name, valid email, and password with at least 6 characters." });
    }

    const existing = db.prepare("SELECT id FROM users WHERE lower(email) = lower(?)").get(email);
    if (existing) return json(response, 409, { error: "This email has already been registered." });

    db.prepare(`
      INSERT INTO users (name, email, password_hash, status, role)
      VALUES (?, ?, ?, 'pending', 'employee')
    `).run(name, email, bcrypt.hashSync(password, 12));
    return json(response, 201, { ok: true });
  }

  if (method === "POST" && pathname === "/api/login") {
    const body = await readJson(request);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const user = db.prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email);

    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return json(response, 401, { error: "Email or password is incorrect." });
    }

    if (user.status === "terminated") {
      return json(response, 403, { error: "This account has been archived and can no longer sign in." });
    }

    if (user.status !== "approved") {
      return json(response, 403, { error: "Your account is waiting for admin approval." });
    }

    const sid = randomBytes(32).toString("hex");
    sessions.set(sid, user.id);
    return json(response, 200, { user: publicUser(user) }, {
      "Set-Cookie": `portal_session=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`
    });
  }

  if (method === "POST" && pathname === "/api/logout") {
    const sid = parseCookies(request.headers.cookie).portal_session;
    if (sid) sessions.delete(sid);
    return json(response, 200, { ok: true }, {
      "Set-Cookie": "portal_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    });
  }

  if (method === "POST" && pathname === "/api/change-password") {
    const user = requireUser(request, response);
    if (!user) return;
    const body = await readJson(request);
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");

    if (!bcrypt.compareSync(currentPassword, user.password_hash)) {
      return json(response, 401, { error: "Current password is incorrect." });
    }

    if (newPassword.length < 6) {
      return json(response, 400, { error: "New password must be at least 6 characters." });
    }

    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(newPassword, 12), user.id);
    return json(response, 200, { ok: true });
  }

  if (method === "GET" && pathname === "/api/admin/users") {
    if (!requirePermission(request, response, "manage_users")) return;
    const status = url.searchParams.get("status");
    const users = status
      ? db.prepare("SELECT * FROM users WHERE status = ? ORDER BY created_at DESC").all(status)
      : db.prepare("SELECT * FROM users ORDER BY created_at DESC").all();
    return json(response, 200, { users: users.map(publicUser) });
  }

  const approveMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/approve$/);
  if (method === "POST" && approveMatch) {
    const adminUser = requirePermission(request, response, "manage_users");
    if (!adminUser) return;
    const body = await readJson(request);
    const role = ["employee", "supervisor", "admin"].includes(body.role) ? body.role : "employee";
    if (role === "admin" && adminUser.role !== "super_admin") {
      return json(response, 403, { error: "Only Super Admin can create Admin accounts." });
    }
    const permissions = role === "admin" ? JSON.stringify((body.permissions || []).filter((permission) => ADMIN_PERMISSIONS.includes(permission))) : "[]";
    const result = db.prepare(`
      UPDATE users
      SET status = 'approved', role = ?, permissions = ?, approved_at = CURRENT_TIMESTAMP
      WHERE id = ? AND role != 'admin'
    `).run(role, permissions, Number(approveMatch[1]));
    return json(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: "User was not found." });
  }

  const roleMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/role$/);
  if (method === "PUT" && roleMatch) {
    const adminUser = requirePermission(request, response, "manage_users");
    if (!adminUser) return;
    const body = await readJson(request);
    const role = String(body.role || "");
    if (!["employee", "supervisor", "admin"].includes(role)) {
      return json(response, 400, { error: "Role must be employee, supervisor, or admin." });
    }
    if (role === "admin" && adminUser.role !== "super_admin") {
      return json(response, 403, { error: "Only Super Admin can assign Admin accounts." });
    }
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(roleMatch[1]));
    if (!target) return json(response, 404, { error: "User was not found." });
    if (target.role === "super_admin") return json(response, 403, { error: "Super Admin cannot be modified here." });
    if (target.role === "admin" && adminUser.role !== "super_admin") {
      return json(response, 403, { error: "Only Super Admin can modify Admin accounts." });
    }
    const permissions = role === "admin" ? JSON.stringify((body.permissions || []).filter((permission) => ADMIN_PERMISSIONS.includes(permission))) : "[]";

    const result = db.prepare(`
      UPDATE users
      SET role = ?, permissions = ?
      WHERE id = ? AND role != 'super_admin'
    `).run(role, permissions, Number(roleMatch[1]));
    return json(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: "User was not found." });
  }

  const resetPasswordMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/reset-password$/);
  if (method === "POST" && resetPasswordMatch) {
    const adminUser = requirePermission(request, response, "manage_users");
    if (!adminUser) return;
    const body = await readJson(request);
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 6) {
      return json(response, 400, { error: "Temporary password must be at least 6 characters." });
    }

    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(resetPasswordMatch[1]));
    if (!target) return json(response, 404, { error: "User was not found." });
    if (target.role === "super_admin") return json(response, 403, { error: "Super Admin password cannot be reset here." });
    if (target.role === "admin" && adminUser.role !== "super_admin") {
      return json(response, 403, { error: "Only Super Admin can reset Admin passwords." });
    }

    const result = db.prepare(`
      UPDATE users
      SET password_hash = ?
      WHERE id = ? AND role != 'super_admin'
    `).run(bcrypt.hashSync(newPassword, 12), Number(resetPasswordMatch[1]));
    return json(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: "User was not found." });
  }

  const terminateUserMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/terminate$/);
  if (method === "POST" && terminateUserMatch) {
    const adminUser = requirePermission(request, response, "manage_users");
    if (!adminUser) return;
    const targetId = Number(terminateUserMatch[1]);
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId);
    if (!target) return json(response, 404, { error: "User was not found." });
    if (target.role === "super_admin") return json(response, 403, { error: "Super Admin cannot be terminated here." });
    if (target.role === "admin" && adminUser.role !== "super_admin") {
      return json(response, 403, { error: "Only Super Admin can terminate Admin accounts." });
    }
    if (target.id === adminUser.id) {
      return json(response, 403, { error: "You cannot terminate your own account." });
    }

    const result = db.prepare(`
      UPDATE users
      SET status = 'terminated', permissions = '[]', terminated_at = CURRENT_TIMESTAMP, terminated_by = ?
      WHERE id = ? AND role != 'super_admin'
    `).run(adminUser.id, targetId);

    for (const [sid, userId] of sessions.entries()) {
      if (userId === targetId) sessions.delete(sid);
    }

    return json(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: "User was not found." });
  }

  if (method === "GET" && pathname === "/api/depot-approvers") {
    const user = requireUser(request, response);
    if (!user) return;
    return json(response, 200, { approvers: depotApprovers() });
  }

  if (method === "PUT" && pathname === "/api/admin/depot-approvers") {
    if (!requirePermission(request, response, "manage_depot_routing")) return;
    const body = await readJson(request);
    const approvers = Array.isArray(body.approvers) ? body.approvers : [];
    const current = depotApprovers();
    if (approvers.length !== current.length) {
      return json(response, 400, { error: "Depot list cannot be changed in this version." });
    }

    const update = db.prepare(`
      UPDATE depot_approvers
      SET name = ?, email = ?, backup_email = ?, updated_at = CURRENT_TIMESTAMP
      WHERE depot = ?
    `);

    for (const currentApprover of current) {
      const next = approvers.find((item) => item.depot === currentApprover.depot);
      if (!next) return json(response, 400, { error: "Depot list cannot be changed in this version." });
      const name = String(next.name || "").trim();
      const email = normalizeEmail(next.email);
      const backupEmail = normalizeEmail(next.backupEmail || "");
      if (!name || !isValidEmail(email) || (backupEmail && !isValidEmail(backupEmail))) {
        return json(response, 400, { error: `Please check the routing details for ${currentApprover.depot}.` });
      }
      update.run(name, email, backupEmail, currentApprover.depot);
    }

    queueGoogleSync("routing", "depot-approvers", ["sheets"], "mirror");
    return json(response, 200, { approvers: depotApprovers() });
  }

  if (method === "GET" && pathname === "/api/time-off") {
    const user = requireUser(request, response);
    if (!user) return;
    const canSeeAll = user.role === "super_admin" || can(user, "view_all_time_off");
    const canApproveRequests = ["super_admin", "supervisor"].includes(user.role) || can(user, "approve_time_off");
    let rows;
    if (canSeeAll) {
      rows = db.prepare("SELECT * FROM time_off_requests ORDER BY created_at DESC").all();
    } else if (canApproveRequests) {
      rows = db.prepare(`
        SELECT * FROM time_off_requests
        WHERE lower(employee_email) = lower(?) OR lower(assigned_approver_email) = lower(?)
        ORDER BY created_at DESC
      `).all(user.email, user.email);
    } else {
      rows = db.prepare("SELECT * FROM time_off_requests WHERE user_id = ? ORDER BY created_at DESC").all(user.id);
    }
    return json(response, 200, { requests: rows.map(timeOffRowToPublic) });
  }

  if (method === "POST" && pathname === "/api/time-off") {
    const user = requireUser(request, response);
    if (!user) return;
    const body = await readJson(request);
    const depot = String(body.depot || "").trim();
    const role = String(body.role || "Employee").trim();
    const startDate = String(body.startDate || "").trim();
    const returnDate = String(body.returnDate || "").trim();
    const leaveType = String(body.leaveType || "").trim();
    const reason = String(body.reason || "").trim();
    const name = String(body.name || user.name).trim();

    if (!depot || !startDate || !returnDate || !leaveType || !name) {
      return json(response, 400, { error: "Name, depot, dates, and leave type are required." });
    }
    if (returnDate < startDate) {
      return json(response, 400, { error: "Return to work date cannot be before the start date." });
    }

    const isManagerRequest = role === "Supervisor/Manager";
    const approver = isManagerRequest ? findDepotApprover("Office") : findDepotApprover(depot);
    if (!approver) return json(response, 400, { error: "Please select a valid depot and confirm routing is configured." });
    const routingReason = isManagerRequest ? "Manager request routed to Office approver" : "Depot approver";
    const overlaps = db.prepare(`
      SELECT id, employee_name, depot, start_date, return_date, status
      FROM time_off_requests
      WHERE depot = ? AND status IN ('Pending', 'Approved')
      ORDER BY start_date
    `).all(depot)
      .filter((item) => rangesOverlap(startDate, returnDate, item.start_date, item.return_date))
      .map((item) => ({
        name: item.employee_name,
        depot: item.depot,
        startDate: item.start_date,
        returnDate: item.return_date,
        status: item.status,
        requestId: item.id
      }));
    const approvalEmailNote = buildApprovalEmailNote(overlaps);
    const id = generateRecordId("TOR");

    db.prepare(`
      INSERT INTO time_off_requests (
        id, user_id, employee_name, employee_email, depot, start_date, return_date,
        leave_type, employee_role, reason, routing_reason, overlap_warnings,
        approval_email_note, assigned_approver_name, assigned_approver_email
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      user.id,
      name,
      user.email,
      depot,
      startDate,
      returnDate,
      leaveType,
      role,
      reason,
      routingReason,
      JSON.stringify(overlaps),
      approvalEmailNote,
      approver.name,
      approver.email
    );

    queueGoogleSync("time_off", id, ["sheets"], "create");
    const row = db.prepare("SELECT * FROM time_off_requests WHERE id = ?").get(id);
    return json(response, 201, { request: timeOffRowToPublic(row) });
  }

  const timeOffDecisionMatch = pathname.match(/^\/api\/time-off\/([^/]+)\/decision$/);
  if (method === "POST" && timeOffDecisionMatch) {
    const user = requireUser(request, response);
    if (!user) return;
    if (!(["super_admin", "supervisor"].includes(user.role) || can(user, "approve_time_off"))) {
      return json(response, 403, { error: "Approval permission is required." });
    }
    const id = decodeURIComponent(timeOffDecisionMatch[1]);
    const existing = db.prepare("SELECT * FROM time_off_requests WHERE id = ?").get(id);
    if (!existing) return json(response, 404, { error: "Request was not found." });
    const canSeeAll = user.role === "super_admin" || can(user, "view_all_time_off");
    if (!canSeeAll && existing.assigned_approver_email.toLowerCase() !== user.email.toLowerCase()) {
      return json(response, 403, { error: "This request is assigned to another approver." });
    }
    if (existing.status !== "Pending") {
      return json(response, 409, { error: "Only pending requests can be decided." });
    }
    const body = await readJson(request);
    const decision = String(body.decision || "");
    if (!["Approved", "Rejected"].includes(decision)) {
      return json(response, 400, { error: "Decision must be Approved or Rejected." });
    }
    const managerNote = String(body.managerNote || "").trim();
    db.prepare(`
      UPDATE time_off_requests
      SET status = ?, decision = ?, manager_note = ?, decision_timestamp = CURRENT_TIMESTAMP,
          decided_by = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(decision, decision, managerNote, user.email, id);

    queueGoogleSync("time_off", id, ["sheets", "calendar"], decision === "Approved" ? "approve" : "reject");
    const row = db.prepare("SELECT * FROM time_off_requests WHERE id = ?").get(id);
    return json(response, 200, { request: timeOffRowToPublic(row) });
  }

  if (method === "GET" && pathname === "/api/payroll-inquiries") {
    const user = requireUser(request, response);
    if (!user) return;
    const canSeeAll = user.role === "super_admin" || can(user, "view_payroll_reports");
    const rows = canSeeAll
      ? db.prepare("SELECT * FROM payroll_inquiries ORDER BY created_at DESC").all()
      : db.prepare("SELECT * FROM payroll_inquiries WHERE user_id = ? ORDER BY created_at DESC").all(user.id);
    return json(response, 200, { inquiries: rows.map(payrollRowToPublic) });
  }

  if (method === "POST" && pathname === "/api/payroll-inquiries") {
    const user = requireUser(request, response);
    if (!user) return;
    const body = await readJson(request);
    const topic = String(body.topic || "").trim();
    const details = String(body.details || "").trim();
    if (!topic || !details) return json(response, 400, { error: "Topic and details are required." });
    const id = generateRecordId("PAY");
    db.prepare(`
      INSERT INTO payroll_inquiries (id, user_id, email, topic, details)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, user.id, user.email, topic, details);
    queueGoogleSync("payroll", id, ["sheets"], "create");
    const row = db.prepare("SELECT * FROM payroll_inquiries WHERE id = ?").get(id);
    return json(response, 201, { inquiry: payrollRowToPublic(row) });
  }

  if (method === "GET" && pathname === "/api/admin/onboarding") {
    if (!requirePermission(request, response, "view_onboarding")) return;
    const rows = db.prepare("SELECT * FROM onboarding_records ORDER BY created_at DESC").all();
    return json(response, 200, { records: rows });
  }

  if (method === "GET" && pathname === "/api/admin/integrations") {
    const user = requireAdmin(request, response);
    if (!user) return;
    const events = db.prepare(`
      SELECT *
      FROM integration_sync_events
      ORDER BY created_at DESC
      LIMIT 100
    `).all();
    return json(response, 200, {
      config: {
        sheets: googleTargetConfigured("sheets"),
        drive: googleTargetConfigured("drive"),
        calendar: googleTargetConfigured("calendar"),
        smtp: smtpConfigured()
      },
      events
    });
  }

  if (method === "POST" && pathname === "/api/admin/import-local-workflow") {
    if (!requirePermission(request, response, "manage_users")) return;
    const body = await readJson(request);
    const requests = Array.isArray(body.requests) ? body.requests : [];
    const payrollInquiries = Array.isArray(body.payrollInquiries) ? body.payrollInquiries : [];
    const approvers = Array.isArray(body.approvers) ? body.approvers : [];
    let importedRequests = 0;
    let importedPayroll = 0;

    if (approvers.length) {
      const update = db.prepare(`
        UPDATE depot_approvers
        SET name = ?, email = ?, backup_email = ?, updated_at = CURRENT_TIMESTAMP
        WHERE depot = ?
      `);
      approvers.forEach((approver) => {
        const existing = findDepotApprover(approver.depot);
        const email = normalizeEmail(approver.email || "");
        const backupEmail = normalizeEmail(approver.backupEmail || "");
        if (existing && approver.name && isValidEmail(email) && (!backupEmail || isValidEmail(backupEmail))) {
          update.run(String(approver.name).trim(), email, backupEmail, approver.depot);
        }
      });
    }

    const insertRequest = db.prepare(`
      INSERT OR IGNORE INTO time_off_requests (
        id, user_id, employee_name, employee_email, depot, start_date, return_date,
        leave_type, employee_role, reason, status, manager_note, decision, decision_timestamp,
        decided_by, routing_reason, overlap_warnings, approval_email_note,
        assigned_approver_name, assigned_approver_email, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
    `);
    requests.forEach((item) => {
      if (!item.id || !item.email || !item.depot || !item.startDate || !item.returnDate) return;
      const user = db.prepare("SELECT id FROM users WHERE lower(email) = lower(?)").get(item.email);
      const approver = findDepotApprover(item.depot) || findDepotApprover("Office");
      const result = insertRequest.run(
        item.id,
        user?.id || 1,
        item.name || item.email,
        normalizeEmail(item.email),
        item.depot,
        item.startDate,
        item.returnDate,
        item.leaveType || "Other",
        item.role || "Employee",
        item.reason || "",
        item.status || "Pending",
        item.managerNote || "",
        item.decision || "",
        item.decisionTimestamp || null,
        item.decidedBy || "",
        item.routingReason || "Imported from local prototype",
        JSON.stringify(item.overlapWarnings || []),
        item.approvalEmailNote || "",
        item.assignedApproverName || approver?.name || "",
        item.assignedApproverEmail || approver?.email || "",
        item.timestamp || null
      );
      importedRequests += result.changes;
    });

    const insertPayroll = db.prepare(`
      INSERT OR IGNORE INTO payroll_inquiries (id, user_id, email, topic, details, created_at)
      VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
    `);
    payrollInquiries.forEach((item) => {
      if (!item.id || !item.email || !item.topic) return;
      const user = db.prepare("SELECT id FROM users WHERE lower(email) = lower(?)").get(item.email);
      const result = insertPayroll.run(item.id, user?.id || 1, normalizeEmail(item.email), item.topic, item.details || "", item.timestamp || null);
      importedPayroll += result.changes;
    });

    recordSyncEvent("migration", "local-workflow", "database", "import", "completed", `Imported ${importedRequests} time off requests and ${importedPayroll} payroll inquiries.`);
    return json(response, 200, { importedRequests, importedPayroll, approvers: depotApprovers() });
  }

  if (method === "GET" && pathname === "/api/policies") {
    const user = requireUser(request, response);
    if (!user) return;
    const policies = db.prepare(`
      SELECT p.id, p.title, p.summary, p.effective_date, p.status, p.sent_at, pr.acknowledged_at
      FROM policies p
      JOIN policy_recipients pr ON pr.policy_id = p.id AND pr.user_id = ?
      WHERE p.status = 'published'
      ORDER BY p.sent_at DESC
    `).all(user.id);
    return json(response, 200, { policies });
  }

  const policyMatch = pathname.match(/^\/api\/policies\/(\d+)$/);
  if (method === "GET" && policyMatch) {
    const user = requireUser(request, response);
    if (!user) return;
    const policy = policyForUser(Number(policyMatch[1]), user.id);
    return json(response, policy ? 200 : 404, policy ? { policy } : { error: "Policy was not found." });
  }

  const policyAttachmentMatch = pathname.match(/^\/api\/policies\/(\d+)\/attachments\/(\d+)$/);
  if (method === "GET" && policyAttachmentMatch) {
    const user = requireUser(request, response);
    if (!user) return;
    const policyId = Number(policyAttachmentMatch[1]);
    const attachmentId = Number(policyAttachmentMatch[2]);

    if (!userCanAccessPolicy(policyId, user)) {
      return json(response, 404, { error: "Attachment was not found." });
    }

    const attachment = db.prepare(`
      SELECT *
      FROM policy_attachments
      WHERE id = ? AND policy_id = ?
    `).get(attachmentId, policyId);

    if (!attachment) return json(response, 404, { error: "Attachment was not found." });

    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    response.writeHead(200, {
      "Content-Type": attachment.mime_type || "application/octet-stream",
      "Content-Disposition": `${disposition}; filename="${encodeURIComponent(attachment.file_name)}"`
    });
    response.end(Buffer.from(attachment.data_base64, "base64"));
    return;
  }

  const acknowledgeMatch = pathname.match(/^\/api\/policies\/(\d+)\/acknowledge$/);
  if (method === "POST" && acknowledgeMatch) {
    const user = requireUser(request, response);
    if (!user) return;
    const policy = policyForUser(Number(acknowledgeMatch[1]), user.id);
    if (!policy) return json(response, 404, { error: "Policy was not found." });
    db.prepare(`
      UPDATE policy_recipients
      SET acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP)
      WHERE policy_id = ? AND user_id = ?
    `).run(policy.id, user.id);
    return json(response, 200, { ok: true });
  }

  if (method === "GET" && pathname === "/api/admin/policies") {
    if (!requirePermission(request, response, "manage_policies")) return;
    const policies = policySummaryRows();
    const failedRecipients = db.prepare(`
      SELECT pr.policy_id, u.email, pr.email_error
      FROM policy_recipients pr
      JOIN users u ON u.id = pr.user_id
      WHERE pr.email_status = 'failed'
      ORDER BY u.email
    `).all();
    return json(response, 200, { policies, failedRecipients });
  }

  const adminPolicyRecipientsMatch = pathname.match(/^\/api\/admin\/policies\/(\d+)\/recipients$/);
  if (method === "GET" && adminPolicyRecipientsMatch) {
    if (!requirePermission(request, response, "manage_policies")) return;
    const policyId = Number(adminPolicyRecipientsMatch[1]);
    const policy = db.prepare("SELECT id FROM policies WHERE id = ?").get(policyId);
    if (!policy) return json(response, 404, { error: "Policy was not found." });

    const recipients = db.prepare(`
      SELECT
        u.id AS user_id,
        u.name,
        u.email,
        u.role,
        pr.email_status,
        pr.email_error,
        pr.sent_at,
        pr.acknowledged_at
      FROM policy_recipients pr
      JOIN users u ON u.id = pr.user_id
      WHERE pr.policy_id = ?
      ORDER BY
        CASE WHEN pr.acknowledged_at IS NULL THEN 0 ELSE 1 END,
        u.name
    `).all(policyId);

    return json(response, 200, { recipients });
  }

  if (method === "POST" && pathname === "/api/admin/policies") {
    const user = requirePermission(request, response, "manage_policies");
    if (!user) return;
    const body = await readJson(request);
    const title = String(body.title || "").trim();
    const summary = String(body.summary || "").trim();
    const policyBody = String(body.body || "").trim();
    const effectiveDate = String(body.effectiveDate || "").trim();

    if (!title || !summary || !policyBody || !effectiveDate) {
      return json(response, 400, { error: "Title, summary, body, and effective date are required." });
    }

    const result = db.prepare(`
      INSERT INTO policies (title, summary, body, effective_date, status, created_by)
      VALUES (?, ?, ?, ?, 'draft', ?)
    `).run(title, summary, policyBody, effectiveDate, user.id);
    savePolicyAttachments(result.lastInsertRowid, Array.isArray(body.attachments) ? body.attachments : []);
    return json(response, 201, { policy: policySummaryRows("WHERE p.id = ?", [result.lastInsertRowid])[0] });
  }

  const adminPolicyMatch = pathname.match(/^\/api\/admin\/policies\/(\d+)$/);
  if (method === "PUT" && adminPolicyMatch) {
    if (!requirePermission(request, response, "manage_policies")) return;
    const policyId = Number(adminPolicyMatch[1]);
    const policy = db.prepare("SELECT * FROM policies WHERE id = ?").get(policyId);
    if (!policy) return json(response, 404, { error: "Policy was not found." });
    if (policy.status === "published") return json(response, 409, { error: "Published policies cannot be edited." });

    const body = await readJson(request);
    const title = String(body.title || "").trim();
    const summary = String(body.summary || "").trim();
    const policyBody = String(body.body || "").trim();
    const effectiveDate = String(body.effectiveDate || "").trim();
    if (!title || !summary || !policyBody || !effectiveDate) {
      return json(response, 400, { error: "Title, summary, body, and effective date are required." });
    }

    db.prepare(`
      UPDATE policies
      SET title = ?, summary = ?, body = ?, effective_date = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(title, summary, policyBody, effectiveDate, policyId);
    if (Array.isArray(body.attachments)) {
      savePolicyAttachments(policyId, body.attachments);
    }
    return json(response, 200, { policy: policySummaryRows("WHERE p.id = ?", [policyId])[0] });
  }

  const sendMatch = pathname.match(/^\/api\/admin\/policies\/(\d+)\/send$/);
  if (method === "POST" && sendMatch) {
    if (!requirePermission(request, response, "manage_policies")) return;
    const result = await sendPolicyToRecipients(request, Number(sendMatch[1]), false);
    return json(response, result.error ? result.statusCode : 200, result.error ? { error: result.error } : result);
  }

  const retryMatch = pathname.match(/^\/api\/admin\/policies\/(\d+)\/retry-failed$/);
  if (method === "POST" && retryMatch) {
    if (!requirePermission(request, response, "manage_policies")) return;
    const result = await sendPolicyToRecipients(request, Number(retryMatch[1]), true);
    return json(response, result.error ? result.statusCode : 200, result.error ? { error: result.error } : result);
  }

  return json(response, 404, { error: "API route was not found." });
}

async function handleStatic(response, url) {
  const requestedPath = decodeURIComponent(url.pathname);
  const filePath = normalize(join(root, requestedPath === "/" ? "index.html" : requestedPath));

  if (!filePath.startsWith(root)) return text(response, 403, "Forbidden");

  try {
    const file = await readFile(filePath);
    response.writeHead(200, { "Content-Type": contentTypes[extname(filePath)] || "text/plain; charset=utf-8" });
    response.end(file);
  } catch {
    text(response, 404, "Not found");
  }
}

createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    await handleStatic(response, url);
  } catch (error) {
    json(response, error.statusCode || 500, { error: error.message || "Unexpected server error." });
  }
}).listen(port, "127.0.0.1", () => {
  const status = smtpConfigured() ? "SMTP configured" : "SMTP not configured";
  const dbStatus = existsSync(dbPath) ? dbPath : "database unavailable";
  console.log(`HR Portal running at http://127.0.0.1:${port}/ (${status}, DB: ${dbStatus})`);
});
