import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { TodoForm, TodoBoard, ErrorAlert, LoadingState, DeviceManager, Login, ChangePassword, Toast } from './components';
import { useAuth } from './context/AuthContext';
import { useI18n } from './i18n';
import LanguageSwitcher from './components/LanguageSwitcher';

import NotificationBell from './components/tickets/NotificationBell';
import NavIcon from './components/NavIcon';
import { pushSupported, pushEnabled, enablePush, disablePush } from './push';
import { createTodo, fetchTodos, updateTodoStatus, deleteTodo } from './api/todoApi';
import { ticketCounts } from './api/ticketApi';
import { fetchLocations } from './api/locationApi';
import { STATUS } from './constants';
import './App.css';

// Sections other than tasks and devices load only when opened, so the first page loads faster.
const FloorMaps = lazy(() => import('./components/floorMaps/FloorMaps'));
const Tickets = lazy(() => import('./components/tickets/Tickets'));
const DeviceTypesManager = lazy(() => import('./components/DeviceTypesManager'));
const DecommissionedDevicesList = lazy(() => import('./components/DecommissionedDevicesList'));
const RequestsPage = lazy(() => import('./components/RequestsPage'));
const UsersManager = lazy(() => import('./components/UsersManager'));
const LocationsManager = lazy(() => import('./components/LocationsManager'));
const ActivityLog = lazy(() => import('./components/ActivityLog'));

