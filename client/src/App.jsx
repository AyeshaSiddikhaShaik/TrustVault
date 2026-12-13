import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mammoth from 'mammoth';
import { ApiError, vaultApi } from './api/vaultApi.js';

const MIME_TYPES = [
  'application/pdf',
  'application/x-pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'text/plain',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.txt', '.json', '.docx', '.xlsx'];
const UPLOAD_ACCEPT = [...MIME_TYPES.filter((type) => type !== 'application/octet-stream'), ...UPLOAD_EXTENSIONS].join(',');
const UPLOAD_MIME_FALLBACKS = new Map([
  ['pdf', new Set(['application/octet-stream'])],
  ['xlsx', new Set(['application/zip', 'application/x-zip-compressed', 'application/vnd.ms-excel', 'application/octet-stream'])],
  ['png', new Set(['application/octet-stream'])],
  ['jpg', new Set(['application/octet-stream'])],
  ['jpeg', new Set(['application/octet-stream'])],
  ['webp', new Set(['application/octet-stream'])],
  ['gif', new Set(['application/octet-stream'])]
]);

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'xml', 'log', 'yaml', 'yml', 'js', 'ts',
  'jsx', 'tsx', 'css', 'html', 'py', 'c', 'sql', 'sh', 'bash', 'toml',
  'ini', 'conf', 'env', 'properties', 'java', 'go', 'rs', 'rb', 'php',
  'cs', 'cpp', 'h', 'hpp', 'vue', 'svelte', 'ps1'
]);
const IMAGE_MIME_BY_EXTENSION = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['svg', 'image/svg+xml']
]);
const IMAGE_TYPES = new Set([...IMAGE_MIME_BY_EXTENSION.values(), 'image/jpg']);
const APP_VERSION = '1.0.0';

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

function fileExtension(filename = '') {
  const name = filename.split(/[\\/]/).pop() || '';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function uploadValidationMessage(file) {
  if (!file) return '';
  const mimeType = (file.type || '').toLowerCase();
  const extension = fileExtension(file.name);
  if (!MIME_TYPES.includes(mimeType) && !UPLOAD_MIME_FALLBACKS.get(extension)?.has(mimeType)) {
    return 'Unsupported file type. Accepted: PDF, PNG, JPG/JPEG, WEBP, GIF, TXT, JSON, DOCX and XLSX.';
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return 'Files must be 10 MiB or smaller (10,485,760 bytes).';
  }
  return '';
}

function fileTypeInfo(document) {
  const extension = fileExtension(document.original_filename || document.title);
  const type = (document.mime_type || '').split(';')[0].trim().toLowerCase();
  if (type === 'application/pdf' || extension === 'pdf') return { kind: 'pdf', label: 'PDF' };
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || extension === 'docx') return { kind: 'docx', label: 'DOCX' };
  if (type.startsWith('image/') || IMAGE_MIME_BY_EXTENSION.has(extension)) {
    const label = extension || type.split('/')[1] || 'IMG';
    return { kind: 'image', label: label.toUpperCase() };
  }
  if (type.startsWith('text/') || type === 'application/json' || TEXT_EXTENSIONS.has(extension)) {
    return { kind: 'text', label: (extension || 'TEXT').toUpperCase() };
  }
  return { kind: 'generic', label: extension ? extension.slice(0, 5).toUpperCase() : 'FILE' };
}

function detectImageMime(bytes) {
  const text = new TextDecoder().decode(bytes.slice(0, 512)).replace(/^\uFEFF/, '').trimStart();
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    .every((byte, index) => bytes[index] === byte)) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (text.startsWith('GIF87a') || text.startsWith('GIF89a')) return 'image/gif';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp';
  if (/<svg(?:\s|>)/i.test(text)) return 'image/svg+xml';
  return '';
}

function normalizeImageBlob(arrayBuffer, responseType, extension) {
  let bytes = new Uint8Array(arrayBuffer);
  let detectedType = detectImageMime(bytes);

  if (!detectedType) {
    const bodyText = new TextDecoder().decode(bytes).trim();
    const dataUrl = bodyText.match(/^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,([\s\S]+)$/i);
    const base64 = (dataUrl ? dataUrl[1] : bodyText).replace(/\s/g, '');
    if (base64.length > 0 && base64.length % 4 === 0
      && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
      const decoded = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      detectedType = detectImageMime(decoded);
      if (detectedType) bytes = decoded;
    }
  }

  const normalizedResponseType = responseType === 'image/jpg' ? 'image/jpeg' : responseType;
  const mimeType = detectedType
    || (IMAGE_TYPES.has(normalizedResponseType) ? normalizedResponseType : '')
    || IMAGE_MIME_BY_EXTENSION.get(extension)
    || 'application/octet-stream';
  return new Blob([bytes], { type: mimeType });
}

async function fingerprintBytes(arrayBuffer, storedHash) {
  const expected = typeof storedHash === 'string' && /^[a-f0-9]{64}$/i.test(storedHash)
    ? storedHash.toLowerCase()
    : '';
  if (!globalThis.crypto?.subtle?.digest) {
    return {
      status: 'unavailable',
      computed: '',
      expected,
      message: 'Web Crypto is unavailable in this browser context.'
    };
  }
  if (!expected) {
    return {
      status: 'unavailable',
      computed: '',
      expected: '',
      message: 'No stored upload fingerprint is available for comparison.'
    };
  }

  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', arrayBuffer);
    const computed = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return {
      status: computed === expected ? 'verified' : 'mismatch',
      computed,
      expected,
      message: computed === expected
        ? 'Fetched bytes match the SHA-256 recorded at upload.'
        : 'Fetched bytes do not match the SHA-256 recorded at upload.'
    };
  } catch (error) {
    return {
      status: 'unavailable',
      computed: '',
      expected,
      message: `Fingerprint could not be computed: ${error.message || 'Web Crypto failed.'}`
    };
  }
}

