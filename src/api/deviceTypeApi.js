import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';
import { registerDeviceTypes } from '../i18n';

async function send(path, method, body, fallback) {
  const res = await fetchWithAuth(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || fallback);
  }
  return res.status === 204 ? null : res.json();
}

/** Loads the types and makes their Arabic/English names available to typeLabel(). */
export async function fetchDeviceTypes() {
  const res = await fetchWithAuth(`${API_URL}/device-types`);
  if (!res.ok) throw new Error('Failed to fetch device types');
  const types = await res.json();
  registerDeviceTypes(types);
  return types;
}

/** `type` may be a plain name (older callers) or { name_ar, name_en, category, fields }. */
const asBody = (type) => (typeof type === 'string' ? { name: type.trim() } : type);

export const createDeviceType = (type) => send('/device-types', 'POST', asBody(type), 'Failed to create device type');
export const updateDeviceType = (id, type) => send(`/device-types/${id}`, 'PUT', asBody(type), 'Failed to update device type');
export const saveDeviceTypeOrder = (ids) => send('/device-types/order', 'PUT', { ids }, 'Failed to save the order');
export const deleteDeviceType = (id) => send(`/device-types/${id}`, 'DELETE', undefined, 'Failed to delete device type');