function App() {
  const { user, loading: authLoading, login, logout, setUser, isAdmin, isProvider, can } = useAuth();
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const { t, lang } = useI18n();
  // A link like /?ticket=12 (from an e-mail) opens that ticket.
  const linkedTicket = useRef(Number(new URLSearchParams(window.location.search).get('ticket')) || null);
  // A link like /?section=todos (from a notification) opens that section.
  const linkedSection = useRef(new URLSearchParams(window.location.search).get('section'));
  const [activeTab, setActiveTab] = useState(linkedTicket.current ? 'tickets' : (linkedSection.current || 'todos'));

  // Which sections the signed-in user may open (the server enforces the same rules).
  const tabAllowed = useCallback((key) => {
    switch (key) {
      case 'todos': return can('todos.view');
      case 'tickets': return true;
      case 'devices': case 'decommissioned': return can('devices.view');
      case 'device-types': return isAdmin || can('device_types.edit') || can('device_types.create');
      case 'pending-requests': return can('requests.approve') || can('requests.create') || can('requests.view');
      case 'maps': return can('maps.view');
      case 'locations': return can('locations.view');
      case 'users': case 'activity': return isAdmin;
      default: return false;
    }
  }, [can, isAdmin]);
  // Someone who may not open the current section (e.g. a requester on "Tasks") lands on the helpdesk.
  useEffect(() => {
    if (user && !tabAllowed(activeTab)) setActiveTab('tickets');
  }, [user, activeTab, tabAllowed]);
  const [ticketRequest, setTicketRequest] = useState(linkedTicket.current ? { ticketId: linkedTicket.current } : null);
  const [ticketBadge, setTicketBadge] = useState(0);
  const [todos, setTodos] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [todoLocationId, setTodoLocationId] = useState('');
  const [todoLocationFilter, setTodoLocationFilter] = useState('');
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toastMessage, setToastMessage] = useState('');
  const [pushOn, setPushOn] = useState(false);
  useEffect(() => { pushEnabled().then(setPushOn).catch(() => {}); }, []);
  const togglePush = async () => {
    try {
      if (pushOn) { await disablePush(); setPushOn(false); }
      else { await enablePush(lang); setPushOn(true); setToastMessage(t('push.on')); }
    } catch (e) {
      setError(e.message);
    }
  };

  const loadLocations = useCallback(async () => {
    if (!user || user.must_change_password) return;
    try {
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      setError(err.message);
    }
  }, [user]);

  const loadTodos = useCallback(async () => {
    if (!user || user.must_change_password) return;
    try {
      setError(null);
      const data = await fetchTodos(todoLocationFilter || null);
      setTodos(data);
    } catch (err) {
      setError(err.message);
      setTodos([]);
    } finally {
      setLoading(false);
    }
  }, [user, todoLocationFilter]);

  useEffect(() => {
    loadTodos();
  }, [loadTodos]);

  useEffect(() => {
    if (user && (isAdmin || isProvider)) loadLocations();
  }, [user, isAdmin, isProvider, loadLocations]);

  // Provider: default todo location when they have one matching their location
  useEffect(() => {
    if (isProvider && user?.location_id && locations.length > 0) {
      const myLoc = locations.find((l) => l.id === user.location_id);
      if (myLoc && !todoLocationId) setTodoLocationId(String(myLoc.id));
    }
  }, [isProvider, user?.location_id, locations, todoLocationId]);

  // Tickets tab badge: staff see unassigned + overdue, others their open requests.
  const loadTicketBadge = useCallback(async () => {
    try {
      const c = await ticketCounts();
      setTicketBadge(isAdmin || isProvider ? (c.unassigned || 0) + (c.overdue || 0) : (c.open || 0));
    } catch { /* ignore */ }
  }, [isAdmin, isProvider]);
  useEffect(() => {
    if (!user) return undefined;
    loadTicketBadge();
    const timer = setInterval(loadTicketBadge, 30000);
    return () => clearInterval(timer);
  }, [user, loadTicketBadge]);

  const openTicket = useCallback((ticketId) => {
    setTicketRequest({ ticketId });
    setActiveTab('tickets');
  }, []);
  const clearTicketRequest = useCallback(() => {
    setTicketRequest(null);
    if (linkedTicket.current) {
      linkedTicket.current = null;
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);
  const onNotification = useCallback((text) => { setToastMessage(text); loadTicketBadge(); }, [loadTicketBadge]);

  const handleAddTodo = async (e) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    try {
      const locId = todoLocationId ? parseInt(todoLocationId, 10) : (user?.location_id || null);
      const todo = await createTodo(trimmed, locId, 'user');
      setTodos((prev) => [...prev, todo]);
      setInputValue('');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleMoveTodo = async (id, newStatus) => {
    try {
      await updateTodoStatus(id, newStatus);
      setTodos((prev) =>
        prev.map((todo) =>
          todo.id === id ? { ...todo, status: newStatus } : todo
        )
      );
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (!over) return;
    const columnIds = [STATUS.TASK, STATUS.IN_PROGRESS, STATUS.DONE];
    if (columnIds.includes(over.id)) {
      handleMoveTodo(active.id, over.id);
    }
  };

  const handleDeleteTodo = async (id) => {
    try {
      await deleteTodo(id);
      setTodos((prev) => prev.filter((todo) => todo.id !== id));
    } catch (err) {
      setError(err.message);
    }
  };

  if (authLoading) {
    return <LoadingState />;
  }

  if (!user) {
    const handleLogin = async (username, password) => {
      try {
        setError(null);
        await login(username, password);
      } catch (err) {
        setError(err.message || t('login.failed'));
      }
    };
    return (
      <div className="App">
        <Login
          onLogin={handleLogin}
          error={error}
          onClearError={() => setError(null)}
        />
      </div>
    );
  }

  if (user.must_change_password) {
    return (
      <div className="App">
        <ChangePassword forced onDone={setUser} onLogout={logout} />
      </div>
    );
  }

  if (loading) {
    return <LoadingState />;
  }

  // Side menu, grouped: daily work, devices, places, administration.
  const navItems = [
    { key: 'todos', label: t('nav.todos'), icon: 'todos', group: 'work' },
    { key: 'tickets', label: t('nav.tickets'), icon: 'tickets', badge: ticketBadge, group: 'work' },
    { key: 'devices', label: t('nav.devices'), icon: 'devices', group: 'assets' },
    { key: 'device-types', label: t('nav.deviceTypes'), icon: 'types', group: 'assets' },
    { key: 'decommissioned', label: t('nav.decommissioned'), icon: 'archive', group: 'assets' },
    { key: 'pending-requests', label: t('nav.pending'), icon: 'pending', group: 'assets' },
    { key: 'maps', label: t('nav.maps'), icon: 'maps', group: 'places' },
    { key: 'locations', label: t('nav.locations'), icon: 'locations', group: 'places' },
    { key: 'users', label: t('nav.users'), icon: 'users', group: 'admin' },
    { key: 'activity', label: t('nav.activity'), icon: 'activity', group: 'admin' },
  ].filter((i) => tabAllowed(i.key));
  const navGroups = ['work', 'assets', 'places', 'admin']
    .map((g) => ({ key: g, items: navItems.filter((i) => i.group === g) }))
    .filter((g) => g.items.length);
  const current = navItems.find((i) => i.key === activeTab);
  const goTo = (key) => { setActiveTab(key); setMenuOpen(false); };

  return (
    <div className="App app-shell" data-section={activeTab}>
      <aside id="app-sidebar" className={`sidebar${menuOpen ? ' is-open' : ''}`} aria-label={t('nav.label')}>
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true">M</span>
          <span className="brand-name">{t('app.title')}</span>
        </div>
        <nav className="app-tabs side-nav" aria-label={t('nav.label')}>
          {navGroups.map((group) => (
            <div key={group.key} className="nav-group" role="group" aria-labelledby={`nav-group-${group.key}`}>
              <div id={`nav-group-${group.key}`} className="nav-group-title">{t(`nav.group.${group.key}`)}</div>
              {group.items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`tab-btn ${activeTab === item.key ? 'active' : ''}`}
              data-tab={item.key}
              aria-current={activeTab === item.key ? 'page' : undefined}
              onClick={() => goTo(item.key)}
            >
              <span className="nav-chip"><NavIcon name={item.icon} /></span>
              <span className="tab-label">{item.label}</span>
              {item.badge > 0 && <span className="tab-badge">{item.badge}</span>}
            </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className={`name-by-role name-role-${user.role || 'user'}`}>{user.full_name || user.username}</span>
            <span className="sidebar-user-meta">
              {t(`role.${user.role || 'user'}`)}
              {user.location?.name && <> · {user.location.name}</>}
            </span>
          </div>
          <LanguageSwitcher />
          {pushSupported() && (
            <button type="button" className="sidebar-action" aria-pressed={pushOn} onClick={togglePush}>
              {pushOn ? t('push.disable') : t('push.enable')}
            </button>
          )}
          <button type="button" className="sidebar-action" onClick={() => { setShowPasswordForm((v) => !v); setMenuOpen(false); }}>
            {t('account.change')}
          </button>
          <button type="button" className="sidebar-action" data-action="logout" onClick={logout}>
            {t('app.logout')}
          </button>
        </div>
      </aside>
      {menuOpen && <button type="button" className="sidebar-backdrop" aria-label={t('common.close')} onClick={() => setMenuOpen(false)} />}

      <div className="app-main">
        <header className="topbar">
          <button
            type="button"
            className="menu-toggle"
            aria-label={t('nav.menu')}
            aria-expanded={menuOpen}
            aria-controls="app-sidebar"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span aria-hidden="true">☰</span>
          </button>
          {current && <span className="topbar-chip" aria-hidden="true"><NavIcon name={current.icon} /></span>}
          <h1 className="topbar-title">{current?.label || ''}</h1>
          <NotificationBell onOpenTicket={openTicket} onOpenSection={setActiveTab} onNew={onNotification} />
        </header>

      <div className={`todo-container${activeTab === 'maps' || activeTab === 'tickets' ? ' is-wide' : ''}`}>
        <ErrorAlert message={error} />
        {showPasswordForm && (
          <ChangePassword
            onDone={(u) => { setUser(u); setShowPasswordForm(false); setToastMessage(t('account.changed')); }}
            onCancel={() => setShowPasswordForm(false)}
          />
        )}

        <Suspense fallback={<LoadingState />}>
        {activeTab === 'todos' && (
          <>
            <p className="todo-hint">
              {t('todo.ticketsHint')}{' '}
              <button type="button" className="link-btn" onClick={() => setActiveTab('tickets')}>{t('nav.tickets')}</button>
            </p>
            {isAdmin && locations.length > 0 && (
              <div className="todo-location-filter">
                <label>
                  {t('filter.byLocation')}
                  <select value={todoLocationFilter} onChange={(e) => setTodoLocationFilter(e.target.value)}>
                    <option value="">{t('filter.allLocations')}</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {can('todos.create') && (
              <TodoForm
                value={inputValue}
                onChange={setInputValue}
                onSubmit={handleAddTodo}
                locations={isAdmin ? locations : locations.filter((l) => l.id === user?.location_id)}
                selectedLocationId={todoLocationId}
                onLocationChange={setTodoLocationId}
                isAdmin={isAdmin}
                isProvider={isProvider}
              />
            )}
            <TodoBoard
              todos={todos}
              onMove={handleMoveTodo}
              onDelete={handleDeleteTodo}
              onDragEnd={handleDragEnd}
              isAdmin={isAdmin}
              isProvider={isProvider}
              isViewer={!can('todos.edit')}
            />
          </>
        )}

        {activeTab === 'devices' && (
          <DeviceManager onError={setError} isAdmin={isAdmin} readOnly={!can('devices.create') && !can('devices.edit')} />
        )}

        {activeTab === 'maps' && (
          <FloorMaps
            onError={setError}
            onTickets={(device, create) => {
              setTicketRequest(create ? { newFor: device.id } : { deviceId: device.id });
              setActiveTab('tickets');
            }}
          />
        )}

        {activeTab === 'tickets' && (
          <Tickets
            onError={setError}
            request={ticketRequest}
            onRequestHandled={clearTicketRequest}
            onChanged={loadTicketBadge}
          />
        )}

        {activeTab === 'activity' && isAdmin && (
          <ActivityLog onError={setError} isAdmin={isAdmin} />
        )}

        {activeTab === 'decommissioned' && (
          <DecommissionedDevicesList onError={setError} isAdmin={isAdmin} />
        )}

        {activeTab === 'pending-requests' && (
          <RequestsPage onError={setError} />
        )}

        {activeTab === 'device-types' && (isAdmin || isProvider) && (
          <div className="device-types-page">
            <DeviceTypesManager onError={setError} />
          </div>
        )}

        {activeTab === 'locations' && (
          <div className="locations-page">
            <LocationsManager onError={setError} />
          </div>
        )}

        {activeTab === 'users' && isAdmin && (
          <div className="users-page">
            <UsersManager onError={setError} />
          </div>
        )}
        </Suspense>
      </div>
      </div>
      <Toast
        message={toastMessage}
        visible={!!toastMessage}
        onDismiss={() => setToastMessage('')}
      />
    </div>
  );
}

export default App;
