import { API_URL } from '../constants';
import fetchWithAuth from './fetchWithAuth';

export async function fetchTodos(locationId) {
  const url = locationId ? `${API_URL}/todos?location_id=${locationId}` : `${API_URL}/todos`;
  const res = await fetchWithAuth(url);
  if (!res.ok) throw new Error('Failed to fetch todos');
  return res.json();
}

export async function createTodo(text, locationId, type = 'user') {
  const res = await fetchWithAuth(`${API_URL}/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.trim(), location_id: locationId || null, type }),
  });
  if (!res.ok) {
    let msg = 'Failed to add todo';
    try {
      const err = await res.json();
      if (err?.error) msg = err.error;
    } catch { /* use default */ }
    throw new Error(msg);
  }
  return res.json();
}

export async function updateTodoStatus(id, status) {
  const res = await fetchWithAuth(`${API_URL}/todos/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error('Failed to update todo');
  return res.json();
}

export async function deleteTodo(id) {
  const res = await fetchWithAuth(`${API_URL}/todos/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete todo');
}

export async function fetchMyRequestTasks() {
  const res = await fetchWithAuth(`${API_URL}/todos/my-requests`);
  if (!res.ok) throw new Error('Failed to fetch request tasks');
  return res.json();
}

export async function fetchPendingRequestCount() {
  const res = await fetchWithAuth(`${API_URL}/todos/pending-requests-count`);
  if (!res.ok) return { count: 0 };
  return res.json();
}
