import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

export async function fetchLocations() {
  const res = await fetchWithAuth(`${API_URL}/locations`);
  if (!res.ok) throw new Error('Failed to fetch locations');
  return res.json();
}

export async function createLocation(name) {
  const res = await fetchWithAuth(`${API_URL}/locations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to create location');
  }
  return res.json();
}

export async function updateLocation(id, name) {
  const res = await fetchWithAuth(`${API_URL}/locations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to update location');
  }
  return res.json();
}

export async function deleteLocation(id) {
  const res = await fetchWithAuth(`${API_URL}/locations/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to delete location');
  }
}
