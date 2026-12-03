import { API_BASE_URL, API_PREFIX } from './config';

let _state = { accessToken: null, refreshToken: null, role: null };
let _onAuthChange = null;
let _refreshing = null;

export function setAuthState(state) {
  _state = { ..._state, ...state };
}

export function getAuthState() {
  return _state;
}

export function onAuthChange(handler) {
  _onAuthChange = handler;
}

function url(path) {
  if (path.startsWith('http')) return path;
  return `${API_BASE_URL}${API_PREFIX}${path}`;
}

// Messages shown instead of raw server/network errors. Screens translate via
// err.i18nKey (see errorText in ./errors); err.message is the English fallback.
const FRIENDLY = {
  network: {
    key: 'errors.network',
    message: "Can't reach Clean Pro. Check your internet connection and try again.",
  },
  emailSend: {
    key: 'errors.emailSendFailed',
    message: "We couldn't send the verification code right now. Please try again in a few minutes.",
  },
  server: { key: 'errors.server', message: 'Something went wrong. Please try again.' },
};

async function rawFetch(path, options = {}, withAuth = true) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (withAuth && _state.accessToken) {
    headers.Authorization = `Bearer ${_state.accessToken}`;
  }
  let res;
  try {
    res = await fetch(url(path), { ...options, headers });
  } catch (cause) {
    // Offline, DNS failure, server unreachable — fetch itself rejected.
    const err = new Error(FRIENDLY.network.message);
    err.code = 'NETWORK_ERROR';
    err.i18nKey = FRIENDLY.network.key;
    err.cause = cause;
    throw err;
  }
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { ok: false, error: { code: 'BAD_RESPONSE', message: text } };
  }
  return { status: res.status, body };
}

async function tryRefresh() {
  if (!_state.refreshToken) return false;
  if (!_refreshing) {
    _refreshing = (async () => {
      const { status, body } = await rawFetch(
        '/auth/refresh',
        { method: 'POST', body: JSON.stringify({ refreshToken: _state.refreshToken }) },
        false
      );
      if (status !== 200 || !body?.ok) return false;
      const { tokens, role } = body.data;
      _state.accessToken = tokens.accessToken;
      _state.refreshToken = tokens.refreshToken;
      _state.role = role;
      _onAuthChange?.(_state);
      return true;
    })().finally(() => {
      _refreshing = null;
    });
  }
  return _refreshing;
}

export async function apiRequest(path, options = {}, { auth = true, retry = true } = {}) {
  let { status, body } = await rawFetch(path, options, auth);
  if (status === 401 && retry && auth && _state.refreshToken) {
    const ok = await tryRefresh();
    if (ok) {
      ({ status, body } = await rawFetch(path, options, auth));
    } else {
      _onAuthChange?.({ accessToken: null, refreshToken: null, role: null });
    }
  }
  if (status === 204) return undefined;
  if (status < 200 || status >= 300 || !body?.ok) {
    const code = body?.error?.code;
    let message = body?.error?.message || `HTTP ${status}`;
    let i18nKey;
    // 5xx bodies can carry internals (hostnames, IPs, stack text) — never show
    // them to users; keep the original on err.serverMessage for debugging.
    if (status >= 500 || code === 'BAD_RESPONSE') {
      const friendly = code === 'EMAIL_SEND_FAILED' ? FRIENDLY.emailSend : FRIENDLY.server;
      message = friendly.message;
      i18nKey = friendly.key;
    }
    const err = new Error(message);
    err.status = status;
    err.code = code;
    err.details = body?.error?.details;
    err.i18nKey = i18nKey;
    err.serverMessage = body?.error?.message;
    throw err;
  }
  return body.data;
}

// Page through a paginated list endpoint and return every item. Screens that
// aggregate client-side (dashboards, date filters) need the full set, not just
// the API's first page. `limit` must respect the endpoint's max (100 here).
async function getAll(path, { limit = 100, ...opts } = {}) {
  const all = [];
  for (let page = 1; ; page += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const batch = await apiRequest(`${path}${sep}page=${page}&limit=${limit}`, { method: 'GET' }, opts);
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < limit) break; // last page reached
  }
  return all;
}

export const api = {
  get: (path, opts) => apiRequest(path, { method: 'GET' }, opts),
  getAll,
  post: (path, body, opts) =>
    apiRequest(path, { method: 'POST', body: JSON.stringify(body || {}) }, opts),
  patch: (path, body, opts) =>
    apiRequest(path, { method: 'PATCH', body: JSON.stringify(body || {}) }, opts),
  delete: (path, opts) => apiRequest(path, { method: 'DELETE' }, opts),
};
