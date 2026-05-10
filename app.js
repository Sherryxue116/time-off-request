const STORAGE_KEY = "companyOaPortalWorkflowData";
const LOCAL_MIGRATION_KEY = "companyOaPortalWorkflowDataMigrated";

const defaultDepotApprovers = [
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

const defaultWorkflowData = {
  requests: [],
  payrollInquiries: [],
  approvers: structuredClone(defaultDepotApprovers)
};

const titleByView = {
  dashboardView: "Dashboard",
  timeOffView: "Leave Request",
  onboardingView: "Employee Onboarding",
  announcementsView: "Company Policies",
  payrollView: "Payroll",
  approvalsView: "Approvals",
  adminView: "Admin"
};

const adminOnlyViews = ["adminView"];
const approvalViews = ["approvalsView"];
const ADMIN_PERMISSIONS = [
  { id: "manage_users", label: "Manage users" },
  { id: "manage_depot_routing", label: "Manage depot routing" },
  { id: "view_all_time_off", label: "View all time off requests" },
  { id: "approve_time_off", label: "Approve time off requests" },
  { id: "view_onboarding", label: "View onboarding records" },
  { id: "manage_onboarding", label: "Manage onboarding records" },
  { id: "view_payroll_reports", label: "View payroll reports" },
  { id: "export_reports", label: "Export reports" },
  { id: "manage_policies", label: "Manage company policies" }
];

let workflowData = loadWorkflowData();
let currentUser = null;
let allUsersCache = [];
let pendingUsersCache = [];
let employeePoliciesCache = [];
let adminPoliciesCache = [];
let failedRecipientsCache = [];
let policyRecipientsCache = {};
let editingPolicyId = null;
let activeAdminSection = "overview";
let integrationStatusCache = null;

const authPanel = document.querySelector("#authPanel");
const workspace = document.querySelector("#workspace");
const signedInCard = document.querySelector("#signedInCard");
const currentUserLabel = document.querySelector("#currentUserLabel");
const rolePill = document.querySelector("#rolePill");
const viewTitle = document.querySelector("#viewTitle");

const loginForm = document.querySelector("#loginForm");
const registerForm = document.querySelector("#registerForm");
const timeOffForm = document.querySelector("#timeOffForm");
const payrollForm = document.querySelector("#payrollForm");

const loginMessage = document.querySelector("#loginMessage");
const registerMessage = document.querySelector("#registerMessage");
const requestMessage = document.querySelector("#requestMessage");
const payrollMessage = document.querySelector("#payrollMessage");

const depotSelect = timeOffForm.elements.depot;

function loadWorkflowData() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return structuredClone(defaultWorkflowData);

  try {
    const parsed = JSON.parse(raw);
    const savedApprovers = Array.isArray(parsed.approvers) ? parsed.approvers : [];
    const approvers = defaultDepotApprovers.map((defaultApprover) => {
      const saved = savedApprovers.find((item) => item.depot === defaultApprover.depot);
      return { ...defaultApprover, ...saved, depot: defaultApprover.depot };
    });

    return {
      ...structuredClone(defaultWorkflowData),
      ...parsed,
      requests: parsed.requests || [],
      payrollInquiries: parsed.payrollInquiries || [],
      approvers
    };
  } catch {
    return structuredClone(defaultWorkflowData);
  }
}

function saveWorkflowData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(workflowData));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "Request failed.");
  }
  return payload;
}

