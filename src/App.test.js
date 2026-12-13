/**
 * Frontend Integration Tests
 * Tests the React app with mocked API (fetch).
 * Verifies UI behavior, user interactions, and integration with API responses.
 * Run with: npm test
 */
import React from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './i18n';
import App from './App';

// Wrapper so App has AuthProvider (useAuth requires it)
function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

// Mock fetch to simulate API responses
const mockTodos = [
  { id: 1, text: 'Existing task', status: 'task' },
  { id: 2, text: 'In progress task', status: 'in_progress' },
  { id: 3, text: 'Completed task', status: 'done' },
];

const mockDeviceTypes = [
  { id: 1, name: 'laptop' },
  { id: 2, name: 'phone' },
];

const mockDevices = [
  { id: 1, type: 'laptop', model: 'MacBook', serial_number: 'SN001', user: 'Alice', status: 'active', location: 'Office', purchase_date: '2024-01-01', notes: '' },
  { id: 2, type: 'phone', model: 'iPhone', serial_number: 'SN002', user: null, status: 'maintenance', location: 'Desk', purchase_date: null, notes: '' },
];

const mockUser = { id: 1, username: 'admin', role: 'admin', location_id: null };

function mockRes(data, ok = true) {
  const str = typeof data === 'string' ? data : JSON.stringify(data);
  return {
    ok,
    text: () => Promise.resolve(str),
    json: () => Promise.resolve(typeof data === 'string' ? JSON.parse(data) : data),
  };
}

function mockFetchSuccess(data) {
  global.fetch = jest.fn((url) => {
    const u = typeof url === 'string' ? url : String(url);
    if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
    if (u.includes('/locations')) return Promise.resolve(mockRes([]));
    return Promise.resolve(mockRes(data));
  });
}

function mockFetchForApp({ todos = [], devices = [], deviceTypes = [] }) {
  global.fetch = jest.fn((url, options = {}) => {
    const u = typeof url === 'string' ? url : String(url);
    const method = (options.method || 'GET').toUpperCase();

    if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
    if (u.includes('/locations')) return Promise.resolve(mockRes([]));
    if (u.includes('/places')) return Promise.resolve(mockRes([{ id: 1, location_id: 1, name: 'Floor 1' }]));
    if (u.includes('/device-types')) {
      if (method === 'GET') return Promise.resolve(mockRes(deviceTypes));
      if (method === 'POST') return Promise.resolve(mockRes({ id: 99, name: JSON.parse(options.body || '{}').name?.toLowerCase() || 'unknown' }));
      if (method === 'DELETE') return Promise.resolve(mockRes(null));
    }
    if (u.includes('/todos')) {
      if (method === 'GET') return Promise.resolve(mockRes(todos));
      if (method === 'POST') return Promise.resolve(mockRes({ id: 99, text: JSON.parse(options.body || '{}').text, status: 'task' }));
      if (method === 'PATCH') return Promise.resolve(mockRes({ ...todos[0], status: JSON.parse(options.body || '{}').status }));
      if (method === 'DELETE') return Promise.resolve(mockRes(null));
    }
    if (u.includes('/decommissioned-devices')) return Promise.resolve(mockRes([]));
    if (u.includes('/devices')) {
      if (u.includes('/decommission') && !u.includes('decommissioned-devices')) return Promise.resolve(mockRes({ ...(devices[0] || {}), status: 'decommissioned' }));
      if (u.includes('/bulk')) return Promise.resolve(mockRes({ created: 1, devices: [{ id: 99, type: 'laptop' }] }));
      if (u.match(/\/devices\/\d+/)) {
        if (method === 'GET') return Promise.resolve(mockRes(devices[0] || {}));
        if (method === 'PUT') return Promise.resolve(mockRes({ id: 1, ...JSON.parse(options.body || '{}') }));
        if (method === 'DELETE') return Promise.resolve(mockRes(null));
      }
      if (u.endsWith('/devices') || /\/devices$/.test(u)) {
        if (method === 'GET') return Promise.resolve(mockRes(devices));
        if (method === 'POST') return Promise.resolve(mockRes({ id: 99, ...JSON.parse(options.body || '{}') }));
      }
    }
    return Promise.resolve(mockRes({ error: 'Not mocked' }, false));
  });
}

