import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = import.meta.env.VITE_API_BASE || "http://127.0.0.1:4000";
const TOKEN_KEY = "vendo_admin_token";
const NGROK_HEADERS = { "ngrok-skip-browser-warning": "true" };

const TIME_PRESETS = [
  { label: "Unlimited", minutes: 0 },
  { label: "30 mins", minutes: 30 },
  { label: "1 hour", minutes: 60 },
  { label: "3 hours", minutes: 180 },
  { label: "1 day", minutes: 1440 },
];

function formatBytes(bytes = 0) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(1)} ${units[i]}`;
}

function formatDurationLabel(seconds = 0) {
  const sec = Number(seconds || 0);
  if (!sec) return "Unlimited";
  if (sec % 86400 === 0) return `${sec / 86400}d`;
  if (sec % 3600 === 0) return `${sec / 3600}h`;
  return `${Math.round(sec / 60)}m`;
}

function parseRosDurationToSec(raw = "") {
  if (!raw) return null;
  const hms = raw.match(/^(\d+):(\d{2}):(\d{2})$/);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);

  let total = 0;
  const w = raw.match(/(\d+)w/);
  const d = raw.match(/(\d+)d/);
  const h = raw.match(/(\d+)h/);
  const m = raw.match(/(\d+)m/);
  const s = raw.match(/(\d+)s/);
  if (w) total += Number(w[1]) * 604800;
  if (d) total += Number(d[1]) * 86400;
  if (h) total += Number(h[1]) * 3600;
  if (m) total += Number(m[1]) * 60;
  if (s) total += Number(s[1]);
  return total > 0 || raw.endsWith("s") ? total : null;
}

function formatDuration(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function formatDateTime12h(raw) {
  if (!raw) return null;
  const normalized = String(raw).includes("T") ? raw : raw.replace(" ", "T");
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function formatHistoryStatus(row) {
  if (!row.ended_at) return "Active";
  return row.end_reason === "expired" ? "Expired" : "Disconnected";
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const tokenRef = useRef(token);

  const [authState, setAuthState] = useState({
    checked: false,
    setupRequired: false,
    authenticated: false,
    admin: null,
  });
  const [authForm, setAuthForm] = useState({ username: "", password: "" });
  const [authError, setAuthError] = useState("");

  const [activeUsers, setActiveUsers] = useState([]);
  const [batches, setBatches] = useState([]);
  const [selectedBatch, setSelectedBatch] = useState(null);
  const selectedBatchIdRef = useRef(null);

  const [vouchers, setVouchers] = useState([]);
  const [historyRows, setHistoryRows] = useState([]);
  const [snapshotInfo, setSnapshotInfo] = useState(null);
  const [salesSummary, setSalesSummary] = useState({
    todayPesos: 0,
    todayCount: 0,
    last24hPesos: 0,
    last24hCount: 0,
    totalPesos: 0,
    totalCount: 0,
  });
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [copiedCode, setCopiedCode] = useState("");

  const [searchCode, setSearchCode] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("all");
  const [historyPeriod, setHistoryPeriod] = useState("all");
  const [printPreset, setPrintPreset] = useState("bond");
  const [printMode, setPrintMode] = useState("batch");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [confirmKickId, setConfirmKickId] = useState(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const [form, setForm] = useState({
    label: "Daily Batch",
    prefix: "DS",
    profile: "default",
    quantity: 10,
    pricePesos: 5,
    durationMinutes: 60,
  });

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    selectedBatchIdRef.current = selectedBatch?.id ?? null;
  }, [selectedBatch]);

  const apiFetch = useCallback(async (endpoint, options = {}) => {
    const { token: overrideToken, headers: extraHeaders, ...rest } = options;
    const currentToken = overrideToken ?? tokenRef.current;
    const headers = {
      ...NGROK_HEADERS,
      ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
      ...(extraHeaders || {}),
    };
    const res = await fetch(`${API}${endpoint}`, {
      ...rest,
      headers,
    });
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      tokenRef.current = "";
      setToken("");
      setAuthState((prev) => ({ ...prev, authenticated: false, admin: null }));
    }
    return res;
  }, []);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    try {
      setLoading(true);
      setAuthError("");
      const endpoint = authState.setupRequired ? "/api/auth/setup" : "/api/auth/login";
      const res = await fetch(`${API}${endpoint}`, {
        method: "POST",
        headers: {
          ...NGROK_HEADERS,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(authForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Authentication failed");
      localStorage.setItem(TOKEN_KEY, data.token);
      tokenRef.current = data.token;
      setToken(data.token);
      setAuthForm({ username: "", password: "" });
      setAuthState({
        checked: true,
        setupRequired: false,
        authenticated: true,
        admin: data.admin,
      });
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    tokenRef.current = "";
    setToken("");
    setAuthState((prev) => ({ ...prev, authenticated: false, admin: null }));
  }

  const loadActiveUsers = useCallback(async () => {
    const res = await apiFetch("/api/active-users");
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || data.error || "Failed to load active users");
    const enriched = (data.users || []).map((u) => ({
      ...u,
      uptimeSec: parseRosDurationToSec(u.uptime),
      leftSec: parseRosDurationToSec(u.sessionTimeLeft),
    }));
    setActiveUsers(enriched);
  }, [apiFetch]);

  const loadHistory = useCallback(async () => {
    const res = await apiFetch("/api/vouchers/history?limit=500");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load session history");
    setHistoryRows(data.history || []);
  }, [apiFetch]);

  const loadSalesSummary = useCallback(async () => {
    const res = await apiFetch("/api/sales/summary");
    const data = await res.json();
    if (!res.ok) return;
    setSalesSummary({
      todayPesos: Number(data.todayPesos || 0),
      todayCount: Number(data.todayCount || 0),
      last24hPesos: Number(data.last24hPesos || 0),
      last24hCount: Number(data.last24hCount || 0),
      totalPesos: Number(data.totalPesos || 0),
      totalCount: Number(data.totalCount || 0),
    });
  }, [apiFetch]);

  const loadStatus = useCallback(async () => {
    const res = await apiFetch("/api/status");
    if (!res.ok) return;
    const data = await res.json();
    setSnapshotInfo(data.snapshot || null);
  }, [apiFetch]);

  const openBatch = useCallback(
    async (batchId) => {
      const res = await apiFetch(`/api/batches/${batchId}/vouchers`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load batch vouchers");
      selectedBatchIdRef.current = data.batch?.id ?? null;
      setSelectedBatch(data.batch);
      setVouchers(data.vouchers || []);
    },
    [apiFetch]
  );

  const loadBatches = useCallback(
    async (preferredId = null) => {
      const res = await apiFetch("/api/batches");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load batches");
      const list = data.batches || [];
      setBatches(list);

      if (!list.length) {
        selectedBatchIdRef.current = null;
        setSelectedBatch(null);
        setVouchers([]);
        return;
      }
      const currentSelectedId = selectedBatchIdRef.current;
      const targetId =
        preferredId ??
        (list.some((b) => b.id === currentSelectedId) ? currentSelectedId : list[0].id);
      await openBatch(targetId);
    },
    [apiFetch, openBatch]
  );

  const refreshAll = useCallback(async () => {
    try {
      setLoading(true);
      await Promise.all([
        loadActiveUsers(),
        loadBatches(),
        loadHistory(),
        loadSalesSummary(),
        loadStatus(),
      ]);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }, [loadActiveUsers, loadBatches, loadHistory, loadSalesSummary, loadStatus]);

  useEffect(() => {
    let cancelled = false;
    const currentToken = token;

    (async () => {
      try {
        const res = await fetch(`${API}/api/auth/me`, {
          headers: {
            ...NGROK_HEADERS,
            ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
          },
        });
        const data = await res.json();
        if (cancelled) return;
        setAuthState({
          checked: true,
          setupRequired: Boolean(data.setupRequired),
          authenticated: Boolean(data.authenticated),
          admin: data.admin || null,
        });
      } catch {
        if (!cancelled) {
          setAuthState((prev) => ({ ...prev, checked: true }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!authState.authenticated) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        await Promise.all([
          loadActiveUsers(),
          loadBatches(),
          loadHistory(),
          loadSalesSummary(),
          loadStatus(),
        ]);
      } catch (err) {
        if (!cancelled) setStatusMsg(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const poll = setInterval(() => {
      loadActiveUsers().catch(() => {});
      loadHistory().catch(() => {});
      loadSalesSummary().catch(() => {});
      loadStatus().catch(() => {});
    }, 10000);

    const tick = setInterval(() => {
      setActiveUsers((prev) =>
        prev.map((u) => ({
          ...u,
          uptimeSec: u.uptimeSec == null ? null : u.uptimeSec + 1,
          leftSec: u.leftSec == null ? null : Math.max(0, u.leftSec - 1),
        }))
      );
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [authState.authenticated, loadActiveUsers, loadBatches, loadHistory, loadSalesSummary, loadStatus]);

  function triggerPrint(mode) {
    setPrintMode(mode);
    setTimeout(() => window.print(), 60);
  }

  async function handleCopyCode(code) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(""), 1400);
    } catch {
      setStatusMsg(`Code: ${code}`);
    }
  }

  async function handleBackupDb() {
    try {
      setLoading(true);
      setStatusMsg("");
      const res = await apiFetch("/api/backups", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Backup failed");
      setStatusMsg(`Backup saved: ${data.fileName}`);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleVoucher(v) {
    try {
      setStatusMsg("");
      const nextDisabled = !v.user_disabled;
      const res = await apiFetch(`/api/vouchers/${encodeURIComponent(v.code)}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled: nextDisabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || "Toggle failed");
      setStatusMsg(`Voucher ${v.code} ${nextDisabled ? "disabled" : "enabled"} on RouterOS.`);
      if (selectedBatch) await openBatch(selectedBatch.id);
    } catch (err) {
      setStatusMsg(err.message);
    }
  }

  async function handleClearHistory(clearSales = false) {
    try {
      setLoading(true);
      setStatusMsg("");
      const res = await apiFetch(
        `/api/vouchers/history${clearSales ? "?clearSales=1" : ""}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to clear session history");
      setConfirmClearHistory(false);
      setStatusMsg(
        `Cleared ${data.deletedHistory} session history records${
          clearSales ? ` and ${data.deletedSales} sales logs` : ""
        }${data.backup?.fileName ? ` (backed up to ${data.backup.fileName})` : ""}.`
      );
      await Promise.all([
        loadHistory(),
        loadSalesSummary(),
        selectedBatch ? openBatch(selectedBatch.id) : Promise.resolve(),
      ]);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleDisconnect(userObj) {
    try {
      setStatusMsg("");
      const sessionId = userObj.id || userObj.user;
      const res = await apiFetch(
        `/api/active-users/${encodeURIComponent(sessionId)}/disconnect`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user: userObj.user,
            address: userObj.address,
            mac: userObj.mac,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || "Disconnect failed");
      setConfirmKickId(null);
      setStatusMsg(`Disconnected ${userObj.user || sessionId}`);
      await Promise.all([loadActiveUsers(), loadHistory()]);
    } catch (err) {
      setStatusMsg(err.message);
    }
  }

  async function handleDeleteBatch(batchId) {
    try {
      setLoading(true);
      setStatusMsg("");
      const res = await apiFetch(`/api/batches/${batchId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setConfirmDeleteId(null);
      setStatusMsg(`Removed Batch #${batchId} (${data.removedFromRouter} RouterOS users removed).`);
      await Promise.all([loadBatches(), loadHistory(), loadSalesSummary()]);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRetryBatch(batchId) {
    try {
      setLoading(true);
      setStatusMsg("");
      const res = await apiFetch(`/api/batches/${batchId}/retry-failed`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Retry failed");
      setStatusMsg(`Batch #${batchId}: retried ${data.retried}, synced ${data.synced}.`);
      await openBatch(batchId);
      await loadBatches(batchId);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateBatch(e) {
    e.preventDefault();
    try {
      setLoading(true);
      setStatusMsg("");
      const res = await apiFetch("/api/vouchers/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: form.label,
          prefix: form.prefix,
          profile: form.profile,
          quantity: Number(form.quantity),
          pricePesos: Number(form.pricePesos),
          durationMinutes: Number(form.durationMinutes),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Batch generation failed");
      setStatusMsg(`Batch #${data.batchId}: synced ${data.synced}/${data.requested} vouchers.`);
      await Promise.all([loadBatches(data.batchId), loadSalesSummary()]);
    } catch (err) {
      setStatusMsg(err.message);
    } finally {
      setLoading(false);
    }
  }

  const usedCount = useMemo(
    () => vouchers.filter((v) => v.usage_status === "used" || v.usage_status === "active").length,
    [vouchers]
  );

  const filteredVouchers = useMemo(() => {
    const q = searchCode.trim().toLowerCase();
    return vouchers.filter((v) => {
      const matchesQuery = !q || String(v.code || "").toLowerCase().includes(q);
      if (!matchesQuery) return false;
      if (statusFilter === "failed") return v.sync_status === "failed";
      if (statusFilter === "synced") return v.sync_status === "synced";
      if (statusFilter === "used") return v.usage_status === "used" || v.usage_status === "active";
      if (statusFilter === "unused") return v.usage_status === "unused";
      return true;
    });
  }, [vouchers, searchCode, statusFilter]);

  const historyPeriods = useMemo(() => {
    const set = new Set(historyRows.map((r) => r.period_date).filter(Boolean));
    return Array.from(set).sort().reverse();
  }, [historyRows]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historyRows.filter((h) => {
      if (historyPeriod !== "all" && h.period_date !== historyPeriod) return false;
      const status = formatHistoryStatus(h).toLowerCase();
      if (historyStatus !== "all" && status !== historyStatus) return false;
      if (!q) return true;
      return (
        String(h.code || "").toLowerCase().includes(q) ||
        String(h.device_name || "").toLowerCase().includes(q) ||
        String(h.mac || "").toLowerCase().includes(q)
      );
    });
  }, [historyRows, historySearch, historyStatus, historyPeriod]);

  const hasFailedVouchers = vouchers.some((v) => v.sync_status === "failed");

  if (!authState.checked) {
    return (
      <div className="page auth-page">
        <section className="card">Checking admin session...</section>
      </div>
    );
  }

  if (!authState.authenticated) {
    return (
      <div className="page auth-page">
        <section className="card auth-card">
          <h1>{authState.setupRequired ? "Create Vendo Admin" : "Vendo Admin Login"}</h1>
          <p className="muted">
            {authState.setupRequired
              ? "First-time setup: create the admin account for this MikroTik controller."
              : "Sign in to manage vouchers, active sessions, and history."}
          </p>
          {authError && <div className="banner error-banner">{authError}</div>}
          <form onSubmit={handleAuthSubmit} className="form">
            <label>
              Username
              <input
                value={authForm.username}
                onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                minLength={6}
                required
              />
            </label>
            <button type="submit" className="primary" disabled={loading}>
              {authState.setupRequired ? "Create Admin & Sign In" : "Sign In"}
            </button>
          </form>
        </section>
      </div>
    );
  }

  const routerStatusClass =
    snapshotInfo?.routerReachable === true
      ? "ok"
      : snapshotInfo?.routerReachable === false
        ? "warn"
        : "neutral";

  const routerStatusText =
    snapshotInfo?.routerReachable === true
      ? "RouterOS Online"
      : snapshotInfo?.routerReachable === false
        ? "RouterOS Offline"
        : "RouterOS Pending";

  return (
    <div className={`page print-${printPreset} print-mode-${printMode}`}>
      <header className="topbar no-print">
        <div>
          <div className="brand-row">
            <h1>Vendo Admin</h1>
            <span className={`status-pill ${routerStatusClass}`} title={snapshotInfo?.lastError || ""}>
              {routerStatusText}
            </span>
          </div>
          <p>
            MikroTik Hotspot • {authState.admin?.username}
            {snapshotInfo?.lastSnapshotAt ? ` • Snapshot ${formatDateTime12h(snapshotInfo.lastSnapshotAt)}` : ""}
          </p>
        </div>
        <div className="actions">
          <select value={printPreset} onChange={(e) => setPrintPreset(e.target.value)} aria-label="Print preset">
            <option value="bond">Bond Sheet</option>
            <option value="thermal-58">58mm Thermal</option>
            <option value="thermal-80">80mm Thermal</option>
          </select>
          <a
            className="btn"
            href={`${API}/api/sales/export.csv?token=${encodeURIComponent(token)}`}
            download
          >
            Export CSV
          </a>
          <button onClick={handleBackupDb} disabled={loading}>
            Backup DB
          </button>
          {selectedBatch && hasFailedVouchers && (
            <button onClick={() => handleRetryBatch(selectedBatch.id)} disabled={loading}>
              Retry Failed
            </button>
          )}
          <button onClick={refreshAll} disabled={loading}>
            {loading ? "Syncing..." : "Refresh"}
          </button>
          <button className="primary" onClick={() => triggerPrint("batch")} disabled={!vouchers.length}>
            Print Batch
          </button>
          <button onClick={handleLogout}>Logout</button>
        </div>
      </header>

      {statusMsg && <div className="banner no-print">{statusMsg}</div>}

      <section className="stats no-print">
        <div className="card stat-card">
          <span>Active Sessions</span>
          <strong>{activeUsers.length}</strong>
          <small className="muted">Live hotspot clients</small>
        </div>
        <div className="card stat-card purple">
          <span>Batch Used / Total</span>
          <strong>
            {usedCount} / {vouchers.length}
          </strong>
          <small className="muted">
            {selectedBatch ? `Batch #${selectedBatch.id}` : "No batch selected"}
          </small>
        </div>
        <div className="card stat-card orange">
          <span>Sales Today</span>
          <strong>₱{salesSummary.todayPesos.toFixed(2)}</strong>
          <small className="muted">{salesSummary.todayCount} vouchers</small>
        </div>
        <div className="card stat-card">
          <span>Sales (24h / All-Time)</span>
          <strong>₱{salesSummary.last24hPesos.toFixed(2)}</strong>
          <small className="muted">All-time: ₱{salesSummary.totalPesos.toFixed(2)}</small>
        </div>
      </section>

      <main className="grid no-print">
        <section className="card">
          <h2>Generate Voucher Batch</h2>
          <form onSubmit={handleCreateBatch} className="form">
            <label>
              Label
              <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required />
            </label>
            <div className="row">
              <label>
                Prefix
                <input
                  value={form.prefix}
                  onChange={(e) => setForm({ ...form, prefix: e.target.value.toUpperCase() })}
                  maxLength={10}
                  required
                />
              </label>
              <label>
                Profile
                <input value={form.profile} onChange={(e) => setForm({ ...form, profile: e.target.value })} required />
              </label>
            </div>
            <div className="row">
              <label>
                Quantity
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  required
                />
              </label>
              <label>
                Price (₱)
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.pricePesos}
                  onChange={(e) => setForm({ ...form, pricePesos: e.target.value })}
                />
              </label>
            </div>
            <div className="row">
              <label>
                Time Limit
                <select
                  value={
                    TIME_PRESETS.some((p) => p.minutes === Number(form.durationMinutes))
                      ? Number(form.durationMinutes)
                      : "custom"
                  }
                  onChange={(e) => {
                    if (e.target.value !== "custom") {
                      setForm({ ...form, durationMinutes: Number(e.target.value) });
                    }
                  }}
                >
                  {TIME_PRESETS.map((p) => (
                    <option key={p.label} value={p.minutes}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">Custom (mins)</option>
                </select>
              </label>
              <label>
                Minutes (0 = Unlimited)
                <input
                  type="number"
                  min={0}
                  max={43200}
                  value={form.durationMinutes}
                  onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}
                />
              </label>
            </div>
            <button type="submit" className="primary" disabled={loading}>
              Generate & Sync to RouterOS
            </button>
          </form>

          <h3>Recent Batches</h3>
          <ul className="batch-list">
            {batches.map((b) => {
              const failed = Number(b.failed_count || 0);
              const synced = Number(b.synced_count ?? b.quantity ?? 0);
              return (
                <li key={b.id} className="batch-row">
                  <button
                    className={selectedBatch?.id === b.id ? "active" : ""}
                    onClick={() => openBatch(b.id)}
                  >
                    <span>
                      #{b.id} {b.label}
                    </span>
                    <small>
                      {synced}/{b.quantity} • ₱{((b.price_cents || 0) / 100).toFixed(0)}
                      {failed > 0 ? ` • ${failed} failed` : ""}
                    </small>
                  </button>
                  {confirmDeleteId === b.id ? (
                    <div className="inline-confirm">
                      <button className="danger" onClick={() => handleDeleteBatch(b.id)} disabled={loading}>
                        Confirm
                      </button>
                      <button onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <button
                      className="danger batch-remove"
                      onClick={() => setConfirmDeleteId(b.id)}
                      disabled={loading}
                      title="Remove batch and RouterOS users"
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <h2>Active Hotspot Users</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User / Device</th>
                  <th>IP / MAC</th>
                  <th>Uptime / Time Left</th>
                  <th>RX / TX</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {activeUsers.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.user}</strong>
                      <div className="muted">{u.deviceName || "Unknown device"}</div>
                    </td>
                    <td>
                      {u.address}
                      <div className="muted">{u.mac}</div>
                    </td>
                    <td>
                      {u.uptimeSec != null ? formatDuration(u.uptimeSec) : u.uptime}
                      <div className="muted">
                        Left: {u.leftSec != null ? formatDuration(u.leftSec) : u.sessionTimeLeft || "Unlimited"}
                      </div>
                    </td>
                    <td>
                      {formatBytes(u.rxBytes)} / {formatBytes(u.txBytes)}
                    </td>
                    <td>
                      {confirmKickId === u.id ? (
                        <div className="inline-confirm">
                          <button className="danger" onClick={() => handleDisconnect(u)}>
                            Yes
                          </button>
                          <button onClick={() => setConfirmKickId(null)}>No</button>
                        </div>
                      ) : (
                        <button className="danger" onClick={() => setConfirmKickId(u.id)}>
                          Kick
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!activeUsers.length && (
                  <tr>
                    <td colSpan={5} className="muted">
                      No active sessions
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <section className="card print-sheet only-print-batch">
        <div className="print-head">
          <h2>
            {selectedBatch
              ? `Batch #${selectedBatch.id} — ${selectedBatch.label} (${formatDurationLabel(selectedBatch.duration_seconds)})`
              : "Voucher Sheet"}
          </h2>
          {selectedBatch && (
            <span className="muted">
              Profile: {selectedBatch.profile} • ₱{((selectedBatch.price_cents || 0) / 100).toFixed(2)}
            </span>
          )}
        </div>

        <div className="toolbar no-print">
          <input
            placeholder="Search code (e.g. DS4630)..."
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value)}
          />
          {["all", "unused", "used", "synced", "failed"].map((tab) => (
            <button
              key={tab}
              className={statusFilter === tab ? "active" : ""}
              onClick={() => setStatusFilter(tab)}
            >
              {tab[0].toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>

        <div className="voucher-grid">
          {filteredVouchers.map((v) => (
            <div
              key={v.id}
              className={`voucher-card ${v.user_disabled ? "is-disabled" : ""}`}
              title={v.sync_error || ""}
            >
              <div className="voucher-top">
                <span>WIFI VOUCHER</span>
                <span>
                  ₱{((selectedBatch?.price_cents || 0) / 100).toFixed(0)} •{" "}
                  {formatDurationLabel(selectedBatch?.duration_seconds)}
                </span>
              </div>
              <div className="voucher-code">{v.code}</div>
              <div className="voucher-meta">
                <span>Profile: {v.profile}</span>
                <span className="no-print">
                  {v.sync_status === "failed" ? "failed" : v.usage_status || v.sync_status}
                </span>
              </div>
              <div className="voucher-actions no-print">
                <button onClick={() => handleCopyCode(v.code)}>
                  {copiedCode === v.code ? "Copied" : "Copy"}
                </button>
                {v.sync_status === "synced" ? (
                  <button
                    className={v.user_disabled ? "active" : ""}
                    onClick={() => handleToggleVoucher(v)}
                  >
                    {v.user_disabled ? "Enable" : "Disable"}
                  </button>
                ) : (
                  <button disabled>Failed</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card only-print-history">
        <div className="print-head">
          <div>
            <h2>Session History (24h Rollover)</h2>
            <span className="muted">
              {filteredHistory.length} of {historyRows.length} records
            </span>
          </div>
          <div className="actions no-print">
            <a
              className="btn"
              href={`${API}/api/vouchers/history?format=csv&token=${encodeURIComponent(token)}`}
              download
            >
              Export CSV
            </a>
            <button onClick={() => triggerPrint("history")} disabled={!historyRows.length}>
              Save PDF
            </button>
            {confirmClearHistory ? (
              <div className="inline-confirm">
                <button className="danger" onClick={() => handleClearHistory(false)} disabled={loading}>
                  Clear History
                </button>
                <button className="danger" onClick={() => handleClearHistory(true)} disabled={loading}>
                  Clear + Sales
                </button>
                <button onClick={() => setConfirmClearHistory(false)}>Cancel</button>
              </div>
            ) : (
              <button
                className="danger"
                onClick={() => setConfirmClearHistory(true)}
                disabled={loading || !historyRows.length}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="toolbar no-print">
          <input
            placeholder="Search code, device, or MAC..."
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
          />
          <select
            value={historyPeriod}
            onChange={(e) => setHistoryPeriod(e.target.value)}
            aria-label="24h Period filter"
          >
            <option value="all">All Periods</option>
            {historyPeriods.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {["all", "active", "expired", "disconnected"].map((st) => (
            <button
              key={st}
              className={historyStatus === st ? "active" : ""}
              onClick={() => setHistoryStatus(st)}
            >
              {st[0].toUpperCase() + st.slice(1)}
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>24h Period</th>
                <th>Code</th>
                <th>Device</th>
                <th>Used At</th>
                <th>Ended At</th>
                <th>Status</th>
                <th>RX / TX</th>
              </tr>
            </thead>
            <tbody>
              {filteredHistory.map((h) => {
                const statusLabel = formatHistoryStatus(h);
                const badgeClass =
                  statusLabel === "Active"
                    ? "badge-active"
                    : statusLabel === "Expired"
                      ? "badge-expired"
                      : "badge-disconnected";
                return (
                  <tr key={h.id}>
                    <td>{h.period_date}</td>
                    <td><strong>{h.code}</strong></td>
                    <td>
                      {h.device_name || "Unknown device"}
                      {h.mac ? <div className="muted">{h.mac}</div> : null}
                    </td>
                    <td>{formatDateTime12h(h.used_at)}</td>
                    <td>{h.ended_at ? formatDateTime12h(h.ended_at) : "Active"}</td>
                    <td><span className={`badge ${badgeClass}`}>{statusLabel}</span></td>
                    <td>{formatBytes(h.rx_bytes)} / {formatBytes(h.tx_bytes)}</td>
                  </tr>
                );
              })}
              {!filteredHistory.length && (
                <tr>
                  <td colSpan={7} className="muted">
                    No matching session history
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}