function normalizeEmail(value) {
  return value.trim().toLowerCase();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function generateRequestId() {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const suffix = Math.floor(Math.random() * 900 + 100);
  return `${stamp}-${suffix}`;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(value) {
  if (!value) return "";
  return new Date(value.replace(" ", "T")).toLocaleString();
}

function todayStamp() {
  return new Date().toLocaleString();
}

function setMessage(element, text, type = "neutral") {
  element.textContent = text;
  element.style.color = type === "error" ? "var(--danger)" : type === "success" ? "var(--success)" : "var(--muted)";
}

function getApprovers() {
  if (!Array.isArray(workflowData.approvers) || !workflowData.approvers.length) {
    workflowData.approvers = structuredClone(defaultDepotApprovers);
  }
  return workflowData.approvers;
}

function findApprover(depot) {
  return getApprovers().find((item) => item.depot === depot);
}

function getOfficeApprover() {
  return findApprover("Office");
}

function dateRangesOverlap(startA, endA, startB, endB) {
  return startA <= endB && startB <= endA;
}

function getOverlapWarnings(depot, startDate, returnDate) {
  return workflowData.requests
    .filter((request) => ["Pending", "Approved"].includes(request.status))
    .filter((request) => request.depot === depot)
    .filter((request) => dateRangesOverlap(startDate, returnDate, request.startDate, request.returnDate))
    .map((request) => ({
      name: request.name,
      depot: request.depot,
      startDate: request.startDate,
      returnDate: request.returnDate,
      status: request.status,
      requestId: request.id
    }));
}

function buildApprovalEmailNote(overlapWarnings) {
  if (!overlapWarnings.length) return "";

  const warningLines = overlapWarnings.map((warning) => {
    return `- ${warning.name} (${warning.status}) is also off from ${formatDate(warning.startDate)} to ${formatDate(warning.returnDate)}. Request ID: ${warning.requestId}`;
  });

  return [
    "Coverage warning: The following people in this depot also have leave during this period.",
    ...warningLines,
    "Please review depot coverage before making a decision."
  ].join("\n");
}

function renderDepotOptions() {
  depotSelect.innerHTML = '<option value="">Select depot</option>';
  getApprovers().forEach((item) => {
    const option = document.createElement("option");
    option.value = item.depot;
    option.textContent = item.depot;
    depotSelect.append(option);
  });
}

async function refreshSession() {
  const { user } = await api("/api/me");
  currentUser = user;
}

async function refreshAdminData() {
  if (!currentUser || !isAdminUser()) return;
  if (hasPermission("manage_users")) {
    const usersPayload = await api("/api/admin/users");
    allUsersCache = usersPayload.users;
    pendingUsersCache = allUsersCache.filter((user) => user.status === "pending");
  }
  if (hasPermission("manage_policies")) {
    const policyPayload = await api("/api/admin/policies");
    adminPoliciesCache = policyPayload.policies;
    failedRecipientsCache = policyPayload.failedRecipients;
  }
  const integrationPayload = await api("/api/admin/integrations").catch(() => null);
  integrationStatusCache = integrationPayload;
}

async function refreshEmployeePolicies() {
  if (!currentUser) return;
  const { policies } = await api("/api/policies");
  employeePoliciesCache = policies;
}

async function refreshWorkflowData() {
  if (!currentUser) return;
  const [approverPayload, timeOffPayload, payrollPayload] = await Promise.all([
    api("/api/depot-approvers"),
    api("/api/time-off"),
    api("/api/payroll-inquiries")
  ]);
  workflowData.approvers = approverPayload.approvers;
  workflowData.requests = timeOffPayload.requests;
  workflowData.payrollInquiries = payrollPayload.inquiries;
  renderDepotOptions();
}

async function migrateLocalWorkflowDataIfNeeded() {
  if (!currentUser || !isAdminUser() || !hasPermission("manage_users")) return;
  if (localStorage.getItem(LOCAL_MIGRATION_KEY) === "true") return;
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    localStorage.setItem(LOCAL_MIGRATION_KEY, "true");
    return;
  }

  try {
    const legacy = JSON.parse(raw);
    const hasLegacyData =
      (Array.isArray(legacy.requests) && legacy.requests.length) ||
      (Array.isArray(legacy.payrollInquiries) && legacy.payrollInquiries.length) ||
      (Array.isArray(legacy.approvers) && legacy.approvers.length);
    if (!hasLegacyData) {
      localStorage.setItem(LOCAL_MIGRATION_KEY, "true");
      return;
    }

    await api("/api/admin/import-local-workflow", {
      method: "POST",
      body: JSON.stringify({
        requests: legacy.requests || [],
        payrollInquiries: legacy.payrollInquiries || [],
        approvers: legacy.approvers || []
      })
    });
    localStorage.setItem(LOCAL_MIGRATION_KEY, "true");
  } catch {
    // Keep the legacy local data untouched so the admin can retry later.
  }
}

async function renderShell() {
  const isSignedIn = Boolean(currentUser && currentUser.status === "approved");

  document.body.classList.toggle("signed-out", !isSignedIn);
  authPanel.hidden = isSignedIn;
  workspace.hidden = !isSignedIn;
  signedInCard.hidden = !isSignedIn;

  if (!isSignedIn) return;

  currentUserLabel.textContent = `${currentUser.name} · ${currentUser.email}`;
  rolePill.textContent = getRoleLabel(currentUser.role);
  timeOffForm.elements.name.value = currentUser.name;
  renderNavigationForRole();

  await migrateLocalWorkflowDataIfNeeded();
  await Promise.all([refreshWorkflowData(), refreshEmployeePolicies(), refreshAdminData()]);
  renderDashboard();
  renderRequests();
  renderApprovals();
  renderAdmin();
  renderPolicies();
}

function canApprove() {
  return currentUser && (["super_admin", "supervisor"].includes(currentUser.role) || hasPermission("approve_time_off"));
}

function getRoleLabel(role) {
  if (role === "super_admin") return "Super Admin access";
  if (role === "admin") return "Admin access";
  if (role === "supervisor") return "Supervisor access";
  return "Employee access";
}

function isAdminUser() {
  return currentUser && ["super_admin", "admin"].includes(currentUser.role);
}

function hasPermission(permission) {
  if (!currentUser) return false;
  if (currentUser.role === "super_admin") return true;
  if (currentUser.role !== "admin") return false;
  return (currentUser.permissions || []).includes(permission);
}

function renderNavigationForRole() {
  document.querySelectorAll(".nav-item").forEach((item) => {
    const view = item.dataset.view;
    item.hidden = (adminOnlyViews.includes(view) && !isAdminUser()) || (approvalViews.includes(view) && !canApprove());
  });

  const activeView = document.querySelector(".view.active-view");
  if (
    activeView &&
    ((adminOnlyViews.includes(activeView.id) && !isAdminUser()) || (approvalViews.includes(activeView.id) && !canApprove()))
  ) {
    switchView("dashboardView");
  }
}

function renderDashboard() {
  const pendingLeave = workflowData.requests.filter((request) => request.status === "Pending").length;
  const pendingUsers = pendingUsersCache.length;
  document.querySelector("#metricPendingLeave").textContent = pendingLeave;
  document.querySelector("#metricPendingUsers").textContent = pendingUsers;
}

function requestCard(request, mode = "read") {
  const card = document.createElement("article");
  card.className = "request-card";

  const statusClass = request.status.toLowerCase();
  const overlapWarnings = request.overlapWarnings || [];
  card.innerHTML = `
    <header>
      <div>
        <h3>${escapeHtml(request.name)}</h3>
        <p>${escapeHtml(request.depot)} · ${escapeHtml(request.leaveType)} · ${escapeHtml(request.role || "Employee")}</p>
      </div>
      <span class="status ${statusClass}">${escapeHtml(request.status)}</span>
    </header>
    <p>${formatDate(request.startDate)} to ${formatDate(request.returnDate)}</p>
    <p>${escapeHtml(request.reason || "No note provided.")}</p>
    <footer>
      <p>Request ID: ${escapeHtml(request.id)}</p>
      <p>Approver: ${escapeHtml(request.assignedApproverName)} · ${escapeHtml(request.assignedApproverEmail)}</p>
    </footer>
    <p>Routing: ${escapeHtml(request.routingReason || "Depot approver")}</p>
  `;

  if (overlapWarnings.length) {
    const warning = document.createElement("div");
    warning.className = "coverage-warning";
    warning.innerHTML = `
      <strong>Coverage warning</strong>
      <p>The following people in this depot also have leave during this period:</p>
      <ul>
        ${overlapWarnings
          .map((item) => `<li>${escapeHtml(item.name)}: ${formatDate(item.startDate)} to ${formatDate(item.returnDate)} (${escapeHtml(item.status)})</li>`)
          .join("")}
      </ul>
    `;
    card.append(warning);
  }

  if (request.approvalEmailNote) {
    const emailNote = document.createElement("details");
    emailNote.className = "email-note";
    emailNote.innerHTML = `
      <summary>Approval email note</summary>
      <pre>${escapeHtml(request.approvalEmailNote)}</pre>
    `;
    card.append(emailNote);
  }

  if (request.managerNote) {
    const note = document.createElement("p");
    note.textContent = `Manager note: ${request.managerNote}`;
    card.append(note);
  }

  if (mode === "approve" && request.status === "Pending") {
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.innerHTML = `
      <button class="small-button approve" type="button" data-decision="Approved">Approve</button>
      <button class="small-button reject" type="button" data-decision="Rejected">Reject</button>
    `;
    actions.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-decision]");
      if (!button) return;
      decideRequest(request.id, button.dataset.decision);
    });
    card.append(actions);
  }

  return card;
}

