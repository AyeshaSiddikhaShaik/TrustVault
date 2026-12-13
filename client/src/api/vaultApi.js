const API_ROOT = '/api';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(path, options = {}) {
  const { suppressSessionExpired, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  const isFormData = fetchOptions.body instanceof FormData;
  if (fetchOptions.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_ROOT}${path}`, {
    ...fetchOptions,
    headers,
    credentials: 'include',
    cache: 'no-store'
  });

  if (response.status === 401 && !suppressSessionExpired) {
    window.dispatchEvent(new CustomEvent('trustvault:session-expired'));
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = await response.clone().json();
      if (typeof payload.error === 'string') {
        message = payload.error;
      }
    } catch {
      // Keep the status-based message for non-JSON responses.
    }
    throw new ApiError(message, response.status);
  }

  return response;
}

async function getJson(path) {
  const response = await request(path);
  return response.json();
}

export const vaultApi = {
  getSession: async () => {
    const response = await request('/auth/me', { suppressSessionExpired: true });
    return response.json();
  },
  login: (email, password) => request('/auth/login', {
    method: 'POST',
    suppressSessionExpired: true,
    body: JSON.stringify({ email, password })
  }).then((response) => response.json()),
  signup: (name, email, password) => request('/auth/signup', {
    method: 'POST',
    suppressSessionExpired: true,
    body: JSON.stringify({ name, email, password })
  }).then((response) => response.json()),
  logout: () => request('/auth/logout', {
    method: 'POST',
    suppressSessionExpired: true
  }).then((response) => response.json()),
  getDocuments: () => getJson('/documents/mine'),
  uploadDocument: (title, file) => {
    const formData = new FormData();
    formData.set('title', title);
    formData.set('file', file);
    return request('/documents', { method: 'POST', body: formData })
      .then((response) => response.json());
  },
  deleteDocument: (id) => request(`/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  }).then((response) => response.json()),
  shareDocument: (id, email, permission, expiresAt = null) => request(
    `/documents/${encodeURIComponent(id)}/share`,
    {
      method: 'POST',
      body: JSON.stringify({
        email,
        permission,
        ...(expiresAt ? { expiresAt } : {})
      })
    }
  ).then((response) => response.json()),
  revokeShare: (id, targetUserId) => request(
    `/documents/${encodeURIComponent(id)}/revoke`,
    { method: 'POST', body: JSON.stringify({ targetUserId }) }
  ).then((response) => response.json()),
  getAudit: () => getJson('/audit'),
  verifyAudit: () => getJson('/audit/verify'),
  getDocumentPreview: (id) => request(
    `/documents/${encodeURIComponent(id)}/view`,
    { headers: { Accept: '*/*' } }
  ),
  downloadDocument: (id) => request(
    `/documents/${encodeURIComponent(id)}/download`,
    { headers: { Accept: '*/*' } }
  )
};
