import React, { useState, useEffect, useCallback, useRef } from 'react';
import { TodoForm, TodoBoard, ErrorAlert, LoadingState, DeviceManager, DeviceTypesManager, Login, ChangePassword, DecommissionedDevicesList, PendingDecommissionRequests, UsersManager, LocationsManager, ActivityLog, Toast } from './components';
import { useAuth } from './context/AuthContext';
import { useI18n } from './i18n';
import LanguageSwitcher from './components/LanguageSwitcher';
import FloorMaps from './components/floorMaps/FloorMaps';
import Tickets from './components/tickets/Tickets';
import NotificationBell from './components/tickets/NotificationBell';
import { createTodo, fetchTodos, updateTodoStatus, deleteTodo } from './api/todoApi';
import { ticketCounts } from './api/ticketApi';
import { fetchLocations } from './api/locationApi';
import { STATUS } from './constants';
import './App.css';

function App() {
  const { user, loading: authLoading, login, logout, setUser, isAdmin, isProvider, isViewer } = useAuth();
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const { t } = useI18n();
  // A link like /?ticket=12 (from an e-mail) opens that ticket.
  const linkedTicket = useRef(Number(new URLSearchParams(window.location.search).get('ticket')) || null);
  const [activeTab, setActiveTab] = useState(linkedTicket.current ? 'tickets' : 'todos');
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

  return (
    <div className="App">
      <div className={`todo-container${activeTab === 'maps' || activeTab === 'tickets' ? ' is-wide' : ''}`}>
        <div className="app-header-row">
          <h1>{t('app.title')}</h1>
          <div className="user-badge">
            <span className={`name-by-role name-role-${user.role || 'user'}`}>{user.username}</span>
            {user.location?.name && <span className="location-badge">{user.location.name}</span>}
            <NotificationBell onOpenTicket={openTicket} onNew={onNotification} />
            <LanguageSwitcher />
            <button type="button" className="cancel-btn logout-btn" onClick={() => setShowPasswordForm((v) => !v)}>
              {t('account.change')}
            </button>
            <button type="button" className="cancel-btn logout-btn" onClick={logout}>
              {t('app.logout')}
            </button>
          </div>
        </div>
        <ErrorAlert message={error} />
        {showPasswordForm && (
          <ChangePassword
            onDone={(u) => { setUser(u); setShowPasswordForm(false); setToastMessage(t('account.changed')); }}
            onCancel={() => setShowPasswordForm(false)}
          />
        )}

        <nav className="app-tabs" aria-label={t('nav.label')}>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'todos' ? 'active' : ''}`}
            data-tab="todos"
            onClick={() => setActiveTab('todos')}
          >
            {t('nav.todos')}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'tickets' ? 'active' : ''}`}
            data-tab="tickets"
            onClick={() => setActiveTab('tickets')}
          >
            {t('nav.tickets')}
            {ticketBadge > 0 && <span className="tab-badge">{ticketBadge}</span>}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'devices' ? 'active' : ''}`}
            data-tab="devices"
            onClick={() => setActiveTab('devices')}
          >
            {t('nav.devices')}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'maps' ? 'active' : ''}`}
            data-tab="maps"
            onClick={() => setActiveTab('maps')}
          >
            {t('nav.maps')}
          </button>
          {(isAdmin || isProvider) && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'device-types' ? 'active' : ''}`}
            data-tab="device-types"
              onClick={() => setActiveTab('device-types')}
            >
              {t('nav.deviceTypes')}
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'locations' ? 'active' : ''}`}
            data-tab="locations"
            onClick={() => setActiveTab('locations')}
          >
            {t('nav.locations')}
          </button>
          {isAdmin && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`}
            data-tab="users"
              onClick={() => setActiveTab('users')}
            >
              {t('nav.users')}
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'activity' ? 'active' : ''}`}
            data-tab="activity"
              onClick={() => setActiveTab('activity')}
            >
              {t('nav.activity')}
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'decommissioned' ? 'active' : ''}`}
            data-tab="decommissioned"
            onClick={() => setActiveTab('decommissioned')}
          >
            {t('nav.decommissioned')}
          </button>
          {(isAdmin || isProvider) && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'pending-requests' ? 'active' : ''}`}
            data-tab="pending-requests"
              onClick={() => setActiveTab('pending-requests')}
            >
              {t('nav.pending')}
            </button>
          )}
        </nav>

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
            {!isViewer && (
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
              isViewer={isViewer}
            />
          </>
        )}

        {activeTab === 'devices' && (
          <DeviceManager onError={setError} isAdmin={isAdmin} readOnly={isViewer} />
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

        {activeTab === 'pending-requests' && (isAdmin || isProvider) && (
          <PendingDecommissionRequests onError={setError} onApproved={() => setActiveTab('devices')} />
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