function emptyPreviewState() {
  return {
    loading: true,
    error: '',
    type: '',
    text: '',
    imageUrl: '',
    imageError: '',
    pdf: null,
    pageNumber: 1,
    fingerprint: { status: 'pending', computed: '', expected: '', message: 'Calculating SHA-256…' }
  };
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function localDateTimeMinimum() {
  const localTime = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return localTime.toISOString().slice(0, 16);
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
        <div className="auth-vault-stage" aria-hidden="true">
          <div className="auth-data-stream">
            <span>0101 · 1100 · 0010</span><span>LEDGER / 256</span><span>1010 · 0011 · 1101</span>
            <span>ACCESS / VERIFIED</span><span>0010 · 1110 · 0101</span><span>HASH / SEALED</span>
          </div>
          <svg viewBox="0 0 420 420">
            <path className="vault-guard" d="M210 34 350 82v105c0 91-50 153-140 199C120 340 70 278 70 187V82z" />
            <path className="vault-guard-inner" d="M210 62 325 101v86c0 74-39 126-115 167-76-41-115-93-115-167v-86z" />
            <path className="vault-link link-a" d="M93 112 158 151 210 83 263 151 327 112" />
            <path className="vault-link link-b" d="M78 210 155 210 210 338 265 210 342 210" />
            <path className="vault-link link-c" d="M108 306 160 266 210 338 260 266 312 306" />
            <path className="vault-link link-d" d="M93 112 78 210 108 306M327 112 342 210 312 306" />
            <rect className="auth-document" x="158" y="126" width="104" height="160" rx="3" />
            <path className="auth-document-fold" d="M235 126v27h27" />
            <path className="auth-document-line" d="M177 171h54M177 188h65M177 205h61M177 232h54M177 249h41" />
            <path className="auth-document-scan" d="M168 180h84" />
            <g className="auth-stage-nodes">
              <circle className="auth-stage-node node-a" cx="93" cy="112" r="4" />
              <circle className="auth-stage-node node-b" cx="327" cy="112" r="4" />
              <circle className="auth-stage-node node-c" cx="78" cy="210" r="4" />
              <circle className="auth-stage-node node-d" cx="342" cy="210" r="4" />
              <circle className="auth-stage-node node-e" cx="108" cy="306" r="4" />
              <circle className="auth-stage-node node-f" cx="312" cy="306" r="4" />
            </g>
            <circle className="auth-stage-particle particle-a" r="2.5">
              <animateMotion dur="15s" repeatCount="indefinite" path="M93 112 158 151 210 83 263 151 327 112" />
            </circle>
            <circle className="auth-stage-particle particle-b" r="2">
              <animateMotion dur="19s" repeatCount="indefinite" path="M78 210 155 210 210 338 265 210 342 210" />
            </circle>
          </svg>
        </div>
      </section>
      <section className="auth-panel">
        <div className="auth-topline"><span>SECURE ACCESS</span><span className="mono">TV–01 / SESSION</span></div>
        <div className="auth-form-wrap">
          <div className="share-revoke-motif" aria-hidden="true">
            <div className="share-revoke-step">
              <span className="share-revoke-document"><Icon name="file" size={18} /></span>
              <span>SHARE</span>
            </div>
            <span className="share-revoke-route"><i /></span>
            <div className="share-revoke-step">
              <span className="share-revoke-document"><Icon name="file" size={18} /><b>×</b></span>
              <span>REVOKE</span>
            </div>
          </div>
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
            <button className={`button button-primary auth-submit ${busy ? 'is-verifying' : ''}`}
              disabled={busy} aria-busy={busy}>
              {busy ? <span className="spinner" /> : <>{mode === 'login' ? 'Enter secure vault' : 'Create secure account'} <Icon name="arrow" size={17} /></>}
            </button>
          </form>
          <p className="auth-assurance"><Icon name="lock" size={13} /> Session protected · Access events are recorded</p>
        </div>
        <div className="auth-footer"><span>TRUSTVAULT · SECURE DOCUMENT CUSTODY</span><span className="mono">PRIVATE BY DEFAULT</span></div>
      </section>
    </main>
  );
}

function VaultUnlock({ onComplete }) {
  const [step, setStep] = useState(0);
  const steps = [
    'Authenticating session…',
    'Validating access permissions…',
    'Unlocking TrustVault…'
  ];

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      const timer = window.setTimeout(onComplete, 150);
      return () => window.clearTimeout(timer);
    }

    const stepTimers = [
      window.setTimeout(() => setStep(1), 1700),
      window.setTimeout(() => setStep(2), 3400),
      window.setTimeout(onComplete, 5000)
    ];
    return () => stepTimers.forEach((timer) => window.clearTimeout(timer));
  }, [onComplete]);

  return (
    <main className="unlock-screen">
      <section className="unlock-panel" aria-labelledby="unlock-title">
        <div className="unlock-emblem" aria-hidden="true">
          <svg className="cipher-ring cipher-ring-outer" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="52" />
            <path d="M60 4v9M60 107v9M4 60h9M107 60h9M20.4 20.4l6.4 6.4M93.2 93.2l6.4 6.4M99.6 20.4l-6.4 6.4M26.8 93.2l-6.4 6.4" />
          </svg>
          <svg className="cipher-ring cipher-ring-inner" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="39" />
            <path d="M60 21v8M60 91v8M21 60h8M91 60h8" />
          </svg>
          <span className="unlock-core"><Icon name="lock" size={23} /></span>
        </div>
        <p className="eyebrow">VAULT UNLOCK <span className="unlock-divider">/</span> SESSION VERIFIED</p>
        <h1 id="unlock-title">Access secured.</h1>
        <p key={step} className="unlock-status" role="status">{steps[step]}</p>
        <div className="unlock-progress" role="progressbar" aria-label="Vault unlock progress"
          aria-valuemin="0" aria-valuemax="100" aria-valuenow={step === 0 ? 18 : step === 1 ? 62 : 92}>
          <span />
        </div>
        <div className="unlock-foot"><span className="mono">SESSION-BOUND · POLICY CHECKED</span>
          <button type="button" onClick={onComplete}>Skip</button></div>
      </section>
    </main>
  );
}

