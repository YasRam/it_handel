import { API_URL } from '../constants';

const baseFetch = (url, options = {}) =>
  fetch(url, { ...options, credentials: 'include' });

/** Safe JSON parse; throws clear error if response is HTML (backend not reachable) */
export async function parseJsonResponse(res) {
  const text = await res.text();
  if (text.trim().startsWith('<')) {
    throw new Error(
      'Server returned HTML instead of JSON. Make sure the backend is running: npm run server (or cd server && npm start)'
    );
  }
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw new Error('Invalid server response');
  }
}

/**
 * Calls the API and returns its JSON (null for 204). JSON `body` or multipart `form`.
 * Throws the server's error message, or `fallback`.
 */
export async function apiCall(path, { method = 'GET', body, form, fallback = 'Request failed' } = {}) {
  const options = { method };
  if (form) options.body = form;
  else if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const res = await baseFetch(`${API_URL}${path}`, options);
  // 413 comes from the host itself (e.g. Vercel's 4.5 MB body limit), before the API can answer.
  if (res.status === 413) throw new Error('File is too large');
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => null);
    throw new Error(err?.error || fallback);
  }
  return res.status === 204 ? null : parseJsonResponse(res);
}

export default baseFetch;
