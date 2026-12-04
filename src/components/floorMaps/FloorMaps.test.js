// Floor Maps tab with a mocked API: rendering, selection, read-only mode and Arabic.
import React from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { I18nProvider } from '../../i18n';
import FloorMaps from './FloorMaps';

const res = (data, ok = true, status = 200) => Promise.resolve({
  ok,
  status,
  text: () => Promise.resolve(data === null ? '' : JSON.stringify(data)),
  blob: () => Promise.resolve(new Blob(['png'])),
});

const map = {
  id: 1, name: 'Ground floor', floor: '0', place_id: 1, place_name: 'Floor 1', location_id: 1, location_name: 'Main Office',
  image_width: 1000, image_height: 600, image_url: '/api/maps/1/image', permission: 'edit', device_count: 3, placed_count: 3,
};
const devices = [
  { id: 1, type: 'pc', label: 'Reception PC', status: 'active', place_id: 1, map_x: 0.2, map_y: 0.3, category: 'main', icon: 'pc', specs: [{ key: 'CPU', value: 'Core i5' }], parents: [], net_type: 'cable', net_via_id: 3 },
  { id: 2, type: 'printer', label: null, status: 'maintenance', place_id: 1, map_x: 0.3, map_y: 0.3, category: 'dependent', icon: 'printer', specs: [], parents: [1] },
  { id: 3, type: 'internet point', label: 'Socket A', status: 'active', place_id: 1, map_x: 0.2, map_y: 0.5, category: 'network', icon: 'internet-point', specs: [], parents: [] },
];
const mapData = (permission = 'edit') => ({
  map: { ...map, permission },
  devices,
  locationDevices: devices.map(({ id, type, label, place_id: placeId, category }) => ({ id, type, label, place_id: placeId, place_name: 'Floor 1', category })),
  components: [{ id: 9, name: 'RAM', kind: 'internal', spec: '8GB', serial_number: null, device_id: 1 }],
  otherMaps: [],
});

function setup({ role = 'admin', permission = 'edit', lang = 'en' } = {}) {
  global.URL.createObjectURL = jest.fn(() => 'blob:map');
  global.URL.revokeObjectURL = jest.fn();
  const calls = [];
  global.fetch = jest.fn((url, options = {}) => {
    const u = String(url);
    const method = (options.method || 'GET').toUpperCase();
    calls.push(`${method} ${u}`);
    if (u.endsWith('/me')) return res({ id: 1, username: role, role, location_id: role === 'admin' ? null : 1 });
    if (u.endsWith('/maps')) return res([{ ...map, permission }]);
    if (u.endsWith('/maps/1/image')) return res(null);
    if (u.endsWith('/maps/1/positions')) return res({ updated: 1 });
    if (u.endsWith('/maps/1')) return res(mapData(permission));
    if (u.includes('/device-types')) return res([{ id: 1, name: 'pc', category: 'main' }, { id: 2, name: 'printer', category: 'dependent' }]);
    return res([]);
  });
  window.localStorage.setItem('lang', lang);
  const utils = render(
    <I18nProvider>
      <AuthProvider>
        <FloorMaps onError={jest.fn()} />
      </AuthProvider>
    </I18nProvider>
  );
  return { ...utils, calls };
}

afterEach(() => window.localStorage.clear());

describe('FloorMaps', () => {
  it('shows the map, its devices as icons and a legend per type', async () => {
    setup();
    await waitFor(() => expect(document.querySelector('.fm-pin[aria-label="Reception PC"]')).toBeInTheDocument());
    expect(document.querySelector('.fm-pin[aria-label="Printer 1"]')).toBeInTheDocument();
    expect(document.querySelectorAll('.fm-pin svg').length).toBe(3);
    expect(screen.getByLabelText('Device types on this map')).toHaveTextContent('Internet point');
  });

  it('opens the details of a main device: specs, internet source, components, dependents', async () => {
    setup();
    const row = (await screen.findAllByRole('button', { name: /Reception PC/ })).find((b) => b.classList.contains('fm-row-btn'));
    fireEvent.click(row);
    const panel = document.querySelector('.fm-side .fm-card');
    await waitFor(() => expect(within(panel).getByText('Core i5')).toBeInTheDocument());
    expect(panel).toHaveTextContent('Cable');
    expect(panel).toHaveTextContent('Socket A');
    expect(panel).toHaveTextContent('RAM');
    expect(panel).toHaveTextContent('Printer 1');
  });

  it('keyboard: Enter selects an icon, arrows move it, Escape clears', async () => {
    const { calls } = setup();
    await screen.findAllByRole('button', { name: /Socket A/ });
    const pin = document.querySelector('.fm-pin[aria-label="Socket A"]');
    fireEvent.keyDown(pin, { key: 'Enter' });
    await waitFor(() => expect(pin).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    await waitFor(() => expect(calls).toContain('PATCH /api/maps/1/positions'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.fm-pin[aria-label="Socket A"]')).toHaveAttribute('aria-pressed', 'false'));
  });

  it('read-only maps hide every write action', async () => {
    setup({ role: 'viewer', permission: 'view' });
    const row = (await screen.findAllByRole('button', { name: /Reception PC/ })).find((b) => b.classList.contains('fm-row-btn'));
    fireEvent.click(row);
    expect(await screen.findAllByText('View only')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: '+ Add device' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add map' })).toBeNull();
  });

  it('renders in Arabic', async () => {
    setup({ lang: 'ar' });
    await waitFor(() => expect(document.querySelector('.fm-pin[aria-label="طابعة 1"]')).toBeInTheDocument());
    expect(screen.getByText('تصدير:')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });
});
