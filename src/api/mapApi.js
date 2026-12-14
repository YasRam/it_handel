import { API_URL } from '../constants';
import fetchWithAuth, { parseJsonResponse } from './fetchWithAuth';

async function call(url, { method = 'GET', body, form, fallback = 'Request failed' } = {}) {
  const options = { method };
  if (form) options.body = form;
  else if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const res = await fetchWithAuth(`${API_URL}${url}`, options);
  if (res.status === 413) throw new Error('File is too large'); // host body limit (e.g. Vercel 4.5 MB)
  if (!res.ok) {
    const err = await parseJsonResponse(res).catch(() => null);
    throw new Error(err?.error || fallback);
  }
  return res.status === 204 ? null : parseJsonResponse(res);
}

export const fetchMaps = () => call('/maps', { fallback: 'Failed to load maps' });
export const fetchMap = (id) => call(`/maps/${id}`, { fallback: 'Failed to load map' });
export const createMap = (form) => call('/maps', { method: 'POST', form, fallback: 'Failed to add map' });
export const updateMap = (id, body) => call(`/maps/${id}`, { method: 'PATCH', body, fallback: 'Failed to save map' });
export const deleteMap = (id) => call(`/maps/${id}`, { method: 'DELETE', fallback: 'Failed to delete map' });
export const importMapsPackage = (form) => call('/maps/import', { method: 'POST', form, fallback: 'Failed to import maps' });
export const fetchMapAccess = (id) => call(`/maps/${id}/access`, { fallback: 'Failed to load access' });
export const saveMapAccess = (id, grants) => call(`/maps/${id}/access`, { method: 'PUT', body: { grants }, fallback: 'Failed to save access' });
export const savePositions = (id, positions) => call(`/maps/${id}/positions`, { method: 'PATCH', body: { positions }, fallback: 'Failed to move devices' });
export const createMapDevice = (id, body) => call(`/maps/${id}/devices`, { method: 'POST', body, fallback: 'Failed to add device' });
export const updateMapDevice = (id, deviceId, body) => call(`/maps/${id}/devices/${deviceId}`, { method: 'PATCH', body, fallback: 'Failed to save device' });

export const createComponent = (body) => call('/components', { method: 'POST', body, fallback: 'Failed to add component' });
export const updateComponent = (id, body) => call(`/components/${id}`, { method: 'PATCH', body, fallback: 'Failed to save component' });
export const deleteComponent = (id) => call(`/components/${id}`, { method: 'DELETE', fallback: 'Failed to delete component' });
export const createShape = (mapId, body) => call(`/maps/${mapId}/shapes`, { method: 'POST', body, fallback: 'Failed to save drawing' });
export const updateShape = (mapId, id, body) => call(`/maps/${mapId}/shapes/${id}`, { method: 'PATCH', body, fallback: 'Failed to save drawing' });
export const deleteShape = (mapId, id) => call(`/maps/${mapId}/shapes/${id}`, { method: 'DELETE', fallback: 'Failed to delete drawing' });
export const findOnMaps = (q) => call(`/maps/find?q=${encodeURIComponent(q)}`, { fallback: 'Search failed' });

/** Loads the (access-checked) map drawing as an object URL usable in <img> and on canvases. */
export async function fetchMapImageUrl(id) {
  const res = await fetchWithAuth(`${API_URL}/maps/${id}/image`);
  if (!res.ok) throw new Error('Failed to load map image');
  return URL.createObjectURL(await res.blob());
}