function DocumentCard({ document, owned, onView, onDownload, onShare, onDelete, busy }) {
  const shares = document.activeShares || [];
  const fileType = fileTypeInfo(document);
  return (
    <article className="document-card">
      <div className="document-main">
        <div className={`file-icon file-icon-${fileType.kind}`} role="img" aria-label={`${fileType.label} file`}>
          <Icon name="file" size={19} />
          <span className="file-type-label" aria-hidden="true">{fileType.label}</span>
        </div>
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
  const [expiresAt, setExpiresAt] = useState('');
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
    const expirationDate = expiresAt ? new Date(expiresAt) : null;
    if (expirationDate && (!Number.isFinite(expirationDate.getTime()) || expirationDate.getTime() <= Date.now())) {
      setError('Choose a future expiration date and time, or leave expiration blank.');
      return;
    }
    setBusy(true); setError(''); setSuccess('');
    try {
      await vaultApi.shareDocument(
        document.id,
        email.trim().toLowerCase(),
        permission,
        expirationDate ? expirationDate.toISOString() : null
      );
      setEmail('');
      setExpiresAt('');
      const refreshed = await onChanged();
      if (refreshed === false) {
        setError('The grant request succeeded, but the latest access list could not be refreshed. Use Refresh to verify its status.');
        return;
      }
      setSuccess('Access grant confirmed by the refreshed workspace.');
    } catch (requestError) {
      setError(requestError.message);
    } finally { setBusy(false); }
  }

  async function upgradePermission(share) {
    setBusy(true); setError(''); setSuccess('');
    try {
      await vaultApi.shareDocument(
        document.id,
        share.granteeEmail,
        'download',
        share.expiresAt || share.expires_at || null
      );
      const refreshed = await onChanged();
      if (refreshed === false) {
        setError('The permission request succeeded, but the latest access list could not be refreshed. Use Refresh to verify its status.');
        return;
      }
      setSuccess(`Download access confirmed for ${share.granteeName || share.granteeEmail}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally { setBusy(false); }
  }

  async function revoke(userId, recipient) {
    if (!window.confirm(`Revoke ${recipient}'s access to "${document.title}"? Access stops immediately.`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await vaultApi.revokeShare(document.id, userId);
      const refreshed = await onChanged();
      if (refreshed === false) {
        setError('The revoke request completed, but the latest access list could not be refreshed. Use Refresh to verify its status.');
        return;
      }
      setSuccess(result.revokedCount ? `Access revoked for ${recipient}.` : 'No active grant remained for this recipient.');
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
          <div className="grant-expiration-field">
            <label htmlFor="grant-expiration">ACCESS EXPIRATION <span>(OPTIONAL)</span></label>
            <input id="grant-expiration" type="datetime-local" min={localDateTimeMinimum()}
              value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
            <small>Enforced by the server; leave blank for no expiry.</small>
          </div>
          <button className="button button-primary" disabled={busy}><Icon name="plus" size={16} /> Grant access</button>
        </form>
        <p className="permission-note"><Icon name="shield" size={14} />
          <span><strong>View</strong> allows preview only. <strong>Download</strong> allows both preview and download. Every choice is enforced by the server.</span>
        </p>
        <div className="modal-section-head"><span>ACTIVE RECIPIENTS</span><span className="count-chip">{shares.length}</span></div>
        {shares.length ? <ul className="recipient-list">{shares.map((share) => {
          const recipient = share.granteeName || share.granteeEmail || 'Recipient';
          return (
            <li key={share.id}>
              <div className="recipient-avatar">{recipient.slice(0, 1).toUpperCase()}</div>
              <div className="recipient-details">
                <strong>{recipient}</strong>
                {share.granteeName && share.granteeEmail && <span>{share.granteeEmail}</span>}
                <span className="grant-status"><i /> ACTIVE ACCESS</span>
                <span className="mono">{share.createdAt ? `GRANTED ${formatDate(share.createdAt)}` : 'GRANT DATE UNAVAILABLE'}</span>
                <span className="mono">{share.expiresAt || share.expires_at
                  ? `EXPIRES ${formatDate(share.expiresAt || share.expires_at)}`
                  : 'NO EXPIRATION SET'}</span>
              </div>
              <div className="recipient-controls">
                <PermissionBadge permission={share.permission} />
                {share.permission === 'view' && share.granteeEmail && <button className="button button-upgrade"
                  disabled={busy} onClick={() => upgradePermission(share)}>Allow download</button>}
                <button className="button button-revoke" disabled={busy}
                  onClick={() => revoke(share.granteeUserId, recipient)}>Revoke now</button>
              </div>
            </li>
          );
        })}</ul> : <div className="empty-compact"><Icon name="lock" size={17} /> No one else has access to this document.</div>}
        <div className="modal-note"><Icon name="pulse" size={15} /> Revocation takes effect immediately on the next access check.</div>
      </section>
    </div>
  );
}

function DeleteConfirmModal({ document, busy, onCancel, onConfirm }) {
  const cancelButton = useRef(null);

  useEffect(() => {
    cancelButton.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onCancel();
    }}>
      <section className="modal delete-confirm-modal" role="alertdialog" aria-modal="true"
        aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-description">
        <div className="delete-confirm-mark"><Icon name="trash" size={20} /></div>
        <p className="eyebrow">IRREVERSIBLE ACCESS CHANGE</p>
        <h2 id="delete-confirm-title">Delete this document?</h2>
        <p id="delete-confirm-description">
          <strong>{document.title}</strong> will be removed from your active workspace and its active grants will be revoked.
          This cannot be undone from TrustVault.
        </p>
        <div className="delete-confirm-details">
          <span>{document.original_filename || document.title}</span>
          <span>{(document.activeShares || []).length} active grants</span>
        </div>
        <div className="delete-confirm-actions">
          <button ref={cancelButton} className="button button-subtle" disabled={busy} onClick={onCancel}>Keep document</button>
          <button className="button button-delete-confirm" disabled={busy} onClick={onConfirm}>
            {busy ? <><span className="spinner" /> Deleting…</> : <><Icon name="trash" size={15} /> Delete document</>}
          </button>
        </div>
      </section>
    </div>
  );
}

function HelpModal({ onClose }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="modal-head">
          <div><p className="eyebrow">TRUSTVAULT GUIDE</p><h2 id="help-title">Working with your vault</h2></div>
          <button className="icon-button" aria-label="Close help" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="help-content">
          <p>Documents are private until an owner grants access. Owners can change or revoke grants from <strong>Share / Revoke</strong>.</p>
          <p><strong>View only</strong> allows in-app preview. <strong>Download</strong> allows preview and download; the server checks permission on every request.</p>
          <p>Owners may set an optional access expiration; the server stops listing and serving an expired grant. Permission upgrades preserve the current expiry.</p>
          <p>Previews compare fetched bytes with the upload SHA-256 fingerprint. The confidential watermark deters casual screenshots; it is not hardware DRM.</p>
          <p>Use <strong>Refresh</strong> to sync documents and audit events. The workspace also syncs automatically while this tab is visible.</p>
          <p>Use <strong>Verify chain</strong> in the audit trail to validate the append-only SHA-256 ledger. Owner activity read state is saved locally and never changes audit entries.</p>
        </div>
        <div className="help-actions"><button className="button button-primary" onClick={onClose}>Got it</button></div>
      </section>
    </div>
  );
}