function mockFetchFailure() {
  global.fetch = jest.fn((url) => {
    const u = typeof url === 'string' ? url : String(url);
    if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
    return Promise.resolve(mockRes({ error: 'Server error' }, false));
  });
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('Initial load and API integration', () => {
  it('shows loading state while fetching todos', () => {
    global.fetch = jest.fn(() => new Promise(() => {})); // Never resolves
    renderApp();
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('displays todos from API in correct columns', async () => {
    mockFetchSuccess(mockTodos);
    renderApp();

    await waitFor(() => {
      expect(screen.getByText('Existing task')).toBeInTheDocument();
    });

    expect(screen.getByText('Existing task')).toBeInTheDocument();
    expect(screen.getByText('In progress task')).toBeInTheDocument();
    expect(screen.getByText('Completed task')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'To-Do List' })).toBeInTheDocument();
  });

  it('shows empty message when API returns no todos', async () => {
    mockFetchSuccess([]);
    renderApp();

    await waitFor(() => {
      expect(screen.getAllByText('No tasks').length).toBeGreaterThan(0);
    });
  });

  it('shows error message when fetch fails', async () => {
    mockFetchFailure();
    renderApp();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText(/failed|error|server/i)).toBeInTheDocument();
  });
});

describe('Add todo flow', () => {
  it('adds new todo and sends POST to API', async () => {
    global.fetch = jest.fn((url, options = {}) => {
      const u = String(url);
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (u.includes('/todos') && options?.method === 'POST') {
        return Promise.resolve(mockRes({ id: 10, text: 'New task', status: 'task' }));
      }
      return Promise.resolve(mockRes([]));
    });

    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());

    const input = screen.getByPlaceholderText(/what needs to be done/i);
    const addBtn = screen.getByRole('button', { name: /add/i });

    await userEvent.type(input, 'New task');
    await userEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByText('New task')).toBeInTheDocument();
    });
    expect(input).toHaveValue('');
  });

  it('does not add todo when input is empty', async () => {
    const fetchSpy = jest.fn((url, options = {}) => {
      const u = String(url);
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (options?.method === 'POST') throw new Error('Should not be called');
      return Promise.resolve(mockRes([]));
    });
    global.fetch = fetchSpy;

    renderApp();
    await waitFor(() => expect(screen.getByRole('button', { name: /add/i })).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /add/i }));

    expect(fetchSpy).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: 'POST' }));
  });
});

describe('Delete todo flow', () => {
  it('deletes todo when delete button is clicked and sends DELETE to API', async () => {
    const deleteMock = jest.fn(() => Promise.resolve(mockRes(null)));
    global.fetch = jest.fn((url, opts = {}) => {
      const u = String(url);
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (opts?.method === 'DELETE') {
        deleteMock();
        return Promise.resolve(mockRes(null));
      }
      return Promise.resolve(mockRes(mockTodos));
    });

    renderApp();
    await waitFor(() => expect(screen.getByText('Existing task')).toBeInTheDocument());

    const deleteBtn = screen.getByLabelText(/delete "existing task"/i);
    await userEvent.click(deleteBtn);

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalled();
    });
  });
});

describe('Move todo with buttons', () => {
  it('moves todo to next column when right arrow is clicked', async () => {
    const patchMock = jest.fn(() => Promise.resolve(mockRes({ id: 1, text: 'Moveable task', status: 'in_progress' })));
    global.fetch = jest.fn((url, opts = {}) => {
      const u = String(url);
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (opts?.method === 'PATCH') return patchMock();
      return Promise.resolve(mockRes([{ id: 1, text: 'Moveable task', status: 'task' }]));
    });

    renderApp();
    await waitFor(() => expect(screen.getByText('Moveable task')).toBeInTheDocument());

    const moveBtn = screen.getByLabelText(/move to in progress/i);
    await userEvent.click(moveBtn);

    await waitFor(() => {
      expect(patchMock).toHaveBeenCalled();
    });
  });
});

