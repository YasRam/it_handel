import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

export async function fetchActivity(opts = {}) {
  const params = new URLSearchParams();
  if (opts.locationId) params.set('location_id', opts.locationId);
  if (opts.since) params.set('since', String(opts.since));
  params.set('limit', String(opts.limit || 50));
  const res = await fetchWithAuth(`${API_URL}/activity?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch activity');
  return res.json();
}

/** Undo one action. Throws with .conflicts set when later changes would be overwritten (409). */
export async function undoActivity(id, force = false) {
  const res = await fetchWithAuth(`${API_URL}/activity/${id}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Failed to undo'), { conflicts: data.conflicts || 0 });
  return data;
}
