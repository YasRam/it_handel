import { API_URL } from '../constants';
import fetchWithAuth, { parseJsonResponse } from './fetchWithAuth';

export async function fetchPlaces(locationId) {
  const url = locationId ? `${API_URL}/places?location_id=${locationId}` : `${API_URL}/places`;
  const res = await fetchWithAuth(url);
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to fetch places');
  }
  return parseJsonResponse(res);
}

export async function fetchAllPlaces() {
  const res = await fetchWithAuth(`${API_URL}/places`);
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to fetch places');
  }
  return parseJsonResponse(res);
}

export async function createPlace(locationId, name) {
  const res = await fetchWithAuth(`${API_URL}/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ location_id: locationId, name }),
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to create place');
  }
  return parseJsonResponse(res);
}

export async function updatePlace(id, name) {
  const res = await fetchWithAuth(`${API_URL}/places/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to update place');
  }
  return parseJsonResponse(res);
}

export async function deletePlace(id) {
  const res = await fetchWithAuth(`${API_URL}/places/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to delete place');
  }
}
