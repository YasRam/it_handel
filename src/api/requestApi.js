import { apiCall } from './fetchWithAuth';

export const fetchRequests = (all = false) => apiCall(`/requests${all ? '?status=all' : ''}`, { fallback: 'Failed to load requests' });
export const fetchTransferTargets = () => apiCall('/requests/targets', { fallback: 'Failed to load places' });
export const createRequest = (body) => apiCall('/requests', { method: 'POST', body, fallback: 'Failed to send the request' });
export const decideRequest = (kind, id, approve, note) => apiCall(`/requests/${kind}/${id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { note }, fallback: 'Failed to save the decision' });
export const cancelRequest = (kind, id) => apiCall(`/requests/${kind}/${id}/cancel`, { method: 'POST', body: {}, fallback: 'Failed to cancel the request' });
