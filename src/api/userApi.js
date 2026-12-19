import { API_URL } from '../constants';
import fetchWithAuth, { apiCall } from './fetchWithAuth';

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

/** { roles: [...], screens: { screen: [actions] } } */
export const fetchRoles = () => apiCall('/roles', { fallback: 'Failed to load roles' });
export const createRole = (role) => apiCall('/roles', { method: 'POST', body: role, fallback: 'Failed to add role' });
export const updateRole = (id, role) => apiCall(`/roles/${id}`, { method: 'PUT', body: role, fallback: 'Failed to save role' });
export const deleteRole = (id) => apiCall(`/roles/${id}`, { method: 'DELETE', fallback: 'Failed to delete role' });