describe('UI structure', () => {
  it('renders To-Do List heading and add form', async () => {
    mockFetchSuccess([]);
    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());

    expect(screen.getByRole('heading', { name: /taskflow|to-do/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add/i })).toBeInTheDocument();
  });

  it('renders all three column headers', async () => {
    mockFetchSuccess([]);
    renderApp();
    await waitFor(() => expect(screen.getByText('Task')).toBeInTheDocument());

    expect(screen.getByText('Task')).toBeInTheDocument();
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});

describe('Tab switching', () => {
  it('switches between To-Do List and Devices tabs', async () => {
    mockFetchForApp({ todos: [], devices: [], deviceTypes: mockDeviceTypes });
    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());

    expect(screen.getByRole('heading', { name: 'To-Do List' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Devices', level: 1 })).toBeInTheDocument());
    expect(screen.getByText('Device Types')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /to-do list/i }));
    expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument();
  });
});

describe('Devices tab integration', () => {
  it('shows loading then device list when switching to Devices tab', async () => {
    mockFetchForApp({ todos: [], devices: mockDevices, deviceTypes: mockDeviceTypes });
    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    await waitFor(() => expect(screen.getByText('Loading devices...')).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText('MacBook').length).toBeGreaterThan(0), { timeout: 2000 });

    expect(screen.getAllByText('MacBook').length).toBeGreaterThan(0);
    expect(screen.getAllByText('iPhone').length).toBeGreaterThan(0);
  });

  it('shows empty message when no devices exist', async () => {
    mockFetchForApp({ todos: [], devices: [], deviceTypes: [] });
    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    await waitFor(() => expect(screen.getByText(/no devices yet|add one above/i)).toBeInTheDocument());
  });

  it('adds new device type and sends POST to API', async () => {
    const createMock = jest.fn(() => Promise.resolve(mockRes({ id: 99, name: 'projector' })));
    global.fetch = jest.fn((url, options = {}) => {
      const method = (options.method || 'GET').toUpperCase();
      const u = String(url);
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (u.includes('/places')) return Promise.resolve(mockRes([{ id: 1, location_id: 1, name: 'Floor 1' }]));
      if (u.includes('/device-types') && method === 'POST') {
        createMock();
        return Promise.resolve(mockRes({ id: 99, name: 'projector' }));
      }
      if (u.includes('/device-types') && method === 'GET') return Promise.resolve(mockRes([{ id: 1, name: 'laptop' }]));
      if (u.includes('/devices') && method === 'GET') return Promise.resolve(mockRes([]));
      if (u.includes('/todos') && method === 'GET') return Promise.resolve(mockRes([]));
      return Promise.resolve(mockRes({ error: 'Not mocked' }, false));
    });

    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /device types/i }));
    await waitFor(() => expect(screen.getByPlaceholderText(/e\.g\. laptop, projector, monitor/i)).toBeInTheDocument());

    const typeInput = screen.getByPlaceholderText(/e\.g\. laptop, projector, monitor/i);
    await userEvent.type(typeInput, 'projector');
    await userEvent.click(screen.getByRole('button', { name: /add device type/i }));

    await waitFor(() => expect(createMock).toHaveBeenCalled());
  });

  it('opens add device form and can add device', async () => {
    let postDevicesCalls = 0;
    mockFetchForApp({
      todos: [],
      devices: [],
      deviceTypes: mockDeviceTypes,
    });
    const origFetch = global.fetch;
    global.fetch = jest.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || 'GET').toUpperCase();
      if (u.includes('/devices') && method === 'POST' && !u.includes('bulk')) {
        postDevicesCalls += 1;
      }
      return origFetch(url, options);
    });

    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /add device/i })).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /\+ add device/i }));
    await waitFor(() => {
      const form = document.querySelector('.device-form');
      expect(form).toBeTruthy();
    });

    const form = document.querySelector('.device-form');
    const typeSelect = within(form).getByLabelText(/^type/i);
    await userEvent.selectOptions(typeSelect, 'laptop');
    await waitFor(() => expect(typeSelect).toHaveValue('laptop'));

    const modelInput = within(form).getByPlaceholderText(/e\.g\. macbook pro/i);
    await userEvent.clear(modelInput);
    await userEvent.type(modelInput, 'Dell XPS');

    const serialInput = within(form).getByPlaceholderText(/serial number/i);
    await userEvent.clear(serialInput);
    await userEvent.type(serialInput, 'SN99');

    const userInput = within(form).getByPlaceholderText(/e\.g\. john doe/i);
    await userEvent.clear(userInput);
    await userEvent.type(userInput, 'Bob');

    fireEvent.submit(form);

    await waitFor(() => expect(postDevicesCalls).toBeGreaterThanOrEqual(1), { timeout: 3000 });
  });

  it('deletes device when delete button clicked', async () => {
    window.confirm = jest.fn(() => true);
    const deleteMock = jest.fn(() => Promise.resolve(mockRes(null)));
    global.fetch = jest.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || 'GET').toUpperCase();
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (u.includes('/places')) return Promise.resolve(mockRes([{ id: 1, location_id: 1, name: 'Floor 1' }]));
      if (u.includes('/todos') && method === 'GET') return Promise.resolve(mockRes([]));
      if (u.includes('/device-types')) return Promise.resolve(mockRes(mockDeviceTypes));
      if (u.includes('/devices') && method === 'GET') return Promise.resolve(mockRes(mockDevices));
      if (u.includes('/devices') && method === 'DELETE') return deleteMock();
      return Promise.resolve(mockRes({ error: 'Not mocked' }, false));
    });

    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    const deleteBtns = await screen.findAllByRole('button', { name: /delete .*\(sn/i }, { timeout: 3000 });
    const deleteBtn = deleteBtns[0];
    await userEvent.click(deleteBtn);

    await waitFor(() => expect(deleteMock).toHaveBeenCalled());
  });

  it('opens decommission form when Decommission button clicked', async () => {
    global.fetch = jest.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || 'GET').toUpperCase();
      if (u.includes('/me')) return Promise.resolve(mockRes(mockUser));
      if (u.includes('/locations')) return Promise.resolve(mockRes([]));
      if (u.includes('/places')) return Promise.resolve(mockRes([{ id: 1, location_id: 1, name: 'Floor 1' }]));
      if (u.includes('/todos') && method === 'GET') return Promise.resolve(mockRes([]));
      if (u.includes('/device-types')) return Promise.resolve(mockRes(mockDeviceTypes));
      if (u.includes('/devices') && method === 'GET') return Promise.resolve(mockRes(mockDevices));
      if (u.includes('/decommission')) return Promise.resolve(mockRes({ ...mockDevices[0], status: 'decommissioned' }));
      return Promise.resolve(mockRes({ error: 'Not mocked' }, false));
    });

    renderApp();
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /devices/i }));
    // Look inside the page content: the side menu also has a "Decommissioned" entry.
    const content = document.querySelector('.todo-container');
    const decommissionBtns = await within(content).findAllByRole('button', { name: /decommission/i }, { timeout: 3000 });
    await userEvent.click(decommissionBtns[0]);

    await waitFor(() => expect(within(content).getByText(/technical condition/i)).toBeInTheDocument());
  });
});

