import React, { useState, useEffect, useCallback, useRef } from 'react';
import { TodoForm, TodoBoard, ErrorAlert, LoadingState, DeviceManager, DeviceTypesManager, Login, DecommissionedDevicesList, PendingDecommissionRequests, UsersManager, LocationsManager, ActivityLog, Toast } from './components';
import { useAuth } from './context/AuthContext';
import { useI18n } from './i18n';
import LanguageSwitcher from './components/LanguageSwitcher';
import FloorMaps from './components/floorMaps/FloorMaps';
import { createTodo, fetchTodos, updateTodoStatus, deleteTodo, fetchMyRequestTasks, fetchPendingRequestCount } from './api/todoApi';
import { fetchLocations } from './api/locationApi';
import { STATUS } from './constants';
import './App.css';

function App() {
  const { user, loading: authLoading, login, logout, isAdmin, isProvider, isViewer } = useAuth();
  const { t } = useI18n();
  // Latest translator for the polling effect below, without restarting it on language change.
  const tRef = useRef(t);
  tRef.current = t;
  const [activeTab, setActiveTab] = useState('todos');
  const [todos, setTodos] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [todoLocationId, setTodoLocationId] = useState('');
  const [todoLocationFilter, setTodoLocationFilter] = useState('');
  const [todoTaskType, setTodoTaskType] = useState('user');
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toastMessage, setToastMessage] = useState('');
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  const loadLocations = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchLocations();
      setLocations(data);
    } catch (err) {
      setError(err.message);
    }
  }, [user]);

  const loadTodos = useCallback(async () => {
    if (!user) return;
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

  // Provider: poll pending request count for badge
  useEffect(() => {
    if (!user || (!isAdmin && !isProvider)) return;
    const load = async () => {
      try {
        const { count } = await fetchPendingRequestCount();
        setPendingRequestCount(count || 0);
      } catch { /* ignore */ }
    };
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [user, isAdmin, isProvider]);

  // User: poll my request tasks, show toast when status changes
  useEffect(() => {
    if (!user || user.role !== 'user') return;
    let prevMap = {};
    const load = async () => {
      try {
        const tasks = await fetchMyRequestTasks();
        const byId = Object.fromEntries((tasks || []).map((task) => [task.id, task]));
        const tr = tRef.current;
        for (const task of tasks || []) {
          const prev = prevMap[task.id];
          if (prev && prev.status !== task.status) {
            const msg = task.status === 'done'
              ? tr('todo.requestDone', { name: task.text })
              : tr('todo.requestStatus', { name: task.text, status: tr(`todo.col.${task.status}`) });
            setToastMessage(msg);
          }
        }
        prevMap = { ...byId };
      } catch { /* ignore */ }
    };
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [user]);

  const handleAddTodo = async (e) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    try {
      const locId = todoLocationId ? parseInt(todoLocationId, 10) : (user?.location_id || null);
      const taskType = isAdmin ? 'user' : (isProvider ? 'user' : todoTaskType);
      const todo = await createTodo(trimmed, locId, taskType);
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

  if (loading) {
    return <LoadingState />;
  }

  return (
    <div className="App">
      <div className={`todo-container${activeTab === 'maps' ? ' is-wide' : ''}`}>
        <div className="app-header-row">
          <h1>{t('app.title')}</h1>
          <div className="user-badge">
            <span className={`name-by-role name-role-${user.role || 'user'}`}>{user.username}</span>
            {user.location?.name && <span className="location-badge">{user.location.name}</span>}
            <LanguageSwitcher />
            <button type="button" className="cancel-btn logout-btn" onClick={logout}>
              {t('app.logout')}
            </button>
          </div>
        </div>
        <ErrorAlert message={error} />

        <nav className="app-tabs" aria-label={t('nav.label')}>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'todos' ? 'active' : ''}`}
            data-tab="todos"
            onClick={() => setActiveTab('todos')}
          >
            {t('nav.todos')}
            {(isAdmin || isProvider) && pendingRequestCount > 0 && (
              <span className="tab-badge">{pendingRequestCount}</span>
            )}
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
            {(isAdmin || isProvider) && (
              <div className="todo-legend">
                <span className="legend-item legend-request">{t('todo.legendRequests')}</span>
                <span className="legend-item legend-user">{t('todo.legendTasks')}</span>
              </div>
            )}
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
                taskType={todoTaskType}
                onTaskTypeChange={setTodoTaskType}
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
          <FloorMaps onError={setError} />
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
