import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

/** Calls the API and returns JSON; throws the server's error message on failure. */
async function call(path, { method = 'GET', body, form } = {}) {
  const opts = { method };
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetchWithAuth(`${API_URL}${path}`, opts);
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  // 413 comes from the host itself (e.g. Vercel's 4.5 MB body limit), before the API can answer.
  if (res.status === 413) throw new Error('File is too large');
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

const qs = (params) => {
  const p = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => { if (v !== '' && v !== null && v !== undefined) p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const ticketMeta = () => call('/tickets/meta');
export const listTickets = (params) => call(`/tickets${qs(params)}`);
export const ticketCounts = () => call('/tickets/counts');
export const getTicket = (id) => call(`/tickets/${id}`);
export const createTicket = (body) => call('/tickets', { method: 'POST', body });
export const updateTicket = (id, body) => call(`/tickets/${id}`, { method: 'PATCH', body });
export const deleteTicket = (id) => call(`/tickets/${id}`, { method: 'DELETE' });
export const closeTicket = (id) => call(`/tickets/${id}/close`, { method: 'POST' });
export const reopenTicket = (id, reason) => call(`/tickets/${id}/reopen`, { method: 'POST', body: { reason } });
export const rateTicket = (id, rating, comment) => call(`/tickets/${id}/rate`, { method: 'POST', body: { rating, comment } });
export const mergeTicket = (id, intoId) => call(`/tickets/${id}/merge`, { method: 'POST', body: { into_id: intoId } });
export const decideApproval = (id, decision, comment) => call(`/tickets/${id}/approval`, { method: 'POST', body: { decision, comment } });
export const watchTicket = (id, userId) => call(`/tickets/${id}/watchers`, { method: 'POST', body: userId ? { user_id: userId } : {} });
export const unwatchTicket = (id, userId) => call(`/tickets/${id}/watchers/${userId}`, { method: 'DELETE' });
export const ticketReports = (params) => call(`/tickets/reports${qs(params)}`);
export const attachmentUrl = (ticketId, attId, download = false) => `${API_URL}/tickets/${ticketId}/attachments/${attId}${download ? '?download' : ''}`;

export function addComment(id, { body, internal, files }) {
  const form = new FormData();
  form.append('body', body || '');
  form.append('internal', internal ? 'true' : 'false');
  (files || []).forEach((f) => form.append('files', f));
  return call(`/tickets/${id}/comments`, { method: 'POST', form });
}

// Helpdesk settings, knowledge base, notifications
export const listTeams = () => call('/helpdesk/teams');
export const saveTeam = (team) => (team.id
  ? call(`/helpdesk/teams/${team.id}`, { method: 'PUT', body: team })
  : call('/helpdesk/teams', { method: 'POST', body: team }));
export const deleteTeam = (id) => call(`/helpdesk/teams/${id}`, { method: 'DELETE' });
export const getSla = () => call('/helpdesk/sla');
export const saveSla = (rows) => call('/helpdesk/sla', { method: 'PUT', body: rows });
export const listCanned = () => call('/helpdesk/canned');
export const saveCanned = (c) => (c.id
  ? call(`/helpdesk/canned/${c.id}`, { method: 'PUT', body: c })
  : call('/helpdesk/canned', { method: 'POST', body: c }));
export const deleteCanned = (id) => call(`/helpdesk/canned/${id}`, { method: 'DELETE' });
export const listRecurring = () => call('/helpdesk/recurring');
export const saveRecurring = (r) => (r.id
  ? call(`/helpdesk/recurring/${r.id}`, { method: 'PUT', body: r })
  : call('/helpdesk/recurring', { method: 'POST', body: r }));
export const deleteRecurring = (id) => call(`/helpdesk/recurring/${id}`, { method: 'DELETE' });
export const searchKb = (params) => call(`/helpdesk/kb${qs(params)}`);
export const getArticle = (id) => call(`/helpdesk/kb/${id}`);
export const saveArticle = (a) => (a.id
  ? call(`/helpdesk/kb/${a.id}`, { method: 'PUT', body: a })
  : call('/helpdesk/kb', { method: 'POST', body: a }));
export const deleteArticle = (id) => call(`/helpdesk/kb/${id}`, { method: 'DELETE' });
export const listNotifications = () => call('/helpdesk/notifications');
export const markNotificationsRead = (ids) => call('/helpdesk/notifications/read', { method: 'POST', body: ids ? { ids } : { all: true } });
export const listTicketDevices = () => call('/devices');