describe('Device card expand/collapse', () => {
  it('renders device cards with expand toggle', async () => {
    const { default: DeviceList } = await import('./components/DeviceList');
    const mockOnEdit = jest.fn();
    const mockOnDelete = jest.fn();
    const mockOnDecommission = jest.fn();

    render(
      <DeviceList
        devices={mockDevices}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        onDecommission={mockOnDecommission}
      />
    );

    const expandBtns = screen.getAllByRole('button', { name: /expand device details/i, hidden: true });
    expect(expandBtns.length).toBe(2);
    expect(expandBtns[0]).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(expandBtns[0]);
    await waitFor(() => {
      const collapsed = screen.getAllByRole('button', { name: /collapse device details/i, hidden: true });
      expect(collapsed.length).toBeGreaterThan(0);
    });
  });
});

describe('Language', () => {
  afterEach(() => window.localStorage.clear());

  it('switches the whole app to Arabic (RTL) and back', async () => {
    mockFetchForApp({ todos: [], devices: [], deviceTypes: [] });
    render(
      <I18nProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </I18nProvider>
    );
    await waitFor(() => expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'العربية' }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute('dir', 'rtl'));
    expect(screen.getByPlaceholderText('ما المطلوب عمله؟')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'خرائط الأدوار' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute('dir', 'ltr'));
    expect(screen.getByPlaceholderText(/what needs to be done/i)).toBeInTheDocument();
  });
});