function PreviewModal({ document, viewerEmail, onClose }) {
  const [preview, setPreview] = useState(emptyPreviewState);
  const canvasRef = useRef(null);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    let loadingTask = null;
    let pdfDocument = null;
    setPreview(emptyPreviewState());

    async function loadPreview() {
      try {
        const response = await vaultApi.getDocumentPreview(document.id);
        const type = (response.headers.get('content-type') || document.mime_type || 'application/octet-stream')
          .split(';')[0].trim().toLowerCase();
        const extension = fileExtension(document.original_filename || document.title);
        const fileBuffer = await response.arrayBuffer();
        const fingerprint = await fingerprintBytes(
          fileBuffer,
          document.content_sha256 || document.contentSha256
        );

        if (type === 'application/pdf' || extension === 'pdf') {
          const [pdfjsLib, pdfWorker] = await Promise.all([
            import('pdfjs-dist'),
            import('pdfjs-dist/build/pdf.worker.min.mjs?url')
          ]);
          pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker.default;
          loadingTask = pdfjsLib.getDocument({ data: fileBuffer });
          pdfDocument = await loadingTask.promise;
          if (active) {
            setPreview({
              ...emptyPreviewState(),
              loading: false,
              type,
              pdf: pdfDocument,
              fingerprint
            });
          } else {
            await pdfDocument.destroy();
          }
          return;
        }

        if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || extension === 'docx') {
          const result = await mammoth.extractRawText({ arrayBuffer: fileBuffer });
          if (active) {
            setPreview({
              ...emptyPreviewState(),
              loading: false,
              type,
              text: result.value,
              fingerprint
            });
          }
          return;
        }

        if (type === 'application/msword' || extension === 'doc') {
          if (active) {
            setPreview({
              ...emptyPreviewState(),
              loading: false,
              type,
              fingerprint
            });
          }
          return;
        }

        const detectedImageType = detectImageMime(new Uint8Array(fileBuffer));
        const imageType = detectedImageType && detectedImageType !== 'image/svg+xml'
          ? detectedImageType
          : type === 'image/jpg'
          ? 'image/jpeg'
          : IMAGE_TYPES.has(type) ? type : IMAGE_MIME_BY_EXTENSION.get(extension);
        if (imageType) {
          if (fileBuffer.byteLength === 0) {
            throw new Error('The image response was empty.');
          }
          const previewBlob = normalizeImageBlob(fileBuffer, type, extension);
          objectUrl = URL.createObjectURL(previewBlob);
          if (active) {
            setPreview({
              ...emptyPreviewState(),
              loading: false,
              type: previewBlob.type,
              imageUrl: objectUrl,
              fingerprint
            });
          } else {
            URL.revokeObjectURL(objectUrl);
            objectUrl = '';
          }
          return;
        }

        if (type.startsWith('text/') || type === 'application/json' || TEXT_EXTENSIONS.has(extension)) {
          const source = new TextDecoder().decode(fileBuffer);
          let text = source;
          if (type === 'application/json' || extension === 'json') {
            try { text = JSON.stringify(JSON.parse(source), null, 2); } catch { /* Display malformed JSON as plain text. */ }
          }
          if (active) {
            setPreview({
              ...emptyPreviewState(),
              loading: false,
              type,
              text,
              fingerprint
            });
          }
          return;
        }

        if (active) {
          setPreview({
            ...emptyPreviewState(),
            loading: false,
            type,
            fingerprint
          });
        }
      } catch (error) {
        if (active) {
          setPreview({
            loading: false,
            error: error.message || 'Could not load a preview for this document.',
            type: '',
            text: '',
            imageUrl: '',
            pdf: null,
            pageNumber: 1,
            fingerprint: { status: 'unavailable', computed: '', expected: '', message: 'The file could not be verified because its preview failed to load.' }
          });
        }
      }
    }

    loadPreview();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKey);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (loadingTask) loadingTask.destroy();
      else if (pdfDocument) pdfDocument.destroy();
    };
  }, [document.contentSha256, document.content_sha256, document.id, document.mime_type, document.original_filename, document.title, onClose]);

  useEffect(() => {
    if (!preview.pdf) return undefined;
    let cancelled = false;
    let renderTask = null;

    async function renderPage() {
      try {
        const page = await preview.pdf.getPage(preview.pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.35 });
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d');
        if (!canvas || !context) throw new Error('Canvas rendering is unavailable in this browser.');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        renderTask = page.render({ canvasContext: context, viewport });
        await renderTask.promise;
      } catch (error) {
        if (!cancelled && error.name !== 'RenderingCancelledException') {
          setPreview((current) => ({ ...current, error: error.message || 'Could not render this PDF page.' }));
        }
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [preview.pdf, preview.pageNumber]);

  const extension = fileExtension(document.original_filename || document.title);
  const docx = preview.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || extension === 'docx';
  const legacyWord = preview.type === 'application/msword' || extension === 'doc';
  const textPreview = !docx && (preview.type.startsWith('text/') || preview.type === 'application/json'
    || TEXT_EXTENSIONS.has(extension));
  const hasPreviewContent = Boolean(preview.pdf || preview.imageUrl || docx || textPreview);

  return (
    <div className="modal-backdrop preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal preview-modal" role="dialog" aria-modal="true" aria-labelledby="preview-title">
        <div className="modal-head preview-head"><div><p className="eyebrow">AUTHENTICATED PREVIEW <span className="mono">/ #{shortId(document.id)}</span></p>
          <h2 id="preview-title">{document.title}</h2></div>
          <button className="icon-button" aria-label="Close preview" onClick={onClose}><Icon name="close" /></button></div>
        <div className="preview-stage">
          {preview.loading && <div className="preview-loading" role="status"><span className="spinner" /> Loading authenticated document stream…</div>}
          {preview.error && <div className="preview-error" role="alert"><Icon name="shield" />{preview.error}</div>}
          {!preview.loading && !preview.error && preview.pdf && <div className="pdf-preview">
            <div className="pdf-controls">
              <button className="button button-subtle" disabled={preview.pageNumber <= 1}
                onClick={() => setPreview((current) => ({ ...current, pageNumber: current.pageNumber - 1 }))}>
                Previous page
              </button>
              <span aria-live="polite">Page {preview.pageNumber} of {preview.pdf.numPages}</span>
              <button className="button button-subtle" disabled={preview.pageNumber >= preview.pdf.numPages}
                onClick={() => setPreview((current) => ({ ...current, pageNumber: current.pageNumber + 1 }))}>
                Next page
              </button>
            </div>
            <canvas ref={canvasRef} className="pdf-canvas" aria-label={`PDF page ${preview.pageNumber}`} />
          </div>}
          {!preview.loading && !preview.error && (docx || textPreview) &&
            <pre className="text-preview">{preview.text || (docx ? 'No readable text was found in this document.' : 'This document is empty.')}</pre>}
          {!preview.loading && !preview.error && preview.imageUrl && !preview.imageError &&
            <img className="image-preview" src={preview.imageUrl} alt={`Preview of ${document.title}`}
              decoding="async"
              onLoad={() => {
                setPreview((current) => current.imageUrl === preview.imageUrl
                  ? { ...current, imageError: '' }
                  : current);
              }}
              onError={() => {
                setPreview((current) => current.imageUrl === preview.imageUrl
                  ? { ...current, imageError: 'The browser could not decode this image.' }
                  : current);
              }} />}
          {!preview.loading && !preview.error && preview.imageError && <div className="preview-fallback">
            <h3>Image preview unavailable</h3>
            <p>{preview.imageError}</p>
            <DocumentDetails document={document} type={preview.type} />
          </div>}
          {!preview.loading && !preview.error && legacyWord && <div className="preview-fallback">
            <h3>Legacy Word document</h3>
            <p>Legacy .doc binary formatting has limited browser preview support. The authenticated document was retrieved, but its contents cannot be reliably rendered here.</p>
            <DocumentDetails document={document} type={preview.type} />
          </div>}
          {!preview.loading && !preview.error && !preview.pdf && !preview.imageUrl && !preview.text &&
            !preview.imageError && !legacyWord && !docx && !textPreview &&
            <div className="preview-fallback">
              <h3>Preview unavailable</h3>
              <p>No browser preview renderer is available for this file format.</p>
              <DocumentDetails document={document} type={preview.type} />
            </div>}
          {!preview.loading && !preview.error && docx &&
            <p className="preview-format-note">Text extracted from DOCX. Original layout and formatting are not shown.</p>}
          {!preview.loading && !preview.error && hasPreviewContent && <div className="preview-watermark" aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => (
              <span key={index}>CONFIDENTIAL — {viewerEmail || 'AUTHORIZED VIEWER'}</span>
            ))}
          </div>}
        </div>
        <div className={`preview-integrity preview-integrity-${preview.fingerprint.status}`} role="status" aria-live="polite">
          <div className="preview-integrity-heading">
            <strong>Document integrity</strong>
            <span>{preview.fingerprint.status === 'verified'
              ? 'VERIFIED'
              : preview.fingerprint.status === 'mismatch'
                ? 'MISMATCH'
                : preview.fingerprint.status === 'pending'
                  ? 'PENDING'
                  : 'UNAVAILABLE'}</span>
          </div>
          <p>{preview.fingerprint.message}</p>
          {preview.fingerprint.computed && <code>Fetched SHA-256 · {preview.fingerprint.computed}</code>}
          {preview.fingerprint.expected
            && <code>Stored SHA-256 · {preview.fingerprint.expected}</code>}
        </div>
        <div className="preview-foot"><span><Icon name="lock" size={13} /> STREAMED OVER AUTHENTICATED SESSION</span>
          <span className="mono">{preview.type || document.mime_type || 'Unknown file type'}</span>
          <span>WATERMARK DETERS CASUAL SCREENSHOTS · NOT DRM</span></div>
      </section>
    </div>
  );
}