function renderRequests() {
  const list = document.querySelector("#myRequests");
  const requests = workflowData.requests.filter((request) => request.email.toLowerCase() === currentUser.email.toLowerCase());
  document.querySelector("#requestCount").textContent = requests.length;
  list.innerHTML = "";

  if (!requests.length) {
    list.innerHTML = '<div class="empty-state"><p>No requests submitted yet.</p></div>';
    return;
  }

  requests.slice().reverse().forEach((request) => list.append(requestCard(request)));
}

function renderApprovals() {
  const list = document.querySelector("#approvalList");
  if (!canApprove()) {
    document.querySelector("#approvalCount").textContent = 0;
    list.innerHTML = '<div class="empty-state"><p>Supervisor permission is required.</p></div>';
    return;
  }

  const canSeeAll = currentUser.role === "super_admin" || hasPermission("view_all_time_off");
  const requests = workflowData.requests.filter((request) => {
    return canSeeAll || request.assignedApproverEmail.toLowerCase() === currentUser.email.toLowerCase();
  });

  document.querySelector("#approvalCount").textContent = requests.length;
  list.innerHTML = "";

  if (!requests.length) {
    list.innerHTML = '<div class="empty-state"><p>No requests are waiting for this account.</p></div>';
    return;
  }

  requests.slice().reverse().forEach((request) => list.append(requestCard(request, "approve")));
}

