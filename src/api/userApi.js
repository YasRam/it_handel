import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

export async function fetchUsers(locationId) {
  const url = locationId ? `${API_URL}/users?location_id=${locationId}` : `${API_URL}/users`;
  const res = await fetchWithAuth(url);
  if (!res.ok) throw new Error('Failed to fetch users');
  return res.json();
}

export async function createUser(data) {
  const res = await fetchWithAuth(`${API_URL}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to create user');
  }
  return res.json();
}

export async function updateUser(id, data) {
  const res = await fetchWithAuth(`${API_URL}/users/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to update user');
  }
  return res.json();
}

export async function deleteUser(id) {
  const res = await fetchWithAuth(`${API_URL}/users/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Failed to delete user');
  }
}

async function sendJson(path, method, body, fallback) {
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

/** { roles: [...], screens: { screen: [actions] } } */
export const fetchRoles = () => sendJson('/roles', 'GET', undefined, 'Failed to load roles');
export const createRole = (role) => sendJson('/roles', 'POST', role, 'Failed to add role');
export const updateRole = (id, role) => sendJson(`/roles/${id}`, 'PUT', role, 'Failed to save role');
export const deleteRole = (id) => sendJson(`/roles/${id}`, 'DELETE', undefined, 'Failed to delete role');