function DocumentDetails({ document, type }) {
  return <dl className="preview-details">
    <div><dt>Name</dt><dd>{document.original_filename || document.title}</dd></div>
    <div><dt>Type</dt><dd>{type || document.mime_type || 'Unknown'}</dd></div>
    <div><dt>Size</dt><dd>{formatBytes(document.size_bytes)}</dd></div>
  </dl>;
}

function AuditView({ auditLogs, loading, loaded, verification, verifying, onVerify }) {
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
        <div className="audit-integrity-controls">
          <span className={`append-only ${verification?.verified ? 'append-only-live' : ''}`}>
            <Icon name="lock" size={14} />
            {verifying ? 'VERIFYING CHAIN…'
              : verification?.status === 'verified' ? `AUDIT CHAIN VERIFIED · ${verification.entryCount} EVENTS`
                : verification?.status === 'mismatch' ? 'AUDIT INTEGRITY MISMATCH'
                  : verification?.status === 'error' ? 'VERIFICATION UNAVAILABLE'
                    : loaded ? 'APPEND-ONLY · NOT YET VERIFIED' : 'POSTGRESQL APPEND-ONLY'}
          </span>
          <button className="audit-verify-button" type="button" onClick={onVerify} disabled={verifying}>
            {verifying ? 'Checking…' : 'Verify chain'}
          </button>
        </div>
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

function OwnerActivityPanel({ notifications, onMarkRead, onMarkAllRead }) {
  if (!notifications.length) return null;

  return (
    <section className="owner-activity" aria-labelledby="owner-activity-title" aria-live="polite">
      <div className="owner-activity-heading">
        <div>
          <p className="eyebrow">OWNER SECURITY ACTIVITY</p>
          <h2 id="owner-activity-title">Recent document events <span>{notifications.length}</span></h2>
        </div>
        <button type="button" className="activity-mark-all" onClick={onMarkAllRead}>Mark all read</button>
      </div>
      <ul>
        {notifications.slice(0, 5).map((notification) => (
          <li key={notification.id}>
            <span className={`activity-event activity-event-${notification.action.toLowerCase()}`}>
              <Icon name={notification.action === 'SHARE' ? 'share' : notification.action === 'REVOKE' ? 'lock' : 'eye'} size={15} />
            </span>
            <div className="activity-copy">
              <strong>{notification.action}</strong>
              <span>{auditSummary(notification)}</span>
              {notification.created_at && <time dateTime={notification.created_at}>{formatDate(notification.created_at)}</time>}
            </div>
            <button type="button" className="activity-read" onClick={() => onMarkRead(notification.id)}
              aria-label={`Mark ${notification.action.toLowerCase()} activity as read`}>Mark read</button>
          </li>
        ))}
      </ul>
      <p className="activity-note">Read state is stored in this browser only; the append-only audit ledger is unchanged.</p>
    </section>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [unlocking, setUnlocking] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [documents, setDocuments] = useState({ owned: [], sharedWithMe: [] });
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditVerification, setAuditVerification] = useState(null);
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [dismissedActivityIds, setDismissedActivityIds] = useState([]);
  const [loadingData, setLoadingData] = useState(false);
  const [banner, setBanner] = useState(null);
  const [activeTab, setActiveTab] = useState('documents');
  const [selectedShare, setSelectedShare] = useState(null);
  const [selectedPreview, setSelectedPreview] = useState(null);
  const [deleteCandidate, setDeleteCandidate] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [lastFingerprint, setLastFingerprint] = useState('');
  const [busyDocument, setBusyDocument] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [syncStatus, setSyncStatus] = useState('auto');
  const fileInput = useRef(null);
  const refreshGuard = useRef({ promise: null, generation: 0, hasLoaded: false });
  const syncStatusTimer = useRef(null);
  const closeShare = useCallback(() => setSelectedShare(null), []);
  const closePreview = useCallback(() => setSelectedPreview(null), []);
  const closeDeleteConfirm = useCallback(() => setDeleteCandidate(null), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const completeUnlock = useCallback(() => setUnlocking(false), []);
  const activityStorageKey = user?.id ? `trustvault:owner-activity:${user.id}` : '';

  const refreshWorkspace = useCallback(({ background = false, afterMutation = false } = {}) => {
    if (refreshGuard.current.promise) {
      const inFlight = refreshGuard.current.promise;
      const generation = refreshGuard.current.generation;
      return afterMutation
        ? inFlight.then(() => generation === refreshGuard.current.generation
          ? refreshWorkspace({ background })
          : false)
        : inFlight;
    }
    if (syncStatusTimer.current) window.clearTimeout(syncStatusTimer.current);
    setSyncStatus('syncing');
    const generation = refreshGuard.current.generation;
    const isInitialLoad = !refreshGuard.current.hasLoaded;
    if (isInitialLoad) {
      setLoadingData(true);
      setAuditLoaded(false);
    }
    if (!background) setRefreshing(true);

    let succeeded = false;
    const refreshPromise = (async () => {
      try {
        const [documentResult, auditResult] = await Promise.all([
          vaultApi.getDocuments(),
          vaultApi.getAudit()
        ]);
        if (generation !== refreshGuard.current.generation) return false;
        setDocuments({
          owned: Array.isArray(documentResult.owned) ? documentResult.owned : [],
          sharedWithMe: Array.isArray(documentResult.sharedWithMe) ? documentResult.sharedWithMe : []
        });
        setAuditLogs(Array.isArray(auditResult.auditLogs) ? auditResult.auditLogs : []);
        setAuditLoaded(true);
        refreshGuard.current.hasLoaded = true;
        succeeded = true;
        return true;
      } catch (error) {
        if (generation === refreshGuard.current.generation && !background && error.status !== 401) {
          setBanner({ type: 'error', message: error.message || 'Could not load vault data.' });
        }
        return false;
      } finally {
        if (generation === refreshGuard.current.generation) {
          if (isInitialLoad) setLoadingData(false);
          if (!background) setRefreshing(false);
          setSyncStatus(succeeded ? 'synced' : 'auto');
          if (succeeded) {
            syncStatusTimer.current = window.setTimeout(() => setSyncStatus('auto'), 1800);
          }
        }
        if (refreshGuard.current.promise === refreshPromise) refreshGuard.current.promise = null;
      }
    })();
    refreshGuard.current.promise = refreshPromise;
    return refreshPromise;
  }, []);
  const refreshAfterMutation = useCallback(
    () => refreshWorkspace({ afterMutation: true }),
    [refreshWorkspace]
  );
  const ownedDocumentIds = useMemo(
    () => new Set(documents.owned.map((document) => document.id)),
    [documents.owned]
  );
  const ownerActivity = useMemo(() => auditLogs
    .filter((entry) => ownedDocumentIds.has(entry.document_id)
      && ['VIEW', 'DOWNLOAD', 'SHARE', 'REVOKE'].includes(entry.action)),
  [auditLogs, ownedDocumentIds]);
  const dismissedActivitySet = useMemo(() => new Set(dismissedActivityIds), [dismissedActivityIds]);
  const unreadOwnerActivity = ownerActivity.filter((entry) => !dismissedActivitySet.has(String(entry.id)));

  function markActivityRead(ids) {
    const updated = [...new Set([...dismissedActivityIds, ...ids.map(String)])];
    setDismissedActivityIds(updated);
    if (!activityStorageKey) return;
    try {
      window.localStorage.setItem(activityStorageKey, JSON.stringify(updated));
    } catch (error) {
      setBanner({ type: 'error', message: `Activity was marked read for this session, but could not be saved: ${error.message}` });
    }
  }

  useEffect(() => () => {
    if (syncStatusTimer.current) window.clearTimeout(syncStatusTimer.current);
  }, []);

  useEffect(() => {
    let active = true;
    vaultApi.getSession().then(({ user: currentUser }) => {
      if (active) setUser(currentUser);
    }).catch((error) => {
      if (active && error.status !== 401) setBanner({ type: 'error', message: error.message });
    }).finally(() => { if (active) setSessionLoading(false); });
    const expireSession = () => {
      refreshGuard.current.generation += 1;
      refreshGuard.current.promise = null;
      refreshGuard.current.hasLoaded = false;
      if (syncStatusTimer.current) window.clearTimeout(syncStatusTimer.current);
      setUser(null);
      setUnlocking(false);
      setDocuments({ owned: [], sharedWithMe: [] });
      setAuditLogs([]);
      setAuditLoaded(false);
      setLoadingData(false);
      setRefreshing(false);
      setSyncStatus('auto');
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

  useEffect(() => {
    if (!activityStorageKey) {
      setDismissedActivityIds([]);
      return;
    }
    try {
      const saved = window.localStorage.getItem(activityStorageKey);
      const ids = saved ? JSON.parse(saved) : [];
      setDismissedActivityIds(Array.isArray(ids) ? ids.map(String) : []);
    } catch (error) {
      setDismissedActivityIds([]);
      setBanner({ type: 'error', message: `Saved activity read state could not be loaded: ${error.message}` });
    }
  }, [activityStorageKey]);

  useEffect(() => {
    if (!user) return undefined;
    const refreshIfVisible = () => {
      if (window.document.visibilityState === 'visible') refreshWorkspace({ background: true });
    };
    const onVisibilityChange = () => {
      if (window.document.visibilityState === 'visible') refreshIfVisible();
    };
    const interval = window.setInterval(refreshIfVisible, 15000);
    window.document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      window.document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', refreshIfVisible);
    };
  }, [user, refreshWorkspace]);

  const showSuccess = (message) => setBanner({ type: 'success', message });

  async function verifyAudit() {
    setVerifyingAudit(true);
    setAuditVerification({ status: 'checking' });
    try {
      const result = await vaultApi.verifyAudit();
      setAuditVerification(result);
    } catch (error) {
      setAuditVerification({ status: 'error', message: error.message || 'Audit verification failed.' });
    } finally {
      setVerifyingAudit(false);
    }
  }

  async function signOut() {
    try {
      await vaultApi.logout();
      refreshGuard.current.generation += 1;
      refreshGuard.current.promise = null;
      refreshGuard.current.hasLoaded = false;
      if (syncStatusTimer.current) window.clearTimeout(syncStatusTimer.current);
      setUser(null);
      setUnlocking(false);
      setDocuments({ owned: [], sharedWithMe: [] });
      setAuditLogs([]);
      setAuditLoaded(false);
      setLoadingData(false);
      setRefreshing(false);
      setSyncStatus('auto');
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
    const fileError = uploadValidationMessage(uploadFile);
    if (fileError) {
      setBanner({ type: 'error', message: fileError });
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
    setBusyDocument(document.id); setBanner(null);
    try {
      await vaultApi.deleteDocument(document.id);
      setDeleteCandidate(null);
      const refreshed = await refreshAfterMutation();
      if (refreshed) {
        showSuccess('Document deleted. All active grants have been revoked.');
      } else {
        setBanner({
          type: 'error',
          message: 'The server deleted the document, but the workspace could not refresh. Use Refresh to load current state.'
        });
      }
    } catch (error) {
      setBanner({ type: 'error', message: error.message || 'Unable to delete document.' });
    } finally { setBusyDocument(''); }
  }

  if (sessionLoading) {
    return <main className="boot-screen"><div className="boot-mark"><Icon name="vault" size={22} /></div>
      <span className="spinner" /><p>VERIFYING SECURE SESSION</p></main>;
  }

  if (user && unlocking) return <VaultUnlock onComplete={completeUnlock} />;

  if (!user) return <AuthView
    onAuthenticated={(authenticatedUser) => {
      setBanner(null);
      setUser(authenticatedUser);
      setUnlocking(true);
    }}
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
        <OwnerActivityPanel notifications={unreadOwnerActivity}
          onMarkRead={(id) => markActivityRead([id])}
          onMarkAllRead={() => markActivityRead(unreadOwnerActivity.map((entry) => entry.id))} />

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
          <div className="workspace-sync">
            <span className={`sync-status sync-status-${syncStatus}`} role="status" aria-live="polite">
              <i aria-hidden="true" />
              {syncStatus === 'syncing' ? 'Syncing…' : syncStatus === 'synced' ? 'Synced' : 'Auto-sync · 15s'}
            </span>
            <button className="workspace-refresh" onClick={() => refreshWorkspace()} disabled={refreshing}
              aria-label="Refresh documents and audit trail" aria-busy={refreshing}>
              {refreshing ? <span className="spinner" /> : <Icon name="pulse" size={15} />}
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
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
                  onDelete={setDeleteCandidate} busy={busyDocument === document.id} />)}
              </div> : <div className="empty-state list-empty">
                <div className="empty-icon"><Icon name="vault" size={20} /></div>
                <h3>{documents.sharedWithMe.length ? 'No owned documents yet' : 'Your vault is empty'}</h3>
                <p>Upload a file to keep it private in your vault, then choose who can access it.</p>
              </div>}

              <div className="shared-heading"><div><p className="eyebrow">EXTERNAL CUSTODY</p>
                <h2>Shared with me <span className="heading-count">{documents.sharedWithMe.length.toString().padStart(2, '0')}</span></h2></div>
                <span className="section-mark section-mark-cyan"><Icon name="share" size={14} /> GRANTED ACCESS</span></div>
              {loadingData ? <Skeleton rows={2} /> : documents.sharedWithMe.length ? <div className="document-list">
                {documents.sharedWithMe.map((document) => <DocumentCard key={document.share_id || document.id}
                  document={document} owned={false} onView={setSelectedPreview} onDownload={download} />)}
              </div> : <div className="empty-state list-empty">
                <div className="empty-icon"><Icon name="share" size={20} /></div>
                <h3>No shared documents yet</h3>
                <p>Documents shared with your account will appear here with their current permission level.</p>
              </div>}
            </div>

            <aside className="upload-rail">
              <div className="rail-head"><div className="rail-icon"><Icon name="upload" size={18} /></div>
                <div><p className="eyebrow">INGESTION</p><h2>Add to vault</h2></div><span className="rail-lock"><Icon name="lock" size={14} /></span></div>
              <p className="rail-copy">Every file is fingerprinted and logged at the moment it enters custody.</p>
              <form className="upload-form" onSubmit={upload}>
                <label htmlFor="document-title">DOCUMENT TITLE <span>REQUIRED</span></label>
                <input id="document-title" value={uploadTitle} onChange={(event) => setUploadTitle(event.target.value)}
                  maxLength={200} required placeholder="e.g. Employment agreement" />
                {!uploadTitle.trim() && <p className="field-hint">Add a clear title before uploading.</p>}
                <label className="file-drop" htmlFor="document-file"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    setUploadFile(event.dataTransfer.files?.[0] || null);
                  }}>
                  <input ref={fileInput} id="document-file" type="file" aria-label="Choose a document to upload"
                    accept={UPLOAD_ACCEPT} onChange={(event) => setUploadFile(event.target.files?.[0] || null)} />
                  <span className="drop-icon"><Icon name="upload" size={20} /></span>
                  <strong>{uploadFile ? uploadFile.name : 'Select a file'}</strong>
                  <span>{uploadFile ? `${formatBytes(uploadFile.size)} · ${uploadFile.type || 'unknown type'}` : 'or drop it here to begin'}</span>
                  <span className="drop-action">BROWSE FILES <Icon name="arrow" size={13} /></span>
                </label>
                {!uploadFile && <p className="field-hint">Choose a supported file (10 MiB maximum).</p>}
                {uploadFile && uploadValidationMessage(uploadFile) && <p className="field-hint field-hint-error">
                  {uploadValidationMessage(uploadFile)}
                </p>}
                <button className="button button-primary upload-submit"
                  disabled={uploading || !uploadTitle.trim() || !uploadFile || Boolean(uploadValidationMessage(uploadFile))}>
                  {uploading
                    ? <><span className="spinner" /> Securing file…</>
                    : !uploadTitle.trim()
                      ? <><Icon name="file" size={16} /> Add a document title</>
                      : !uploadFile
                        ? <><Icon name="upload" size={16} /> Choose a file</>
                        : <><Icon name="plus" size={16} /> Upload private document</>}
                </button>
              </form>
              <div className="upload-constraints"><div><Icon name="shield" size={14} /><span>MAXIMUM SIZE</span><strong>10 MiB<br />10,485,760 bytes</strong></div>
                <div><Icon name="file" size={14} /><span>SUPPORTED TYPES</span><strong>PDF · XLSX · DOCX<br />PNG · JPG/JPEG · WEBP<br />GIF · TXT · JSON</strong></div></div>
              {lastFingerprint && <div className="fingerprint-note" aria-live="polite">
                <span className="fingerprint-bars"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></span>
                <span>SHA-256 FINGERPRINT<br /><b>{lastFingerprint}</b></span>
              </div>}
            </aside>
          </div>
        ) : <AuditView auditLogs={auditLogs} loading={loadingData} loaded={auditLoaded}
          verification={auditVerification} verifying={verifyingAudit} onVerify={verifyAudit} />}

        <footer className="workspace-footer">
          <div className="footer-identity"><strong>TRUSTVAULT</strong>
            <span>G1–G5 ACCESS ENFORCEMENT <b>·</b> APPEND-ONLY AUDIT TRAIL <b>·</b> v{APP_VERSION}</span></div>
          <nav className="footer-nav" aria-label="Footer navigation">
            <button type="button" onClick={() => setActiveTab('documents')}>Workspace</button>
            <button type="button" onClick={() => setActiveTab('audit')}>Audit trail</button>
            <button type="button" onClick={() => setHelpOpen(true)}>Help</button>
            <a href="#workspace">Back to top</a>
          </nav>
        </footer>
      </main>

      {selectedShare && <ShareModal
        document={documents.owned.find((document) => document.id === selectedShare.id) || selectedShare}
        onClose={closeShare} onChanged={refreshAfterMutation} />}
      {selectedPreview && <PreviewModal document={selectedPreview} viewerEmail={user.email} onClose={closePreview} />}
      {deleteCandidate && <DeleteConfirmModal document={deleteCandidate}
        busy={busyDocument === deleteCandidate.id} onCancel={closeDeleteConfirm}
        onConfirm={() => deleteDocument(deleteCandidate)} />}
      {helpOpen && <HelpModal onClose={closeHelp} />}
    </div>
  );
}

export default App;
