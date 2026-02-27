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
