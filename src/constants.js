// Use relative /api in dev so CRA proxy works; absolute URL if set
export const API_URL =
  process.env.REACT_APP_API_URL || '/api';

export const STATUS = {
  TASK: 'task',
  IN_PROGRESS: 'in_progress',
  DONE: 'done',
};

export const COLUMNS = [
  { key: 'task', title: 'Task', color: '#6c757d' },
  { key: 'in_progress', title: 'In Progress', color: '#0f3460' },
  { key: 'done', title: 'Done', color: '#2e7d32' },
];

export const DEVICE_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'maintenance', label: 'Maintenance' },
];

export const ROLES = { ADMIN: 'admin', USER: 'user', PROVIDER: 'provider', VIEWER: 'viewer' };
