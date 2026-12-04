import { API_URL } from '../constants';
import fetchWithAuth, { parseJsonResponse } from './fetchWithAuth';

async function throwApiError(res, fallback) {
  const body = await parseJsonResponse(res).catch(() => null);
  throw new Error(body?.error || fallback);
}

export async function fetchDevices(opts = {}) {
  const params = new URLSearchParams();
  if (opts.location_id) params.set('location_id', opts.location_id);
  if (opts.place_id) params.set('place_id', opts.place_id);
  const qs = params.toString();
  const url = qs ? `${API_URL}/devices?${qs}` : `${API_URL}/devices`;
  const res = await fetchWithAuth(url);
  if (!res.ok) throw new Error('Failed to fetch devices');
  return parseJsonResponse(res);
}

export async function fetchDevice(id) {
  const res = await fetchWithAuth(`${API_URL}/devices/${id}`);
  if (!res.ok) throw new Error('Failed to fetch device');
  return parseJsonResponse(res);
}

export async function createDevice(device) {
  const res = await fetchWithAuth(`${API_URL}/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(device),
  });
  if (!res.ok) await throwApiError(res, 'Failed to create device');
  return parseJsonResponse(res);
}

export async function approveDecommissioning(id, data) {
  const res = await fetchWithAuth(`${API_URL}/devices/${id}/decommission`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) await throwApiError(res, 'Failed to approve decommissioning');
  return parseJsonResponse(res);
}

export async function importDevices(devices) {
  const res = await fetchWithAuth(`${API_URL}/devices/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ devices }),
  });
  if (!res.ok) await throwApiError(res, 'Failed to import devices');
  return parseJsonResponse(res);
}

export async function updateDevice(id, device) {
  const res = await fetchWithAuth(`${API_URL}/devices/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(device),
  });
  if (!res.ok) await throwApiError(res, 'Failed to update device');
  return parseJsonResponse(res);
}

export async function updateDeviceStatus(deviceId, status) {
  const res = await fetchWithAuth(`${API_URL}/devices/${deviceId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to update status');
  }
  return parseJsonResponse(res);
}

export async function moveDevicePlace(deviceId, placeId) {
  const res = await fetchWithAuth(`${API_URL}/devices/${deviceId}/place`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ place_id: placeId }),
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to move device');
  }
  return parseJsonResponse(res);
}

export async function deleteDevice(id) {
  const res = await fetchWithAuth(`${API_URL}/devices/${id}`, { method: 'DELETE' });
  if (!res.ok) await throwApiError(res, 'Failed to delete device');
}

export async function requestDecommissioning(deviceId, data) {
  const res = await fetchWithAuth(`${API_URL}/decommission-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, ...data }),
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to request decommissioning');
  }
  return parseJsonResponse(res);
}

export async function fetchDecommissionRequests() {
  const res = await fetchWithAuth(`${API_URL}/decommission-requests`);
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || `Failed to fetch requests (${res.status})`);
  }
  return parseJsonResponse(res);
}

export async function approveDecommissionRequest(id) {
  const res = await fetchWithAuth(`${API_URL}/decommission-requests/${id}/approve`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => ({}));
    throw new Error(err?.error || 'Failed to approve');
  }
  return parseJsonResponse(res);
}

export async function fetchDecommissionedDevices(locationId) {
  const url = locationId ? `${API_URL}/decommissioned-devices?location_id=${locationId}` : `${API_URL}/decommissioned-devices`;
  const res = await fetchWithAuth(url);
  if (!res.ok) throw new Error('Failed to fetch decommissioned devices');
  return parseJsonResponse(res);
}

export async function rejectDecommissionRequest(id) {
  const res = await fetchWithAuth(`${API_URL}/decommission-requests/${id}/reject`, {
    method: 'POST',
  });
  if (!res.ok) await throwApiError(res, 'Failed to reject');
  return parseJsonResponse(res);
}
