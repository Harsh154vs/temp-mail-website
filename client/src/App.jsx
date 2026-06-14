import React, { useEffect, useMemo, useState } from "react";
import {
  Copy,
  RefreshCw,
  Trash2,
  Shuffle,
  Mail,
  ShieldCheck,
  Inbox,
  Clock,
  Eye,
  Check,
  AlertCircle,
  Loader2,
  KeyRound,
  Sparkles
} from "lucide-react";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:5000";

const STORAGE_KEY = "tempinbox_account_v1";

function readStoredAccount() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStoredAccount(account) {
  if (!account) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(account));
}

function formatSender(from) {
  if (!from) return "Unknown sender";

  if (typeof from === "string") return from;

  if (from.name && from.address) return `${from.name} <${from.address}>`;

  return from.address || from.name || "Unknown sender";
}

function formatDate(value) {
  if (!value) return "";

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

export default function App() {
  const [account, setAccount] = useState(() => readStoredAccount());
  const [domains, setDomains] = useState([]);
  const [selectedDomain, setSelectedDomain] = useState("");
  const [customUsername, setCustomUsername] = useState("");

  const [messages, setMessages] = useState([]);
  const [selectedMessageId, setSelectedMessageId] = useState(null);
  const [selectedMessage, setSelectedMessage] = useState(null);

  const [loadingAccount, setLoadingAccount] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [notice, setNotice] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const selectedMessageHtml = useMemo(() => {
    if (!selectedMessage) return "";

    const html = selectedMessage.html;

    if (Array.isArray(html)) return html.join("\n");

    return html || "";
  }, [selectedMessage]);

  const selectedMessageText = useMemo(() => {
    if (!selectedMessage) return "";

    const text = selectedMessage.text;

    if (Array.isArray(text)) return text.join("\n");

    return text || selectedMessage.intro || "";
  }, [selectedMessage]);

  function showNotice(type, text) {
    setNotice({ type, text });
    window.clearTimeout(showNotice.timer);
    showNotice.timer = window.setTimeout(() => setNotice(null), 3200);
  }

  async function api(path, options = {}) {
    const headers = {
      ...(options.headers || {})
    };

    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    if (options.auth !== false && account?.token) {
      headers.Authorization = `Bearer ${account.token}`;
    }

    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      body:
        options.body && typeof options.body !== "string"
          ? JSON.stringify(options.body)
          : options.body
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || "Request failed.");
    }

    return data;
  }

  async function loadDomains() {
    try {
      const data = await api("/api/domains", {
        auth: false
      });

      setDomains(data.domains || []);

      if (data.domains?.[0]?.domain) {
        setSelectedDomain(data.domains[0].domain);
      }
    } catch (error) {
      showNotice("error", error.message);
    }
  }

  async function generateEmail(options = {}) {
    const disposeOld = options.disposeOld ?? false;

    try {
      setLoadingAccount(true);
      setSelectedMessage(null);
      setSelectedMessageId(null);

      const oldAccount = account;

      const data = await api("/api/email/generate", {
        method: "POST",
        auth: false,
        body: {
          username: customUsername || undefined,
          domain: selectedDomain || undefined
        }
      });

      setAccount(data.account);
      saveStoredAccount(data.account);
      setMessages([]);

      showNotice("success", "Temporary email generated.");

      if (disposeOld && oldAccount?.id && oldAccount?.token) {
        try {
          await fetch(`${API_BASE}/api/email/account`, {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${oldAccount.token}`
            },
            body: JSON.stringify({
              accountId: oldAccount.id
            })
          });
        } catch {
          // Non-blocking cleanup.
        }
      }
    } catch (error) {
      showNotice("error", error.message);
    } finally {
      setLoadingAccount(false);
    }
  }

  async function refreshMessages(silent = false) {
    if (!account?.token) return;

    try {
      setLoadingMessages(true);

      const data = await api("/api/messages");

      setMessages(data.messages || []);

      if (!silent) {
        showNotice("success", "Mailbox refreshed.");
      }
    } catch (error) {
      if (!silent) {
        showNotice("error", error.message);
      }
    } finally {
      setLoadingMessages(false);
    }
  }

  async function openMessage(messageId) {
    try {
      setSelectedMessageId(messageId);
      setLoadingMessage(true);

      const data = await api(`/api/messages/${encodeURIComponent(messageId)}`);

      setSelectedMessage(data.message);
      await refreshMessages(true);
    } catch (error) {
      showNotice("error", error.message);
    } finally {
      setLoadingMessage(false);
    }
  }

  async function deleteMessage(messageId) {
    if (!confirm("Delete this message permanently?")) return;

    try {
      await api(`/api/messages/${encodeURIComponent(messageId)}`, {
        method: "DELETE"
      });

      setMessages((prev) => prev.filter((message) => message.id !== messageId));

      if (selectedMessageId === messageId) {
        setSelectedMessageId(null);
        setSelectedMessage(null);
      }

      showNotice("success", "Message deleted.");
    } catch (error) {
      showNotice("error", error.message);
    }
  }

  async function disposeEmail() {
    if (!account) return;

    if (
      !confirm(
        "Dispose this temporary email? The mailbox and its messages will no longer be available."
      )
    ) {
      return;
    }

    try {
      setDeletingAccount(true);

      await api("/api/email/account", {
        method: "DELETE",
        body: {
          accountId: account.id
        }
      });

      setAccount(null);
      saveStoredAccount(null);
      setMessages([]);
      setSelectedMessage(null);
      setSelectedMessageId(null);

      showNotice("success", "Temporary email disposed.");
    } catch (error) {
      showNotice("error", error.message);
    } finally {
      setDeletingAccount(false);
    }
  }

  async function copyText(text, label) {
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      showNotice("success", `${label} copied.`);
    } catch {
      showNotice("error", "Could not copy to clipboard.");
    }
  }

  useEffect(() => {
    loadDomains();
  }, []);

  useEffect(() => {
    if (account?.token) {
      refreshMessages(true);
    }
  }, [account?.token]);

  useEffect(() => {
    if (!account?.token || !autoRefresh) return;

    const interval = window.setInterval(() => {
      refreshMessages(true);
    }, 15000);

    return () => window.clearInterval(interval);
  }, [account?.token, autoRefresh]);

  return (
    <div className="app">
      <div className="bg-orb orb-one" />
      <div className="bg-orb orb-two" />

      <header className="site-header">
        <div className="brand">
          <div className="brand-icon">
            <Mail size={24} />
          </div>
          <div>
            <h1>TempInbox</h1>
            <p>Private disposable email, instantly generated.</p>
          </div>
        </div>

        <nav className="top-actions">
          <a href="#mailbox">Mailbox</a>
          <a href="#features">Features</a>
          <button
            className="ghost-btn"
            onClick={() => generateEmail({ disposeOld: false })}
            disabled={loadingAccount}
          >
            {loadingAccount ? <Loader2 className="spin" size={18} /> : <Sparkles size={18} />}
            Generate
          </button>
        </nav>
      </header>

      {notice && (
        <div className={classNames("toast", notice.type)}>
          {notice.type === "error" ? <AlertCircle size={18} /> : <Check size={18} />}
          <span>{notice.text}</span>
        </div>
      )}

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="pill">
              <ShieldCheck size={16} />
              No sign-up required
            </div>

            <h2>Professional temporary email generator</h2>

            <p>
              Create a disposable inbox in seconds. Receive messages, copy your address,
              refresh your mailbox, change your email, and dispose it when you are done.
            </p>

            <div className="hero-stats">
              <div>
                <strong>Instant</strong>
                <span>Email creation</span>
              </div>
              <div>
                <strong>Responsive</strong>
                <span>Desktop and mobile</span>
              </div>
              <div>
                <strong>Secure UI</strong>
                <span>Sandboxed email preview</span>
              </div>
            </div>
          </div>

          <div className="generator-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Your temporary email</span>
                <h3>Disposable Inbox</h3>
              </div>
              <div className="status-dot">
                <span />
                Active
              </div>
            </div>

            <div className="email-display">
              <div>
                <label>Email address</label>
                <strong>{account?.address || "No email generated yet"}</strong>
              </div>

              <button
                className="icon-btn"
                onClick={() => copyText(account?.address, "Email")}
                disabled={!account?.address}
                title="Copy email"
              >
                <Copy size={19} />
              </button>
            </div>

            <div className="password-display">
              <div>
                <label>Password</label>
                <strong>{account?.password || "Generate an email to get password"}</strong>
              </div>

              <button
                className="icon-btn"
                onClick={() => copyText(account?.password, "Password")}
                disabled={!account?.password}
                title="Copy password"
              >
                <KeyRound size={19} />
              </button>
            </div>

            <div className="custom-row">
              <input
                value={customUsername}
                onChange={(event) => setCustomUsername(event.target.value)}
                placeholder="Custom username, optional"
              />

              <select
                value={selectedDomain}
                onChange={(event) => setSelectedDomain(event.target.value)}
              >
                {domains.length ? (
                  domains.map((domain) => (
                    <option key={domain.domain} value={domain.domain}>
                      @{domain.domain}
                    </option>
                  ))
                ) : (
                  <option value="">Loading domains...</option>
                )}
              </select>
            </div>

            <div className="button-grid">
              <button
                className="primary-btn"
                onClick={() => generateEmail({ disposeOld: false })}
                disabled={loadingAccount}
              >
                {loadingAccount ? <Loader2 className="spin" size={18} /> : <Mail size={18} />}
                Generate Email
              </button>

              <button
                className="secondary-btn"
                onClick={() => generateEmail({ disposeOld: true })}
                disabled={loadingAccount}
              >
                <Shuffle size={18} />
                Change
              </button>

              <button
                className="secondary-btn"
                onClick={() => refreshMessages()}
                disabled={!account || loadingMessages}
              >
                {loadingMessages ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}
                Refresh
              </button>

              <button
                className="danger-btn"
                onClick={disposeEmail}
                disabled={!account || deletingAccount}
              >
                {deletingAccount ? <Loader2 className="spin" size={18} /> : <Trash2 size={18} />}
                Delete
              </button>
            </div>

            <label className="auto-refresh">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
              />
              Auto-refresh mailbox every 15 seconds
            </label>
          </div>
        </section>

        <section className="features" id="features">
          <FeatureCard
            icon={<ShieldCheck size={22} />}
            title="Privacy-friendly"
            text="Use a temporary address when you do not want to expose your personal email."
          />

          <FeatureCard
            icon={<Clock size={22} />}
            title="Fast disposal"
            text="Delete your mailbox when you are done and generate a fresh one anytime."
          />

          <FeatureCard
            icon={<Inbox size={22} />}
            title="Live mailbox"
            text="Refresh manually or enable auto-refresh to watch new messages arrive."
          />
        </section>

        <section className="mailbox-section" id="mailbox">
          <div className="section-title">
            <div>
              <span className="eyebrow">Mailbox</span>
              <h2>Incoming Messages</h2>
            </div>

            <button
              className="secondary-btn compact"
              onClick={() => refreshMessages()}
              disabled={!account || loadingMessages}
            >
              {loadingMessages ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}
              Refresh Mailbox
            </button>
          </div>

          <div className="mail-layout">
            <aside className="message-list">
              {!account && (
                <EmptyState
                  title="No temporary email yet"
                  text="Generate an email address first to start receiving messages."
                />
              )}

              {account && loadingMessages && !messages.length && (
                <EmptyState
                  title="Loading mailbox"
                  text="Checking your disposable inbox..."
                  loading
                />
              )}

              {account && !loadingMessages && !messages.length && (
                <EmptyState
                  title="Mailbox is empty"
                  text="Messages sent to your temporary address will appear here."
                />
              )}

              {messages.map((message) => (
                <button
                  key={message.id}
                  className={classNames(
                    "message-item",
                    selectedMessageId === message.id && "active",
                    !message.seen && "unread"
                  )}
                  onClick={() => openMessage(message.id)}
                >
                  <div className="message-topline">
                    <strong>{formatSender(message.from)}</strong>
                    {!message.seen && <span className="unread-dot" />}
                  </div>

                  <h4>{message.subject || "(No subject)"}</h4>

                  <p>{message.intro || "No preview available."}</p>

                  <div className="message-meta">
                    <span>{formatDate(message.createdAt)}</span>
                    {message.hasAttachments && <span>Attachment</span>}
                  </div>
                </button>
              ))}
            </aside>

            <article className="message-viewer">
              {!selectedMessage && !loadingMessage && (
                <div className="viewer-placeholder">
                  <Eye size={42} />
                  <h3>Select a message</h3>
                  <p>Open an email from the mailbox list to read it safely.</p>
                </div>
              )}

              {loadingMessage && (
                <div className="viewer-placeholder">
                  <Loader2 className="spin" size={42} />
                  <h3>Opening message</h3>
                  <p>Please wait while the email is loaded.</p>
                </div>
              )}

              {selectedMessage && !loadingMessage && (
                <>
                  <div className="viewer-header">
                    <div>
                      <span className="eyebrow">Message</span>
                      <h3>{selectedMessage.subject || "(No subject)"}</h3>
                    </div>

                    <button
                      className="danger-btn compact"
                      onClick={() => deleteMessage(selectedMessage.id)}
                    >
                      <Trash2 size={17} />
                      Delete
                    </button>
                  </div>

                  <div className="message-details">
                    <p>
                      <strong>From:</strong> {formatSender(selectedMessage.from)}
                    </p>
                    <p>
                      <strong>Date:</strong> {formatDate(selectedMessage.createdAt)}
                    </p>
                  </div>

                  <div className="email-body">
                    {selectedMessageHtml ? (
                      <iframe
                        title="Email preview"
                        sandbox=""
                        srcDoc={selectedMessageHtml}
                      />
                    ) : (
                      <pre>{selectedMessageText || "This message has no readable body."}</pre>
                    )}
                  </div>
                </>
              )}
            </article>
          </div>
        </section>
      </main>

      <footer>
        <p>
          TempInbox is a disposable email interface. Use responsibly and follow the
          rules of websites and services you interact with.
        </p>
      </footer>
    </div>
  );
}

function FeatureCard({ icon, title, text }) {
  return (
    <div className="feature-card">
      <div className="feature-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

function EmptyState({ title, text, loading }) {
  return (
    <div className="empty-state">
      {loading ? <Loader2 className="spin" size={36} /> : <Inbox size={36} />}
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}