import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

async function send(path, method = 'GET', body, fallback = 'Request failed') {
  const res = await fetchWithAuth(`${API_URL}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || fallback);
  }
  return res.status === 204 ? null : res.json();
}

export const fetchRequests = (all = false) => send(`/requests${all ? '?status=all' : ''}`, 'GET', undefined, 'Failed to load requests');
export const fetchTransferTargets = () => send('/requests/targets', 'GET', undefined, 'Failed to load places');
export const createRequest = (body) => send('/requests', 'POST', body, 'Failed to send the request');
export const decideRequest = (kind, id, approve, note) => send(`/requests/${kind}/${id}/${approve ? 'approve' : 'reject'}`, 'POST', { note }, 'Failed to save the decision');
export const cancelRequest = (kind, id) => send(`/requests/${kind}/${id}/cancel`, 'POST', {}, 'Failed to cancel the request');
