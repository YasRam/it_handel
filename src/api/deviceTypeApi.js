import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

export async function fetchDeviceTypes() {
  const res = await fetchWithAuth(`${API_URL}/device-types`);
  if (!res.ok) throw new Error('Failed to fetch device types');
  return res.json();
}

export async function createDeviceType(name) {
  const res = await fetchWithAuth(`${API_URL}/device-types`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to create device type');
  }
  return res.json();
}

export async function updateDeviceType(id, name) {
  const res = await fetchWithAuth(`${API_URL}/device-types/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to update device type');
  }
  return res.json();
}

export async function deleteDeviceType(id) {
  const res = await fetchWithAuth(`${API_URL}/device-types/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete device type');
}
