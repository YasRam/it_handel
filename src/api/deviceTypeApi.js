import { API_URL } from '../constants';
import fetchWithAuth, { apiCall } from './fetchWithAuth';
import { registerDeviceTypes } from '../i18n';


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

export const createDeviceType = (type) => apiCall('/device-types', { method: 'POST', body: asBody(type), fallback: 'Failed to create device type' });
export const updateDeviceType = (id, type) => apiCall(`/device-types/${id}`, { method: 'PUT', body: asBody(type), fallback: 'Failed to update device type' });
export const saveDeviceTypeOrder = (ids) => apiCall('/device-types/order', { method: 'PUT', body: { ids }, fallback: 'Failed to save the order' });
export const deleteDeviceType = (id) => apiCall(`/device-types/${id}`, { method: 'DELETE', fallback: 'Failed to delete device type' });
