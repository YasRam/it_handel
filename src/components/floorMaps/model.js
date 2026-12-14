import { typeLabel } from '../../i18n';

// Which device types a dependent device is usually linked to. Others link to main devices.
const PARENT_TYPES = {
  camera: ['dvr/nvr', 'switch'],
  'ip camera': ['dvr/nvr', 'switch'],
  speaker: ['amplifier'],
  mic: ['amplifier'],
  volume: ['amplifier'],
};

export const NET_TYPES = ['cable', 'wifi', 'none'];
export const STATUSES = ['active', 'inactive', 'maintenance'];
export const SPEC_SUGGESTIONS = ['cpu', 'ram', 'storage', 'os', 'gpu'];

// Network devices that feed others (an internet point or access point is fed by one of these).
const UPLINK_TYPES = ['switch', 'router'];

export function allowedParents(device, locationDevices) {
  if (device.category === 'network') {
    // Any floor of the same location: e.g. internet points wired to a switch in the network room.
    return locationDevices.filter((d) => d.id !== device.id && d.category === 'network' && UPLINK_TYPES.includes(d.type));
  }
  const preferred = PARENT_TYPES[device.type];
  return locationDevices.filter((d) => d.id !== device.id
    && (preferred ? preferred.includes(d.type) : d.category === 'main'));
}

export const networkSources = (device, locationDevices) =>
  locationDevices.filter((d) => d.id !== device.id && d.category === 'network');

/** "Printer 3" style names for devices without a label, numbered per place and type. */
export function displayNames(devices, t) {
  const counters = {};
  const names = {};
  [...devices].sort((a, b) => a.id - b.id).forEach((d) => {
    if (d.label) {
      names[d.id] = d.label;
      return;
    }
    const k = `${d.place_id}|${d.type}`;
    counters[k] = (counters[k] || 0) + 1;
    names[d.id] = `${typeLabel(t, d.type)} ${counters[k]}`;
  });
  return names;
}

/** Devices connected to `device`: what it depends on, its internet source, and what depends on it. */
export function relatedIds(device, devices) {
  if (!device) return new Set();
  const ids = new Set([...(device.parents || []), device.net_via_id].filter(Boolean));
  devices.forEach((d) => {
    if (d.net_via_id === device.id || (d.parents || []).includes(device.id)) ids.add(d.id);
  });
  return ids;
}

export const matches = (d, name, q, t) => {
  if (!q) return true;
  const hay = [name, typeLabel(t, d.type), d.type, d.model, d.serial_number, d.user, d.notes].join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
};

export const clamp01 = (v) => Math.min(0.995, Math.max(0.005, v));
export const round4 = (v) => Math.round(v * 10000) / 10000;
