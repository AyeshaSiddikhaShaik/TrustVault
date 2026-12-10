import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, vaultApi } from './api/vaultApi.js';

const MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];

const FILTERS = [
  { id: 'all', label: 'All Events' },
  { id: 'access', label: 'Views & Downloads' },
  { id: 'shares', label: 'Shares & Revokes' },
  { id: 'denials', label: 'Access Denials' }
];

function Icon({ name, size = 18 }) {
  const paths = {
    vault: <><path d="M4 5.5h16v13H4z" /><path d="M8 5.5V3h8v2.5M8 18.5V21h8v-2.5M8 10h8M8 14h5" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    upload: <><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M5 15v4h14v-4" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4 4" /></>,
    eye: <><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    download: <><path d="M12 3v12m0 0 5-5m-5 5-5-5" /><path d="M4 17v4h16v-4" /></>,
    share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.7 10.7 6.6-4.4m-6.6 7 6.6 4.4" /></>,
    trash: <><path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m3 3v7m6-7v7" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></>,
    pulse: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>,
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6" /></>,
    file: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v6h5M9 14h6m-6 3h6" /></>,
    logout: <><path d="M10 17l5-5-5-5m5 5H3" /><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" /></>
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name] || paths.file}
    </svg>
  );
}

function shortId(id = '') {
  return id.slice(0, 8).toUpperCase();
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function PermissionBadge({ permission }) {
  return <span className={`badge ${permission === 'download' ? 'badge-green' : 'badge-amber'}`}>
    <span className="badge-dot" />{permission === 'download' ? 'DOWNLOAD' : 'VIEW ONLY'}
  </span>;
}

function ActionBadge({ action }) {
  const tone = action === 'ACCESS_DENIED' || action === 'DELETE' || action === 'LOGIN_FAILED'
    ? 'badge-rose'
    : ['SHARE', 'UPLOAD', 'LOGIN', 'SIGNUP'].includes(action)
      ? 'badge-cyan'
      : action === 'REVOKE'
        ? 'badge-amber'
        : 'badge-green';
  return <span className={`badge ${tone}`}><span className="badge-dot" />{action}</span>;
}

function auditSummary(log) {
  const actor = log.actor_email || 'A user';
  const document = log.document_id ? `document #${shortId(log.document_id)}` : 'the vault';
  const target = log.target_email ? ` for ${log.target_email}` : '';

  switch (log.action) {
    case 'UPLOAD':
      return `${actor} added ${document}.`;
    case 'VIEW':
      return `${actor} viewed ${document}.`;
    case 'DOWNLOAD':
      return `${actor} downloaded ${document}.`;
    case 'SHARE':
      return `${actor} granted ${log.metadata?.permission || 'access'} access to ${document}${target}.`;
    case 'REVOKE':
      return `${actor} revoked access to ${document}${target}.`;
    case 'DELETE':
      return `${actor} soft-deleted ${document}; active grants were revoked.`;
    case 'ACCESS_DENIED':
      return `${actor} was denied ${log.metadata?.requiredAction || 'access'} to ${document}.`;
    case 'LOGIN':
      return `${actor} signed in to TrustVault.`;
    case 'LOGIN_FAILED':
      return `A sign-in attempt failed for ${log.metadata?.email || 'an account'}.`;
    case 'SIGNUP':
      return `${actor} created a TrustVault account.`;
    default:
      return `${actor} recorded ${log.action.toLowerCase()} on ${document}.`;
  }
}

function Banner({ banner, onDismiss }) {
  if (!banner) return null;
  return (
    <div className={`banner banner-${banner.type}`} role={banner.type === 'error' ? 'alert' : 'status'}>
      <span className="banner-mark">{banner.type === 'error' ? '!' : '✓'}</span>
      <span>{banner.message}</span>
      <button className="icon-button banner-dismiss" aria-label="Dismiss message" onClick={onDismiss}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

function Skeleton({ rows = 3 }) {
  return <div className="skeleton-list" aria-label="Loading documents">
    {Array.from({ length: rows }, (_, index) => (
      <div className="skeleton-row" key={index}>
        <span className="skeleton-icon" />
        <span className="skeleton-copy"><i /><i /></span>
        <span className="skeleton-actions"><i /><i /></span>
      </div>
    ))}
  </div>;
}

function AuthView({ onAuthenticated, serviceError }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    const normalizedName = name.trim().replace(/\s+/g, ' ');
    const normalizedEmail = email.trim().toLowerCase();
    if (mode === 'signup' && (Array.from(normalizedName).length < 1 || Array.from(normalizedName).length > 100)) {
      setError('Enter your full name (1–100 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 8 || Array.from(password).length > 128) {
      setError('Password must be between 8 and 128 characters.');
      return;
    }

    setBusy(true);
    try {
      const result = mode === 'login'
        ? await vaultApi.login(normalizedEmail, password)
        : await vaultApi.signup(normalizedName, normalizedEmail, password);
      onAuthenticated(result.user);
    } catch (requestError) {
      setError(requestError.message || 'Unable to authenticate. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-aside">
        <div className="brand-lockup"><span className="brand-mark"><Icon name="vault" size={23} /></span>
          <span>TRUST<span className="brand-accent">VAULT</span></span></div>
        <div className="auth-manifesto">
          <div className="eyebrow"><span className="live-dot" /> PRIVATE DOCUMENT CUSTODY</div>
          <h1>Your files.<br /><span>Your cryptographic</span><br />paper trail.</h1>
          <p>Every grant, view and revocation recorded in an append-only ledger. Access stays yours to control.</p>
          <div className="auth-proof" aria-label="TrustVault security principles">
            <div><Icon name="lock" size={16} /><span><strong>Private by default</strong>Documents stay closed until you grant access.</span></div>
            <div><Icon name="shield" size={16} /><span><strong>Server-enforced rights</strong>View and download permissions are checked on every request.</span></div>
            <div><Icon name="pulse" size={16} /><span><strong>Immediate revocation</strong>Every action and denial is recorded in the audit trail.</span></div>
          </div>
        </div>
        <div className="auth-footnote"><Icon name="lock" size={15} /> PRIVATE BY DEFAULT <span className="mono">/ ACCESS EVENTS RECORDED</span></div>
        <div className="auth-grid-decoration" aria-hidden="true" />
      </section>
      <section className="auth-panel">
        <div className="auth-topline"><span>SECURE ACCESS</span><span className="mono">TV–01 / SESSION</span></div>
        <div className="auth-form-wrap">
          <div className="auth-icon"><Icon name="shield" size={22} /></div>
          <p className="eyebrow">IDENTITY VERIFICATION</p>
          <h2>{mode === 'login' ? 'Welcome back.' : 'Create your vault.'}</h2>
          <p className="muted">{mode === 'login' ? 'Sign in to continue to your secure workspace.' : 'Your private vault begins with a verified identity.'}</p>
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'selected' : ''}
              onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
            <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'selected' : ''}
              onClick={() => { setMode('signup'); setError(''); }}>Create account</button>
          </div>
          <form onSubmit={submit} className="auth-form">
            {mode === 'signup' && <>
              <label htmlFor="auth-name">FULL NAME <span>REQUIRED</span></label>
              <input id="auth-name" type="text" autoComplete="name" required maxLength={100}
                placeholder="Your display name" value={name} onChange={(event) => setName(event.target.value)} />
            </>}
            <label htmlFor="auth-email">EMAIL ADDRESS</label>
            <input id="auth-email" type="email" autoComplete="email" required maxLength={254}
              placeholder="you@company.com" value={email} onChange={(event) => setEmail(event.target.value)} />
            <label htmlFor="auth-password">PASSWORD <span>8–128 CHARACTERS</span></label>
            <input id="auth-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required placeholder="Enter your password"
              value={password} onChange={(event) => setPassword(event.target.value)} />
            {(error || serviceError) && <div className="inline-error" role="alert">{error || serviceError}</div>}
            <button className="button button-primary auth-submit" disabled={busy}>
              {busy ? <span className="spinner" /> : <>{mode === 'login' ? 'Enter secure vault' : 'Create secure account'} <Icon name="arrow" size={17} /></>}
            </button>
          </form>
          <p className="auth-assurance"><Icon name="lock" size={13} /> Session protected · Access events are recorded</p>
        </div>
        <div className="auth-footer"><span>TRUSTVAULT — RECRUITMENT II</span><span className="mono">EST. 2025</span></div>
      </section>
    </main>
  );
}

function DocumentCard({ document, owned, onView, onDownload, onShare, onDelete, busy }) {
  const shares = document.activeShares || [];
  return (
    <article className="document-card">
      <div className="document-main">
        <div className="file-icon"><Icon name="file" size={19} /></div>
        <div className="document-info">
          <h3 title={document.original_filename}>{document.title}</h3>
          <div className="document-meta">
            <span className="filename">{document.original_filename}</span>
            <span className="meta-divider">/</span><span>{formatBytes(document.size_bytes)}</span>
            <span className="meta-divider">/</span><span className="mono">#{shortId(document.id)}</span>
          </div>
        </div>
        <span className={`private-mark ${owned ? 'owner-mark' : ''}`}>
          <Icon name={owned ? 'shield' : 'share'} size={13} /> {owned ? 'OWNER · PRIVATE' : 'SHARED'}
        </span>
      </div>
      {!owned && <div className="shared-owner"><span className="meta-label">CUSTODIAN</span><span>{document.owner_email}</span>
        <PermissionBadge permission={document.permission} /></div>}
      {owned && <div className="share-list">
        <span className="meta-label">ACTIVE GRANTS <span className="count-chip">{shares.length}</span></span>
        {shares.length > 0 ? <div className="share-chips">{shares.slice(0, 3).map((share) => (
          <span className="share-chip" key={share.id} title={share.granteeEmail}>
            {share.granteeEmail}<PermissionBadge permission={share.permission} />
          </span>
        ))}{shares.length > 3 && <span className="more-chip">+{shares.length - 3} more</span>}</div>
          : <span className="no-grants">No active grants <span>·</span> private by default</span>}
      </div>}
      <div className="document-actions">
        <button className="button button-subtle" onClick={() => onView(document)}><Icon name="eye" size={15} /> View</button>
        {(owned || document.permission === 'download') ? (
          <button className="button button-subtle" onClick={() => onDownload(document)}><Icon name="download" size={15} /> Download</button>
        ) : (
          <button className="button button-subtle button-restricted" disabled>
            <Icon name="lock" size={14} /> Download restricted
          </button>
        )}
        {owned && <>
          <button className="button button-subtle" onClick={() => onShare(document)}><Icon name="share" size={15} /> Share / Revoke</button>
          <button className="button button-danger-ghost" disabled={busy} onClick={() => onDelete(document)} aria-label={`Delete ${document.title}`}>
            <Icon name="trash" size={15} /> Delete
          </button>
        </>}
      </div>
    </article>
  );
}

function ShareModal({ document, onClose, onChanged }) {
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState('view');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const firstInput = useRef(null);
  const shares = document.activeShares || [];

  useEffect(() => {
    firstInput.current?.focus();
    const onKey = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function share(event) {
    event.preventDefault();
    setBusy(true); setError(''); setSuccess('');
    try {
      await vaultApi.shareDocument(document.id, email.trim().toLowerCase(), permission);
      setEmail('');
      setSuccess('Access grant created. The recipient can access this document now.');
      await onChanged();
    } catch (requestError) {
      setError(requestError.message);
    } finally { setBusy(false); }
  }

  async function revoke(userId, recipient) {
    if (!window.confirm(`Revoke ${recipient}'s access to "${document.title}"? Access stops immediately.`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await vaultApi.revokeShare(document.id, userId);
      setSuccess(result.revokedCount ? `Access revoked for ${recipient}.` : 'No active grant remained for this recipient.');
      await onChanged();
    } catch (requestError) {
      setError(requestError.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="modal share-modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="modal-head">
          <div><p className="eyebrow">ACCESS CONTROL <span className="mono">/ #{shortId(document.id)}</span></p>
            <h2 id="share-title">Share document</h2><p className="muted">{document.title}</p></div>
          <button className="icon-button" aria-label="Close sharing dialog" onClick={onClose}><Icon name="close" /></button>
        </div>
        <Banner banner={error ? { type: 'error', message: error } : success ? { type: 'success', message: success } : null}
          onDismiss={() => { setError(''); setSuccess(''); }} />
        <form className="share-form" onSubmit={share}>
          <div className="field-grow"><label htmlFor="recipient-email">RECIPIENT EMAIL</label>
            <input ref={firstInput} id="recipient-email" type="email" autoComplete="off" maxLength={254} required
              placeholder="colleague@company.com" value={email} onChange={(event) => setEmail(event.target.value)} /></div>
          <div><label htmlFor="grant-permission">PERMISSION</label>
            <select id="grant-permission" value={permission} onChange={(event) => setPermission(event.target.value)}>
              <option value="view">View only</option><option value="download">View & download</option>
            </select></div>
          <button className="button button-primary" disabled={busy}><Icon name="plus" size={16} /> Grant access</button>
        </form>
        <p className="permission-note"><Icon name="shield" size={14} />
          <span><strong>View</strong> allows preview only. <strong>Download</strong> allows both preview and download. Every choice is enforced by the server.</span>
        </p>
        <div className="modal-section-head"><span>ACTIVE RECIPIENTS</span><span className="count-chip">{shares.length}</span></div>
        {shares.length ? <ul className="recipient-list">{shares.map((share) => (
          <li key={share.id}><div className="recipient-avatar">{(share.granteeEmail || '?').slice(0, 1).toUpperCase()}</div>
            <div className="recipient-details"><strong>{share.granteeEmail}</strong>
              <span className="mono">GRANTED {formatDate(share.createdAt)}</span></div>
            <PermissionBadge permission={share.permission} />
            <button className="button button-revoke" disabled={busy}
              onClick={() => revoke(share.granteeUserId, share.granteeEmail)}>Revoke now</button>
          </li>
        ))}</ul> : <div className="empty-compact"><Icon name="lock" size={17} /> No one else has access to this document.</div>}
        <div className="modal-note"><Icon name="pulse" size={15} /> Revocation takes effect immediately on the next access check.</div>
      </section>
    </div>
  );
}

function PreviewModal({ document, onClose }) {
  const [preview, setPreview] = useState({ loading: true, error: '', type: '', text: '', url: '' });
  const objectUrl = useRef('');

  useEffect(() => {
    let active = true;
    vaultApi.getDocumentPreview(document.id).then(async (response) => {
      const type = (response.headers.get('content-type') || document.mime_type || 'application/octet-stream').split(';')[0];
      if (type === 'text/plain' || type === 'application/json') {
        const source = await response.text();
        let text = source;
        if (type === 'application/json') {
          try { text = JSON.stringify(JSON.parse(source), null, 2); } catch { /* Display malformed JSON as plain text. */ }
        }
        if (active) setPreview({ loading: false, error: '', type, text, url: '' });
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      objectUrl.current = url;
      if (active) setPreview({ loading: false, error: '', type, text: '', url });
      else URL.revokeObjectURL(url);
    }).catch((error) => {
      if (active) setPreview({ loading: false, error: error.message, type: '', text: '', url: '' });
    });

    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, [document.id, document.mime_type, onClose]);

  return (
    <div className="modal-backdrop preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal preview-modal" role="dialog" aria-modal="true" aria-labelledby="preview-title">
        <div className="modal-head preview-head"><div><p className="eyebrow">SANDBOXED PREVIEW <span className="mono">/ #{shortId(document.id)}</span></p>
          <h2 id="preview-title">{document.title}</h2></div>
          <button className="icon-button" aria-label="Close preview" onClick={onClose}><Icon name="close" /></button></div>
        <div className="preview-stage">
          {preview.loading && <div className="preview-loading"><span className="spinner" /> Loading authenticated document stream…</div>}
          {preview.error && <div className="preview-error" role="alert"><Icon name="shield" />{preview.error}</div>}
          {!preview.loading && !preview.error && (preview.type.startsWith('text/') || preview.type === 'application/json')
            ? <pre className="text-preview">{preview.text}</pre>
            : null}
          {!preview.loading && !preview.error && preview.url &&
            <iframe className="document-frame" title={`Preview of ${document.title}`} src={preview.url} sandbox="" />}
        </div>
        <div className="preview-foot"><span><Icon name="lock" size={13} /> STREAMED OVER AUTHENTICATED SESSION</span>
          <span className="mono">{document.mime_type}</span></div>
      </section>
    </div>
  );
}

function AuditView({ auditLogs, loading, loaded }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const filteredLogs = useMemo(() => {
    const filtered = auditLogs.filter((log) => {
      if (filter === 'access' && !['VIEW', 'DOWNLOAD'].includes(log.action)) return false;
      if (filter === 'shares' && !['SHARE', 'REVOKE'].includes(log.action)) return false;
      if (filter === 'denials' && log.action !== 'ACCESS_DENIED') return false;
      const query = search.trim().toLowerCase();
      return !query || [
        log.action, log.actor_email, log.target_email, log.document_id,
        JSON.stringify(log.metadata || {})
      ].filter(Boolean).join(' ').toLowerCase().includes(query);
    });
    return filtered;
  }, [auditLogs, filter, search]);

  return (
    <section className="audit-panel">
      <div className="section-heading audit-heading">
        <div><p className="eyebrow">IMMUTABLE EVENT STREAM</p><h2>Audit trail</h2>
          <p className="section-subtitle">A verifiable record of access and control events.</p></div>
        <span className={`append-only ${loaded ? 'append-only-live' : ''}`}>
          <Icon name="lock" size={14} /> {loaded ? 'AUDIT API VERIFIED · APPEND-ONLY POSTGRESQL' : 'POSTGRESQL APPEND-ONLY'}
        </span>
      </div>
      <div className="audit-tools">
        <div className="filter-pills" role="group" aria-label="Filter audit events">
          {FILTERS.map((item) => <button key={item.id} className={filter === item.id ? 'active' : ''}
            aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}
        </div>
        <label className="search-field"><Icon name="search" size={16} /><span className="sr-only">Search audit events</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search events…" /></label>
      </div>
      {loading ? <Skeleton rows={4} /> : filteredLogs.length ? (
        <div className="audit-table-wrap"><table className="audit-table">
          <thead><tr><th>EVENT / TIME</th><th>ACTOR</th><th>WHAT HAPPENED</th><th>REFERENCE</th><th>DETAILS</th></tr></thead>
          <tbody>{filteredLogs.map((log) => <tr key={log.id}>
            <td><ActionBadge action={log.action} /><time dateTime={log.created_at}>{formatDate(log.created_at)}</time></td>
            <td>{log.actor_email || (log.actor_user_id ? <span className="mono">{shortId(log.actor_user_id)}</span> : <span className="muted">Anonymous</span>)}</td>
            <td className="audit-summary">{auditSummary(log)}</td>
            <td>{log.document_id ? <span className="mono doc-ref">#{shortId(log.document_id)}</span> : <span className="muted">—</span>}</td>
            <td><details className="metadata-details"><summary>Inspect metadata</summary><pre>{JSON.stringify(log.metadata || {}, null, 2)}</pre></details></td>
          </tr>)}</tbody>
        </table></div>
      ) : <div className="empty-state audit-empty"><div className="empty-icon"><Icon name="pulse" size={22} /></div>
        <h3>{auditLogs.length ? 'No matching events' : 'The ledger is quiet'}</h3>
        <p>{auditLogs.length ? 'Try another filter or search term.' : 'Document activity will appear here as it happens.'}</p></div>}
      <div className="ledger-footnote"><span><span className="live-dot" /> LIVE LEDGER</span>
        <span>{filteredLogs.length} OF {auditLogs.length} EVENTS · LATEST 200</span></div>
    </section>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [documents, setDocuments] = useState({ owned: [], sharedWithMe: [] });
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [banner, setBanner] = useState(null);
  const [activeTab, setActiveTab] = useState('documents');
  const [selectedShare, setSelectedShare] = useState(null);
  const [selectedPreview, setSelectedPreview] = useState(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [lastFingerprint, setLastFingerprint] = useState('');
  const [busyDocument, setBusyDocument] = useState('');
  const fileInput = useRef(null);
  const closeShare = useCallback(() => setSelectedShare(null), []);
  const closePreview = useCallback(() => setSelectedPreview(null), []);

  const refreshWorkspace = useCallback(async () => {
    setLoadingData(true);
    setAuditLoaded(false);
    try {
      const [documentResult, auditResult] = await Promise.all([
        vaultApi.getDocuments(),
        vaultApi.getAudit()
      ]);
      setDocuments({
        owned: Array.isArray(documentResult.owned) ? documentResult.owned : [],
        sharedWithMe: Array.isArray(documentResult.sharedWithMe) ? documentResult.sharedWithMe : []
      });
      setAuditLogs(Array.isArray(auditResult.auditLogs) ? auditResult.auditLogs : []);
      setAuditLoaded(true);
    } catch (error) {
      if (error.status !== 401) setBanner({ type: 'error', message: error.message || 'Could not load vault data.' });
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    vaultApi.getSession().then(({ user: currentUser }) => {
      if (active) setUser(currentUser);
    }).catch((error) => {
      if (active && error.status !== 401) setBanner({ type: 'error', message: error.message });
    }).finally(() => { if (active) setSessionLoading(false); });
    const expireSession = () => {
      setUser(null);
      setDocuments({ owned: [], sharedWithMe: [] });
      setAuditLogs([]);
      setAuditLoaded(false);
      setBanner({ type: 'error', message: 'Your session expired. Sign in again to continue.' });
    };
    window.addEventListener('trustvault:session-expired', expireSession);
    return () => {
      active = false;
      window.removeEventListener('trustvault:session-expired', expireSession);
    };
  }, []);

  useEffect(() => {
    if (user) refreshWorkspace();
  }, [user, refreshWorkspace]);

  const showSuccess = (message) => setBanner({ type: 'success', message });

  async function signOut() {
    try {
      await vaultApi.logout();
      setUser(null);
      setDocuments({ owned: [], sharedWithMe: [] });
      setAuditLogs([]);
      setAuditLoaded(false);
      setBanner(null);
    } catch (error) {
      setBanner({ type: 'error', message: error.message || 'Unable to sign out.' });
    }
  }

  async function upload(event) {
    event.preventDefault();
    const title = uploadTitle.trim();
    const titleLength = Array.from(title).length;
    if (titleLength === 0 || titleLength > 200) {
      setBanner({ type: 'error', message: 'Document title must be between 1 and 200 characters.' });
      return;
    }
    if (!uploadFile) {
      setBanner({ type: 'error', message: 'Choose a file before uploading.' });
      return;
    }
    if (!MIME_TYPES.includes(uploadFile.type)) {
      setBanner({ type: 'error', message: 'That file type is not supported.' });
      return;
    }
    if (uploadFile.size > 10 * 1024 * 1024) {
      setBanner({ type: 'error', message: 'Files must be 10 MB or smaller.' });
      return;
    }

    setUploading(true); setBanner(null);
    try {
      const uploadResult = await vaultApi.uploadDocument(title, uploadFile);
      setUploadTitle('');
      setUploadFile(null);
      setLastFingerprint(uploadResult.document?.contentSha256 || '');
      if (fileInput.current) fileInput.current.value = '';
      await refreshWorkspace();
      showSuccess('Document added to your private vault and recorded in the ledger.');
    } catch (error) {
      setBanner({ type: 'error', message: error.message || 'Upload failed.' });
    } finally { setUploading(false); }
  }

  async function download(document) {
    setBusyDocument(document.id); setBanner(null);
    try {
      const response = await vaultApi.downloadDocument(document.id);
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = window.document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = document.original_filename || document.title;
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setBanner({ type: 'error', message: error.message || 'Download failed. Access may have changed.' });
      if (error.status === 403) refreshWorkspace();
    } finally { setBusyDocument(''); }
  }

  async function deleteDocument(document) {
    if (!window.confirm(`Permanently remove active access to “${document.title}” and soft-delete this document?`)) return;
    setBusyDocument(document.id); setBanner(null);
    try {
      await vaultApi.deleteDocument(document.id);
      await refreshWorkspace();
      showSuccess('Document deleted. All active grants have been revoked.');
    } catch (error) {
      setBanner({ type: 'error', message: error.message || 'Unable to delete document.' });
    } finally { setBusyDocument(''); }
  }

  if (sessionLoading) {
    return <main className="boot-screen"><div className="boot-mark"><Icon name="vault" size={22} /></div>
      <span className="spinner" /><p>VERIFYING SECURE SESSION</p></main>;
  }

  if (!user) return <AuthView
    onAuthenticated={(authenticatedUser) => { setBanner(null); setUser(authenticatedUser); }}
    serviceError={banner && banner.type === 'error' ? banner.message : ''}
  />;

  const activeGrantCount = documents.owned.reduce((count, item) => count + (item.activeShares || []).length, 0);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand-lockup" href="#workspace" aria-label="TrustVault workspace">
          <span className="brand-mark"><Icon name="vault" size={21} /></span>
          <span>TRUST<span className="brand-accent">VAULT</span></span>
          <span className="brand-divider" /><span className="brand-caption">PRIVATE DOCUMENT LEDGER</span>
        </a>
        <div className="topbar-right">
          <span className="session-state"><span className="live-dot" /> SESSION ACTIVE</span>
          <span className="session-email">{user.name || user.email}</span>
          {user.role === 'admin' && <span className="badge badge-cyan admin-badge">ADMIN</span>}
          <button className="button button-signout" onClick={signOut}><Icon name="logout" size={15} /> Sign out</button>
        </div>
      </header>

      <main className="workspace" id="workspace">
        <section className="page-intro">
          <div>          <p className="eyebrow"><span className="live-dot" /> SECURE WORKSPACE <span className="intro-separator">/</span> PRIVATE CUSTODY</p>
            <h1>My documents<span className="title-period">.</span></h1>
            <p className="section-subtitle">A private vault with a public-grade paper trail.</p></div>
          <div className="ledger-stamp"><Icon name="shield" size={18} /><div><strong>INTEGRITY LEDGER</strong><span>APPEND-ONLY · ACTIVE</span></div></div>
        </section>

        <Banner banner={banner} onDismiss={() => setBanner(null)} />

        <section className="workflow-guide" aria-label="TrustVault workflow">
          <div className="workflow-intro">
            <p className="eyebrow">YOUR FIRST DOCUMENT</p>
            <strong>Four steps. You stay in control.</strong>
            <span>Anyone who uploads a file becomes its <b>Owner</b> and can share or revoke access immediately.</span>
          </div>
          <ol>
            <li><span>1</span><div><strong>Upload</strong><small>Private by default</small></div></li>
            <li><span>2</span><div><strong>Share</strong><small>View or download</small></div></li>
            <li><span>3</span><div><strong>Revoke</strong><small>Stops access instantly</small></div></li>
            <li><span>4</span><div><strong>Audit trail</strong><small>Every action recorded</small></div></li>
          </ol>
        </section>

        <section className="posture-strip" aria-label="Security posture summary">
          <div className="posture-label"><span className="eyebrow">VAULT POSTURE</span><span className="posture-seal"><Icon name="lock" size={14} /> PRIVATE BY DEFAULT</span></div>
          <div className="posture-stat"><span className="stat-value">{documents.owned.length}</span><span className="stat-label">OWNED</span></div>
          <div className="posture-stat"><span className="stat-value">{documents.sharedWithMe.length}</span><span className="stat-label">SHARED WITH ME</span></div>
          <div className="posture-stat"><span className="stat-value">{activeGrantCount}</span><span className="stat-label">ACTIVE GRANTS</span></div>
          <div className="posture-stat"><span className="stat-value">{auditLogs.length}</span><span className="stat-label">AUDIT EVENTS <span className="stat-cap">/ 200</span></span></div>
          <div className="posture-health"><span className="health-line"><i /><i /><i /><i /><i /><i /><i /></span><span>SESSION VERIFIED</span></div>
        </section>

        <nav className="workspace-tabs" aria-label="Workspace sections">
          <button className={activeTab === 'documents' ? 'active' : ''} onClick={() => setActiveTab('documents')}>
            <Icon name="vault" size={16} /> My Documents <span className="tab-count">{documents.owned.length + documents.sharedWithMe.length}</span>
          </button>
          <button className={activeTab === 'audit' ? 'active' : ''} onClick={() => setActiveTab('audit')}>
            <Icon name="pulse" size={16} /> Audit Trail <span className="tab-count">{auditLogs.length}</span>
          </button>
          <span className="tabs-context mono">RECORDS ARE IMMUTABLE</span>
        </nav>

        {activeTab === 'documents' ? (
          <div className="documents-layout">
            <div className="documents-column">
              <div className="section-heading">
                <div><p className="eyebrow">YOUR CUSTODY</p><h2>Owned documents <span className="heading-count">{documents.owned.length.toString().padStart(2, '0')}</span></h2></div>
                <span className="section-mark"><Icon name="lock" size={14} /> OWNER CONTROL</span>
              </div>
              {loadingData ? <Skeleton /> : documents.owned.length ? <div className="document-list">
                {documents.owned.map((document) => <DocumentCard key={document.id} document={document} owned
                  onView={setSelectedPreview} onDownload={download} onShare={setSelectedShare}
                  onDelete={deleteDocument} busy={busyDocument === document.id} />)}
              </div> : null}

              <div className="shared-heading"><div><p className="eyebrow">EXTERNAL CUSTODY</p>
                <h2>Shared with me <span className="heading-count">{documents.sharedWithMe.length.toString().padStart(2, '0')}</span></h2></div>
                <span className="section-mark section-mark-cyan"><Icon name="share" size={14} /> GRANTED ACCESS</span></div>
              {loadingData ? <Skeleton rows={2} /> : documents.sharedWithMe.length ? <div className="document-list">
                {documents.sharedWithMe.map((document) => <DocumentCard key={document.share_id || document.id}
                  document={document} owned={false} onView={setSelectedPreview} onDownload={download} />)}
              </div> : null}
            </div>

            <aside className="upload-rail">
              <div className="rail-head"><div className="rail-icon"><Icon name="upload" size={18} /></div>
                <div><p className="eyebrow">INGESTION</p><h2>Add to vault</h2></div><span className="rail-lock"><Icon name="lock" size={14} /></span></div>
              <p className="rail-copy">Every file is fingerprinted and logged at the moment it enters custody.</p>
              <form className="upload-form" onSubmit={upload}>
                <label htmlFor="document-title">DOCUMENT TITLE <span>REQUIRED</span></label>
                <input id="document-title" value={uploadTitle} onChange={(event) => setUploadTitle(event.target.value)}
                  maxLength={400} required placeholder="e.g. Employment agreement" />
                {!uploadTitle.trim() && <p className="field-hint">Add a clear title before uploading.</p>}
                <label className="file-drop" htmlFor="document-file"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    setUploadFile(event.dataTransfer.files?.[0] || null);
                  }}>
                  <input ref={fileInput} id="document-file" type="file" aria-label="Choose a document to upload"
                    accept={MIME_TYPES.join(',')} onChange={(event) => setUploadFile(event.target.files?.[0] || null)} />
                  <span className="drop-icon"><Icon name="upload" size={20} /></span>
                  <strong>{uploadFile ? uploadFile.name : 'Select a file'}</strong>
                  <span>{uploadFile ? `${formatBytes(uploadFile.size)} · ${uploadFile.type || 'unknown type'}` : 'or drop it here to begin'}</span>
                  <span className="drop-action">BROWSE FILES <Icon name="arrow" size={13} /></span>
                </label>
                {!uploadFile && <p className="field-hint">Choose a supported file (10 MB maximum).</p>}
                <button className="button button-primary upload-submit" disabled={uploading || !uploadTitle.trim() || !uploadFile}>
                  {uploading
                    ? <><span className="spinner" /> Securing file…</>
                    : !uploadTitle.trim()
                      ? <><Icon name="file" size={16} /> Add a document title</>
                      : !uploadFile
                        ? <><Icon name="upload" size={16} /> Choose a file</>
                        : <><Icon name="plus" size={16} /> Upload private document</>}
                </button>
              </form>
              <div className="upload-constraints"><div><Icon name="shield" size={14} /><span>MAXIMUM SIZE</span><strong>10 MB</strong></div>
                <div><Icon name="file" size={14} /><span>SUPPORTED TYPES</span><strong>PDF · PNG · JPEG · WEBP<br />TXT · JSON · DOCX</strong></div></div>
              {lastFingerprint && <div className="fingerprint-note" aria-live="polite">
                <span className="fingerprint-bars"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></span>
                <span>SHA-256 FINGERPRINT<br /><b>{lastFingerprint}</b></span>
              </div>}
            </aside>
          </div>
        ) : <AuditView auditLogs={auditLogs} loading={loadingData} loaded={auditLoaded} />}

        <footer className="workspace-footer"><span>TRUSTVAULT <b>·</b> RECRUITMENT II</span>
          <span><Icon name="lock" size={12} /> SESSION-BOUND ACCESS <b>·</b> APPEND-ONLY AUDIT</span>
          <span className="mono">BUILD 01.04</span></footer>
      </main>

      {selectedShare && <ShareModal document={selectedShare} onClose={closeShare}
        onChanged={refreshWorkspace} />}
      {selectedPreview && <PreviewModal document={selectedPreview} onClose={closePreview} />}
    </div>
  );
}

export default App;