function renderAdmin() {
  const pendingUsers = document.querySelector("#pendingUsers");
  const approvedUsers = document.querySelector("#approvedUsers");
  const terminatedUsers = document.querySelector("#terminatedUsers");
  const approverList = document.querySelector("#approverList");
  const approvedEditableUsers = allUsersCache.filter((account) => account.status === "approved" && account.role !== "super_admin");
  const terminatedAccounts = allUsersCache.filter((account) => account.status === "terminated");

  renderAdminDirectory();
  renderAdminOverview();
  renderAdminDataLedger();
  document.querySelector("#pendingUserCount").textContent = pendingUsersCache.length;
  document.querySelector("#approverCount").textContent = getApprovers().length;
  pendingUsers.innerHTML = "";
  approvedUsers.innerHTML = "";
  terminatedUsers.innerHTML = "";
  approverList.innerHTML = "";

  if (!isAdminUser()) {
    pendingUsers.innerHTML = '<div class="empty-state"><p>Admin permission is required.</p></div>';
    approvedUsers.innerHTML = '<div class="empty-state"><p>Admin permission is required.</p></div>';
    terminatedUsers.innerHTML = '<div class="empty-state compact-empty"><p>Admin permission is required.</p></div>';
    approverList.innerHTML = '<div class="empty-state"><p>Admin permission is required to edit routing.</p></div>';
    renderPolicyAdmin();
    return;
  }

  if (!hasPermission("manage_users")) {
    pendingUsers.innerHTML = '<div class="empty-state"><p>User management permission is required.</p></div>';
    approvedUsers.innerHTML = '<div class="empty-state"><p>User management permission is required.</p></div>';
    terminatedUsers.innerHTML = '<div class="empty-state compact-empty"><p>User management permission is required.</p></div>';
  } else if (!pendingUsersCache.length) {
    pendingUsers.innerHTML = '<div class="empty-state"><p>No pending access requests.</p></div>';
  } else {
    pendingUsersCache.forEach((account) => {
      const row = document.createElement("article");
      row.className = "request-card";
      row.innerHTML = `
        <header>
          <div>
            <h3>${escapeHtml(account.name)}</h3>
            <p>${escapeHtml(account.email)}</p>
          </div>
          <span class="status">Pending</span>
        </header>
        <div class="actions">
          <label class="inline-role-select">
            Approve as
            <select>
              <option value="employee">Employee</option>
              <option value="supervisor">Supervisor/Manager</option>
              ${currentUser.role === "super_admin" ? '<option value="admin">Admin</option>' : ""}
            </select>
          </label>
          <div class="permission-grid" hidden>${permissionCheckboxesHtml([])}</div>
          <button class="small-button approve" type="button">Approve access</button>
        </div>
      `;
      wireRolePermissionToggle(row);
      row.querySelector("button").addEventListener("click", () => approveUser(account.id, row.querySelector("select").value, selectedPermissions(row)));
      pendingUsers.append(row);
    });
  }

  if (!hasPermission("manage_users")) {
    // Already rendered the no-permission state above.
  } else if (!approvedEditableUsers.length) {
    approvedUsers.innerHTML = '<div class="empty-state compact-empty"><p>No approved employee, supervisor, or admin accounts yet.</p></div>';
  } else {
    approvedUsers.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-data-table user-permission-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Role</th>
              <th>Admin checklist</th>
              <th>Account actions</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
    `;
    const tbody = approvedUsers.querySelector("tbody");
    approvedEditableUsers.forEach((account) => {
      const row = document.createElement("tr");
      row.innerHTML = `
        <td><strong>${escapeHtml(account.name)}</strong><p>${escapeHtml(account.email)}</p></td>
        <td>
          <label class="inline-role-select table-role-select">
            <span class="sr-only">Account role</span>
            <select>
              <option value="employee"${account.role === "employee" ? " selected" : ""}>Employee</option>
              <option value="supervisor"${account.role === "supervisor" ? " selected" : ""}>Supervisor/Manager</option>
              ${currentUser.role === "super_admin" ? `<option value="admin"${account.role === "admin" ? " selected" : ""}>Admin</option>` : ""}
            </select>
          </label>
        </td>
        <td>
          <details class="permission-dropdown"${account.role === "admin" ? " open" : ""}>
            <summary>${account.role === "admin" ? `${(account.permissions || []).length} permissions selected` : "Only for Admin role"}</summary>
            <div class="permission-grid"${account.role === "admin" ? "" : " hidden"}>${permissionCheckboxesHtml(account.permissions || [])}</div>
          </details>
        </td>
        <td>
          <div class="table-actions">
            <button class="small-button approve" type="button" data-save-role>Save</button>
            <button class="small-button" type="button" data-reset-password>Reset password</button>
            <button class="small-button reject" type="button" data-terminate-user>Terminate contract</button>
          </div>
        </td>
        <td><span class="status approved">Active</span><p class="form-message"></p></td>
      `;
      wireRolePermissionToggle(row);
      row.querySelector("[data-save-role]").addEventListener("click", () => updateUserRole(account.id, row.querySelector("select").value, row, selectedPermissions(row)));
      row.querySelector("[data-reset-password]").addEventListener("click", () => resetUserPassword(account.id, row));
      row.querySelector("[data-terminate-user]").addEventListener("click", () => terminateUser(account.id, account.name, row));
      tbody.append(row);
    });
  }

  if (hasPermission("manage_users")) {
    renderTerminatedUsers(terminatedAccounts);
  }

  if (!hasPermission("manage_depot_routing")) {
    approverList.innerHTML = '<div class="empty-state"><p>Depot routing permission is required.</p></div>';
    renderPolicyAdmin();
    return;
  }

  const form = document.createElement("form");
  form.className = "routing-form";
  form.innerHTML = getApprovers()
    .map(
      (approver, index) => `
        <article class="approver-row">
          <label>
            Depot
            <input value="${escapeHtml(approver.depot)}" readonly>
          </label>
          <label>
            Approver name
            <input name="name-${index}" value="${escapeHtml(approver.name)}" required>
          </label>
          <label>
            Approver email
            <input name="email-${index}" type="text" inputmode="email" value="${escapeHtml(approver.email)}" required>
          </label>
          <label>
            Backup email
            <input name="backup-${index}" type="text" inputmode="email" value="${escapeHtml(approver.backupEmail || "")}">
          </label>
        </article>
      `
    )
    .join("");

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.innerHTML = `
    <button class="primary-button" type="submit">Save routing</button>
    <p class="form-message" id="routingMessage"></p>
  `;
  form.append(actions);
  form.addEventListener("submit", saveRouting);
  approverList.append(form);
  renderPolicyAdmin();
}

function renderAdminDirectory() {
  const canManageUsers = hasPermission("manage_users");
  const canManageRouting = hasPermission("manage_depot_routing");
  const canManagePolicies = hasPermission("manage_policies");
  const canViewData = hasPermission("view_all_time_off") || hasPermission("view_payroll_reports") || hasPermission("view_onboarding");
  const accessMap = {
    overview: true,
    access: canManageUsers,
    routing: canManageRouting,
    policies: canManagePolicies,
    data: canViewData
  };

  if (!accessMap[activeAdminSection]) {
    activeAdminSection = "overview";
  }

  document.querySelectorAll("[data-admin-section]").forEach((button) => {
    const section = button.dataset.adminSection;
    button.hidden = !accessMap[section];
    button.classList.toggle("active", section === activeAdminSection);
  });

  document.querySelectorAll("[data-admin-panel]").forEach((panel) => {
    panel.classList.toggle("active-admin-section", panel.dataset.adminPanel === activeAdminSection);
  });
}

function renderTerminatedUsers(accounts) {
  const container = document.querySelector("#terminatedUsers");
  if (!container) return;

  if (!accounts.length) {
    container.innerHTML = '<div class="empty-state compact-empty"><p>No terminated accounts have been archived yet.</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="admin-table-wrap">
      <table class="admin-data-table terminated-user-table">
        <thead>
          <tr>
            <th>Employee</th>
            <th>Previous role</th>
            <th>Archived at</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${accounts
            .map(
              (account) => `
                <tr>
                  <td><strong>${escapeHtml(account.name)}</strong><p>${escapeHtml(account.email)}</p></td>
                  <td>${escapeHtml(getRoleLabel(account.role))}</td>
                  <td>${account.terminatedAt ? formatDateTime(account.terminatedAt) : "Archived"}</td>
                  <td><span class="status rejected">Terminated</span><p>Login disabled</p></td>
                </tr>
              `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderAdminOverview() {
  const approvedAccounts = allUsersCache.filter((account) => account.status === "approved");
  document.querySelector("#adminPendingMetric").textContent = pendingUsersCache.length;
  document.querySelector("#adminApprovedMetric").textContent = approvedAccounts.length;
  document.querySelector("#adminTimeOffMetric").textContent = workflowData.requests.length;
  document.querySelector("#adminPolicyMetric").textContent = adminPoliciesCache.length;
  renderIntegrationStatus();
}

function renderIntegrationStatus() {
  const panel = document.querySelector("#integrationStatusPanel");
  if (!panel) return;
  if (!integrationStatusCache) {
    panel.innerHTML = '<div class="empty-state compact-empty"><p>Integration status is available to admin users.</p></div>';
    return;
  }

  const config = integrationStatusCache.config || {};
  const events = integrationStatusCache.events || [];
  const item = (label, enabled) => `<span class="status ${enabled ? "approved" : ""}">${label}: ${enabled ? "Configured" : "Not configured"}</span>`;
  panel.innerHTML = `
    <div class="integration-status-grid">
      ${item("Google Sheets", config.sheets)}
      ${item("Google Drive", config.drive)}
      ${item("Google Calendar", config.calendar)}
      ${item("Company email", config.smtp)}
    </div>
    ${
      events.length
        ? `<div class="admin-table-wrap integration-events">
            <table class="admin-data-table">
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Target</th>
                  <th>Action</th>
                  <th>Status</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                ${events
                  .slice(0, 8)
                  .map(
                    (event) => `
                      <tr>
                        <td>${escapeHtml(event.module)}</td>
                        <td>${escapeHtml(event.target)}</td>
                        <td>${escapeHtml(event.action)}</td>
                        <td><span class="status ${event.status === "queued" ? "approved" : event.status === "failed" ? "rejected" : ""}">${escapeHtml(event.status)}</span></td>
                        <td>${escapeHtml(event.message || "")}<p>${formatDateTime(event.created_at)}</p></td>
                      </tr>
                    `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>`
        : '<div class="empty-state compact-empty"><p>No sync events yet. New requests will create sync records here.</p></div>'
    }
  `;
}

function renderAdminDataLedger() {
  const timeOffCount = document.querySelector("#adminTimeOffCount");
  const payrollCount = document.querySelector("#adminPayrollCount");
  const timeOffLedger = document.querySelector("#adminTimeOffLedger");
  const payrollLedger = document.querySelector("#adminPayrollLedger");
  const onboardingLedger = document.querySelector("#adminOnboardingLedger");

  timeOffCount.textContent = workflowData.requests.length;
  payrollCount.textContent = workflowData.payrollInquiries.length;

  if (!hasPermission("view_all_time_off")) {
    timeOffLedger.innerHTML = '<div class="empty-state compact-empty"><p>Time off report permission is required.</p></div>';
  } else if (!workflowData.requests.length) {
    timeOffLedger.innerHTML = '<div class="empty-state compact-empty"><p>No time off requests have been submitted yet.</p></div>';
  } else {
    timeOffLedger.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Depot</th>
              <th>Leave dates</th>
              <th>Type</th>
              <th>Status</th>
              <th>Approver</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            ${workflowData.requests
              .slice()
              .reverse()
              .map(
                (request) => `
                  <tr>
                    <td><strong>${escapeHtml(request.name)}</strong><p>${escapeHtml(request.email || "")}</p></td>
                    <td>${escapeHtml(request.depot)}</td>
                    <td>${formatDate(request.startDate)} to ${formatDate(request.returnDate)}</td>
                    <td>${escapeHtml(request.leaveType)}<p>${escapeHtml(request.role || "Employee")}</p></td>
                    <td><span class="status ${escapeHtml((request.status || "").toLowerCase())}">${escapeHtml(request.status)}</span></td>
                    <td>${escapeHtml(request.assignedApproverName || "")}<p>${escapeHtml(request.assignedApproverEmail || "")}</p></td>
                    <td>${escapeHtml(request.reason || "")}<p>Sheet: ${escapeHtml(request.sheetSyncStatus || "pending")} · Calendar: ${escapeHtml(request.calendarSyncStatus || "pending")}</p></td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  if (!hasPermission("view_payroll_reports")) {
    payrollLedger.innerHTML = '<div class="empty-state compact-empty"><p>Payroll report permission is required.</p></div>';
  } else if (!workflowData.payrollInquiries.length) {
    payrollLedger.innerHTML = '<div class="empty-state compact-empty"><p>No payroll inquiries have been submitted yet.</p></div>';
  } else {
    payrollLedger.innerHTML = `
      <div class="admin-table-wrap">
        <table class="admin-data-table">
          <thead>
            <tr>
              <th>Employee email</th>
              <th>Topic</th>
              <th>Details</th>
              <th>Submitted</th>
            </tr>
          </thead>
          <tbody>
            ${workflowData.payrollInquiries
              .slice()
              .reverse()
              .map(
                (item) => `
                  <tr>
                    <td>${escapeHtml(item.email)}</td>
                    <td>${escapeHtml(item.topic)}</td>
                    <td>${escapeHtml(item.details)}</td>
                    <td>${escapeHtml(item.timestamp)}<p>Sheet: ${escapeHtml(item.sheetSyncStatus || "pending")}</p></td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  if (!hasPermission("view_onboarding")) {
    onboardingLedger.innerHTML = '<div class="empty-state compact-empty"><p>Onboarding report permission is required.</p></div>';
  } else {
    onboardingLedger.innerHTML = '<div class="empty-state compact-empty"><p>Onboarding records will appear here after the onboarding form is connected to the database.</p></div>';
  }
}

function permissionCheckboxesHtml(selected = []) {
  return ADMIN_PERMISSIONS.map((permission) => {
    const checked = selected.includes(permission.id) ? " checked" : "";
    return `<label><input type="checkbox" value="${permission.id}"${checked}> ${permission.label}</label>`;
  }).join("");
}

function selectedPermissions(container) {
  return Array.from(container.querySelectorAll(".permission-grid input:checked")).map((input) => input.value);
}

function wireRolePermissionToggle(container) {
  const select = container.querySelector(".inline-role-select select");
  const permissions = container.querySelector(".permission-grid");
  const summary = container.querySelector(".permission-dropdown summary");
  if (!select || !permissions) return;
  const sync = () => {
    permissions.hidden = select.value !== "admin";
    if (summary) {
      const selectedCount = selectedPermissions(container).length;
      summary.textContent = select.value === "admin" ? `${selectedCount} permissions selected` : "Only for Admin role";
    }
  };
  select.addEventListener("change", sync);
  permissions.querySelectorAll("input").forEach((input) => input.addEventListener("change", sync));
  sync();
}

function renderPolicies() {
  const list = document.querySelector("#announcementList");
  list.innerHTML = "";

  if (!employeePoliciesCache.length) {
    list.innerHTML = '<div class="empty-state"><p>No company policies have been published yet.</p></div>';
    return;
  }

  employeePoliciesCache.forEach((policy) => {
    const acknowledged = Boolean(policy.acknowledged_at);
    const card = document.createElement("article");
    card.className = "notice-card policy-card";
    card.innerHTML = `
      <div>
        <time>Effective ${formatDate(policy.effective_date)}</time>
        <h2>${escapeHtml(policy.title)}</h2>
        <p>${escapeHtml(policy.summary)}</p>
      </div>
      <div class="policy-card-actions">
        <span class="status ${acknowledged ? "approved" : ""}">${acknowledged ? "Acknowledged" : "Needs review"}</span>
        <button class="secondary-button" type="button">Open policy</button>
      </div>
    `;
    card.querySelector("button").addEventListener("click", () => openPolicy(policy.id));
    list.append(card);
  });
}

async function openPolicy(id) {
  const list = document.querySelector("#announcementList");
  try {
    const { policy } = await api(`/api/policies/${id}`);
    const acknowledged = Boolean(policy.acknowledged_at);
    const attachments = policy.attachments || [];
    list.innerHTML = `
      <article class="panel policy-detail">
        <div class="panel-heading">
          <div>
            <p class="panel-kicker">Company policy</p>
            <h2>${escapeHtml(policy.title)}</h2>
          </div>
          <span class="status ${acknowledged ? "approved" : ""}">${acknowledged ? "Acknowledged" : "Needs review"}</span>
        </div>
        <p><strong>Effective date:</strong> ${formatDate(policy.effective_date)}</p>
        <p>${escapeHtml(policy.summary)}</p>
        <div class="policy-body">${escapeHtml(policy.body).replaceAll("\n", "<br>")}</div>
        ${
          attachments.length
            ? `<div class="attachment-list">
                <h3>Attachments</h3>
                ${attachments
                  .map(
                    (attachment) => `
                      <div class="attachment-row">
                        <span>${escapeHtml(attachment.fileName)}</span>
                        <div class="attachment-actions">
                          <a class="attachment-link" href="/api/policies/${policy.id}/attachments/${attachment.id}" target="_blank" rel="noopener">View</a>
                          <button class="attachment-link" type="button" data-download-url="/api/policies/${policy.id}/attachments/${attachment.id}?download=1" data-file-name="${escapeHtml(attachment.fileName)}">Download</button>
                        </div>
                      </div>
                    `
                  )
                  .join("")}
              </div>`
            : '<div class="attachment-list empty-attachments"><p>No attachments for this policy.</p></div>'
        }
        <div class="actions">
          <button class="small-button" id="backToPoliciesButton" type="button">Back to policies</button>
          ${acknowledged ? "" : '<button class="primary-button" id="acknowledgePolicyButton" type="button">Acknowledge policy</button>'}
        </div>
        <p class="form-message" id="policyMessage"></p>
      </article>
    `;
    document.querySelector("#backToPoliciesButton").addEventListener("click", renderPolicies);
    document.querySelectorAll("[data-download-url]").forEach((button) => {
      button.addEventListener("click", () => downloadAttachment(button.dataset.downloadUrl, button.dataset.fileName));
    });
    const ackButton = document.querySelector("#acknowledgePolicyButton");
    if (ackButton) {
      ackButton.addEventListener("click", async () => {
        const message = document.querySelector("#policyMessage");
        try {
          await api(`/api/policies/${id}/acknowledge`, { method: "POST", body: "{}" });
          setMessage(message, "Policy acknowledged.", "success");
          await refreshEmployeePolicies();
          await openPolicy(id);
          if (isAdminUser()) {
            await refreshAdminData();
            renderPolicyAdmin();
          }
        } catch (error) {
          setMessage(message, error.message, "error");
        }
      });
    }
  } catch (error) {
    list.innerHTML = `<div class="empty-state"><p>${escapeHtml(error.message)}</p></div>`;
  }
}

async function downloadAttachment(url, fileName) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    alert("Could not download this attachment.");
    return;
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName || "attachment";
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

function ensurePolicyAdminPanel() {
  let panel = document.querySelector("#policyAdminPanel");
  if (panel) return panel;

  panel = document.createElement("div");
  panel.id = "policyAdminPanel";
  panel.className = "admin-policy-section";
  document.querySelector("#adminPoliciesSection").append(panel);
  return panel;
}

function renderPolicyAdmin() {
  const panel = ensurePolicyAdminPanel();
  if (!hasPermission("manage_policies")) {
    panel.innerHTML = "";
    return;
  }

  const editingPolicy = adminPoliciesCache.find((policy) => policy.id === editingPolicyId);
  const draftCount = adminPoliciesCache.filter((policy) => policy.status === "draft").length;
  const publishedCount = adminPoliciesCache.filter((policy) => policy.status === "published").length;
  panel.innerHTML = `
    <div class="layout-two">
      <form class="panel" id="policyForm">
        <div>
          <p class="panel-kicker">Company policies</p>
          <h2>${editingPolicy ? "Edit draft policy" : "Create policy"}</h2>
        </div>
        <label>
          Title
          <input name="title" value="${escapeHtml(editingPolicy?.title || "")}" required>
        </label>
        <label>
          Summary for email
          <textarea name="summary" rows="3" required>${escapeHtml(editingPolicy?.summary || "")}</textarea>
        </label>
        <label>
          Full policy content
          <textarea name="body" rows="8" required>${escapeHtml(editingPolicy?.body || "")}</textarea>
        </label>
        <label>
          Effective date
          <input name="effectiveDate" type="date" value="${escapeHtml(editingPolicy?.effective_date || "")}" required>
        </label>
        <label>
          Attachments
          <input name="attachments" type="file" multiple>
        </label>
        <p class="form-message">Attach PDFs or documents that should be sent with the policy email. Editing a draft replaces existing attachments only if new files are selected.</p>
        <div class="actions">
          <button class="primary-button" type="submit">${editingPolicy ? "Save draft" : "Create draft"}</button>
          ${editingPolicy ? '<button class="small-button" id="cancelPolicyEdit" type="button">Cancel edit</button>' : ""}
        </div>
        <p class="form-message" id="policyFormMessage"></p>
      </form>

      <div class="panel">
        <div class="panel-heading">
          <div>
            <p class="panel-kicker">Publishing</p>
            <h2>Drafts ready to publish</h2>
          </div>
          <span>${draftCount}</span>
        </div>
        <p class="form-message">Publishing sends this policy to approved users and creates the acknowledgement tracking record.</p>
        <div class="request-list" id="adminPolicyList"></div>
      </div>
    </div>

    <div class="panel policy-tracking-panel">
      <div class="panel-heading">
        <div>
          <p class="panel-kicker">Acknowledgement tracking</p>
          <h2>Published policies</h2>
        </div>
        <span>${publishedCount}</span>
      </div>
      <div class="request-list" id="adminPolicyTrackingList"></div>
    </div>
  `;

  document.querySelector("#policyForm").addEventListener("submit", savePolicyDraft);
  document.querySelector("#cancelPolicyEdit")?.addEventListener("click", () => {
    editingPolicyId = null;
    renderPolicyAdmin();
  });
  renderAdminPolicyList();
  renderPolicyTrackingList();
}

function renderAdminPolicyList() {
  const list = document.querySelector("#adminPolicyList");
  if (!list) return;
  list.innerHTML = "";
  const drafts = adminPoliciesCache.filter((policy) => policy.status === "draft");

  if (!drafts.length) {
    list.innerHTML = '<div class="empty-state compact-empty"><p>No draft policies are waiting to publish.</p></div>';
    return;
  }

  drafts.forEach((policy) => {
    const row = document.createElement("article");
    row.className = "request-card";
    row.innerHTML = `
      <header>
        <div>
          <h3>${escapeHtml(policy.title)}</h3>
          <p>${escapeHtml(policy.summary)}</p>
        </div>
        <span class="status">${escapeHtml(policy.status)}</span>
      </header>
      <p>Effective ${formatDate(policy.effective_date)} · Created by ${escapeHtml(policy.created_by_name || "Admin")}</p>
      <p>Attachments: ${Number(policy.attachment_count || 0)}</p>
      <div class="actions">
        <button class="small-button" type="button" data-edit="${policy.id}">Edit draft</button>
        <button class="primary-button" type="button" data-send="${policy.id}">Publish policy</button>
      </div>
    `;
    row.addEventListener("click", handlePolicyAction);
    list.append(row);
  });
}

function renderPolicyTrackingList() {
  const list = document.querySelector("#adminPolicyTrackingList");
  if (!list) return;
  list.innerHTML = "";
  const publishedPolicies = adminPoliciesCache.filter((policy) => policy.status === "published");

  if (!publishedPolicies.length) {
    list.innerHTML = '<div class="empty-state compact-empty"><p>No published policies to track yet.</p></div>';
    return;
  }

  publishedPolicies.forEach((policy) => {
    const failed = Number(policy.failed_count || 0);
    const sent = Number(policy.sent_count || 0);
    const recipients = Number(policy.recipient_count || 0);
    const acknowledged = Number(policy.acknowledged_count || 0);
    const pending = Math.max(recipients - acknowledged, 0);
    const failedRecipients = failedRecipientsCache.filter((item) => item.policy_id === policy.id);
    const isOpen = Boolean(policyRecipientsCache[policy.id]);
    const row = document.createElement("article");
    row.className = "request-card policy-tracking-card";
    row.innerHTML = `
      <header>
        <div>
          <h3>${escapeHtml(policy.title)}</h3>
          <p>${escapeHtml(policy.summary)}</p>
        </div>
        <span class="status approved">Published</span>
      </header>
      <p>Effective ${formatDate(policy.effective_date)} · Published ${policy.sent_at ? formatDateTime(policy.sent_at) : "not sent yet"} · Attachments: ${Number(policy.attachment_count || 0)}</p>
      <div class="policy-stat-strip">
        <span><strong>${recipients}</strong> recipients</span>
        <span><strong>${acknowledged}</strong> acknowledged</span>
        <span><strong>${pending}</strong> pending</span>
        <span><strong>${sent}</strong> email sent</span>
        <span><strong>${failed}</strong> failed</span>
      </div>
      ${
        failedRecipients.length
          ? `<details class="email-note"><summary>Failed recipients</summary><pre>${failedRecipients
              .map((item) => `${item.email}: ${item.email_error || "Send failed"}`)
              .join("\n")}</pre></details>`
          : ""
      }
      <div class="actions">
        <button class="small-button" type="button" data-recipients="${policy.id}">${isOpen ? "Hide acknowledgement table" : "Open acknowledgement table"}</button>
        ${failed ? `<button class="small-button reject" type="button" data-retry="${policy.id}">Retry failed emails</button>` : ""}
      </div>
      <div class="policy-recipient-detail" id="policyRecipients-${policy.id}"></div>
    `;
    row.addEventListener("click", handlePolicyAction);
    list.append(row);
    renderPolicyRecipients(policy.id);
  });
}

async function handlePolicyAction(event) {
  const editButton = event.target.closest("[data-edit]");
  const sendButton = event.target.closest("[data-send]");
  const retryButton = event.target.closest("[data-retry]");
  const recipientsButton = event.target.closest("[data-recipients]");

  if (editButton) {
    editingPolicyId = Number(editButton.dataset.edit);
    renderPolicyAdmin();
    return;
  }

  if (sendButton) {
    await runPolicyMutation(`/api/admin/policies/${sendButton.dataset.send}/send`, "Policy published. Email delivery statuses were updated.");
  }

  if (retryButton) {
    await runPolicyMutation(`/api/admin/policies/${retryButton.dataset.retry}/retry-failed`, "Failed recipients retried.");
  }

  if (recipientsButton) {
    await togglePolicyRecipients(Number(recipientsButton.dataset.recipients));
  }
}

async function togglePolicyRecipients(policyId) {
  if (policyRecipientsCache[policyId]) {
    delete policyRecipientsCache[policyId];
    renderPolicyTrackingList();
    return;
  }

  const { recipients } = await api(`/api/admin/policies/${policyId}/recipients`);
  policyRecipientsCache[policyId] = recipients;
  renderPolicyTrackingList();
}

function renderPolicyRecipients(policyId) {
  const container = document.querySelector(`#policyRecipients-${policyId}`);
  if (!container) return;
  const recipients = policyRecipientsCache[policyId];
  if (!recipients) {
    container.innerHTML = "";
    return;
  }

  if (!recipients.length) {
    container.innerHTML = '<div class="empty-state compact-empty"><p>No recipients have been assigned yet.</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="recipient-table-wrap">
      <table class="recipient-table">
        <thead>
          <tr>
            <th>Employee</th>
            <th>Email</th>
            <th>Email status</th>
            <th>Acknowledgement</th>
            <th>Sent at</th>
          </tr>
        </thead>
        <tbody>
          ${recipients
            .map((recipient) => {
              const acknowledged = Boolean(recipient.acknowledged_at);
              return `
                <tr>
                  <td>${escapeHtml(recipient.name)}</td>
                  <td>${escapeHtml(recipient.email)}</td>
                  <td>
                    <span class="status ${recipient.email_status === "failed" ? "rejected" : recipient.email_status === "sent" ? "approved" : ""}">
                      ${escapeHtml(recipient.email_status || "pending")}
                    </span>
                    ${recipient.email_error ? `<p>${escapeHtml(recipient.email_error)}</p>` : ""}
                  </td>
                  <td>
                    <span class="status ${acknowledged ? "approved" : ""}">${acknowledged ? "Acknowledged" : "Not acknowledged"}</span>
                    ${acknowledged ? `<p>${formatDateTime(recipient.acknowledged_at)}</p>` : ""}
                  </td>
                  <td>${recipient.sent_at ? formatDateTime(recipient.sent_at) : "Not sent"}</td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

async function runPolicyMutation(path, successMessage) {
  const message = document.querySelector("#policyFormMessage");
  try {
    await api(path, { method: "POST", body: "{}" });
    await refreshEmployeePolicies();
    await refreshAdminData();
    setMessage(message, successMessage, "success");
    renderDashboard();
    renderPolicies();
    renderPolicyAdmin();
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

async function savePolicyDraft(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.querySelector("#policyFormMessage");
  const attachmentFiles = Array.from(form.elements.attachments.files || []);
  const payload = {
    title: form.elements.title.value.trim(),
    summary: form.elements.summary.value.trim(),
    body: form.elements.body.value.trim(),
    effectiveDate: form.elements.effectiveDate.value,
    attachments: attachmentFiles.length ? await readAttachments(attachmentFiles) : undefined
  };

  try {
    const path = editingPolicyId ? `/api/admin/policies/${editingPolicyId}` : "/api/admin/policies";
    const method = editingPolicyId ? "PUT" : "POST";
    await api(path, { method, body: JSON.stringify(payload) });
    editingPolicyId = null;
    await refreshAdminData();
    setMessage(message, "Policy draft saved.", "success");
    renderPolicyAdmin();
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

function readAttachments(files) {
  return Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener("load", () => {
            const dataUrl = String(reader.result || "");
            resolve({
              fileName: file.name,
              mimeType: file.type || "application/octet-stream",
              dataBase64: dataUrl.split(",")[1] || ""
            });
          });
          reader.addEventListener("error", () => reject(new Error(`Could not read ${file.name}.`)));
          reader.readAsDataURL(file);
        })
    )
  );
}

async function approveUser(id, role = "employee", permissions = []) {
  try {
    await api(`/api/admin/users/${id}/approve`, { method: "POST", body: JSON.stringify({ role, permissions }) });
    await refreshAdminData();
    renderDashboard();
    renderAdmin();
  } catch (error) {
    alert(error.message);
  }
}

async function updateUserRole(id, role, row, permissions = []) {
  const message = row.querySelector(".form-message");
  try {
    await api(`/api/admin/users/${id}/role`, { method: "PUT", body: JSON.stringify({ role, permissions }) });
    await refreshAdminData();
    setMessage(message, "Role saved.", "success");
    renderAdmin();
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

async function resetUserPassword(id, row) {
  const message = row.querySelector(".form-message");
  const newPassword = window.prompt("Enter a temporary password with at least 6 characters:");
  if (newPassword === null) return;

  try {
    await api(`/api/admin/users/${id}/reset-password`, { method: "POST", body: JSON.stringify({ newPassword }) });
    setMessage(message, "Temporary password saved. Ask the user to sign in and change it.", "success");
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

async function terminateUser(id, name, row) {
  const message = row.querySelector(".form-message");
  const confirmed = window.confirm(`Terminate ${name}'s contract and archive this account? This user will no longer be able to sign in.`);
  if (!confirmed) return;

  try {
    await api(`/api/admin/users/${id}/terminate`, { method: "POST", body: "{}" });
    await refreshAdminData();
    renderDashboard();
    renderAdmin();
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

async function decideRequest(id, decision) {
  if (!currentUser) return;
  const managerNote = window.prompt("Manager note (optional):", "") || "";
  try {
    await api(`/api/time-off/${encodeURIComponent(id)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision, managerNote })
    });
    await refreshWorkflowData();
    await refreshAdminData();
    renderDashboard();
    renderRequests();
    renderApprovals();
    renderAdmin();
  } catch (error) {
    alert(error.message);
  }
}

async function saveRouting(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.querySelector("#routingMessage");
  const nextApprovers = getApprovers().map((approver, index) => {
    const name = form.elements[`name-${index}`].value.trim();
    const email = normalizeEmail(form.elements[`email-${index}`].value);
    const backupEmail = normalizeEmail(form.elements[`backup-${index}`].value);
    return { ...approver, name, email, backupEmail };
  });

  const invalid = nextApprovers.find((approver) => {
    return !approver.name || !isValidEmail(approver.email) || (approver.backupEmail && !isValidEmail(approver.backupEmail));
  });

  if (invalid) {
    setMessage(message, `Please check the routing details for ${invalid.depot}.`, "error");
    return;
  }

  try {
    const { approvers } = await api("/api/admin/depot-approvers", {
      method: "PUT",
      body: JSON.stringify({ approvers: nextApprovers })
    });
    workflowData.approvers = approvers;
    renderDepotOptions();
    await refreshAdminData();
    renderAdmin();
    setMessage(document.querySelector("#routingMessage"), "Routing saved. New leave requests will use these approvers.", "success");
  } catch (error) {
    setMessage(message, error.message, "error");
  }
}

function switchView(viewId) {
  if (adminOnlyViews.includes(viewId) && !isAdminUser()) {
    viewId = "dashboardView";
  }
  if (approvalViews.includes(viewId) && !canApprove()) {
    viewId = "dashboardView";
  }

  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === viewId));
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active-view", view.id === viewId));
  viewTitle.textContent = titleByView[viewId];
  window.scrollTo({ top: 0, behavior: "smooth" });
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(loginForm);

  try {
    const { user } = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        email: normalizeEmail(form.get("email")),
        password: form.get("password")
      })
    });
    currentUser = user;
    loginForm.reset();
    setMessage(loginMessage, "");
    await renderShell();
  } catch (error) {
    setMessage(loginMessage, error.message, "error");
  }
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(registerForm);

  try {
    await api("/api/register", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name").trim(),
        email: normalizeEmail(form.get("email")),
        password: form.get("password")
      })
    });
    registerForm.reset();
    setMessage(registerMessage, "Access request submitted. An admin can approve it from the Admin tab before you sign in.", "success");
    await renderShell();
  } catch (error) {
    setMessage(registerMessage, error.message, "error");
  }
});

timeOffForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(timeOffForm);
  const depot = form.get("depot");
  const role = form.get("role");
  const isManagerRequest = role === "Supervisor/Manager";
  const approver = isManagerRequest ? getOfficeApprover() : findApprover(depot);
  const routingReason = isManagerRequest ? "Manager request routed to Office approver" : "Depot approver";

  if (!approver) {
    setMessage(requestMessage, "Please select a valid depot and confirm Office routing is configured.", "error");
    return;
  }

  const startDate = form.get("startDate");
  const returnDate = form.get("returnDate");
  if (returnDate < startDate) {
    setMessage(requestMessage, "Return to work date cannot be before the start date.", "error");
    return;
  }

  try {
    const { request } = await api("/api/time-off", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name").trim(),
        depot,
        startDate,
        returnDate,
        leaveType: form.get("leaveType"),
        role,
        reason: form.get("reason").trim()
      })
    });
    await refreshWorkflowData();
    await refreshAdminData();
    const keepName = timeOffForm.elements.name.value;
    timeOffForm.reset();
    timeOffForm.elements.name.value = keepName;
    timeOffForm.elements.role.value = "Employee";
    setMessage(requestMessage, `Submitted. Assigned to ${request.assignedApproverName} (${request.assignedApproverEmail}).`, "success");
    renderDashboard();
    renderRequests();
    renderApprovals();
    renderAdmin();
  } catch (error) {
    setMessage(requestMessage, error.message, "error");
  }
});

payrollForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(payrollForm);
  try {
    await api("/api/payroll-inquiries", {
      method: "POST",
      body: JSON.stringify({
        topic: form.get("topic"),
        details: form.get("details").trim()
      })
    });
    await refreshWorkflowData();
    await refreshAdminData();
    payrollForm.reset();
    setMessage(payrollMessage, "Payroll inquiry saved to the portal database.", "success");
    renderAdmin();
  } catch (error) {
    setMessage(payrollMessage, error.message, "error");
  }
});

async function changeOwnPassword() {
  const currentPassword = window.prompt("Enter your current password:");
  if (currentPassword === null) return;
  const newPassword = window.prompt("Enter your new password with at least 6 characters:");
  if (newPassword === null) return;
  const confirmPassword = window.prompt("Confirm your new password:");
  if (confirmPassword === null) return;

  if (newPassword !== confirmPassword) {
    alert("New passwords do not match.");
    return;
  }

  try {
    await api("/api/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword })
    });
    alert("Password changed successfully.");
  } catch (error) {
    alert(error.message);
  }
}

async function logout() {
  await api("/api/logout", { method: "POST", body: "{}" }).catch(() => {});
  currentUser = null;
  allUsersCache = [];
  pendingUsersCache = [];
  employeePoliciesCache = [];
  adminPoliciesCache = [];
  failedRecipientsCache = [];
  policyRecipientsCache = {};
  renderShell();
}

document.querySelector("#logoutButton").addEventListener("click", logout);
document.querySelector("#topLogoutButton").addEventListener("click", logout);
document.querySelector("#changePasswordButton").addEventListener("click", changeOwnPassword);

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.view));
});

document.querySelectorAll("[data-jump]").forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.jump));
});

document.querySelectorAll("[data-admin-section]").forEach((button) => {
  button.addEventListener("click", () => {
    activeAdminSection = button.dataset.adminSection;
    renderAdminDirectory();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
});

async function init() {
  renderDepotOptions();
  try {
    await refreshSession();
  } catch {
    currentUser = null;
  }
  await renderShell();
}

init();
