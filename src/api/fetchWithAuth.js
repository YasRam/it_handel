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

export default baseFetch;
