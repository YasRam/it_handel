import React, { useState, useEffect, useCallback } from 'react';
import { TodoForm, TodoBoard, ErrorAlert, LoadingState, DeviceManager, DeviceTypesManager, Login, DecommissionedDevicesList, PendingDecommissionRequests, UsersManager, LocationsManager, ActivityLog, Toast } from './components';
import { useAuth } from './context/AuthContext';
import FloorMaps from './components/floorMaps/FloorMaps';
import { createTodo, fetchTodos, updateTodoStatus, deleteTodo, fetchMyRequestTasks, fetchPendingRequestCount } from './api/todoApi';
import { fetchLocations } from './api/locationApi';
import { STATUS } from './constants';
import './App.css';

function App() {
  const { user, loading: authLoading, login, logout, isAdmin, isProvider, isViewer } = useAuth();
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
        const byId = Object.fromEntries((tasks || []).map((t) => [t.id, t]));
        for (const t of tasks || []) {
          const prev = prevMap[t.id];
          if (prev && prev.status !== t.status) {
            const msg = t.status === 'done'
              ? `Request task "${t.text}" is done ✓`
              : `Request task "${t.text}" — ${t.status.replace('_', ' ')}`;
            setToastMessage(msg);
          }
        }
        prevMap = { ...byId };
      } catch { /* ignore */ }
    };
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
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
        setError(err.message || 'Login failed');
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
          <h1>TaskFlow</h1>
          <div className="user-badge">
            <span className={`name-by-role name-role-${user.role || 'user'}`}>{user.username}</span>
            {user.location?.name && <span className="location-badge">{user.location.name}</span>}
            <button type="button" className="cancel-btn logout-btn" onClick={logout}>
              Logout
            </button>
          </div>
        </div>
        <ErrorAlert message={error} />

        <nav className="app-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'todos' ? 'active' : ''}`}
            onClick={() => setActiveTab('todos')}
          >
            To-Do List
            {(isAdmin || isProvider) && pendingRequestCount > 0 && (
              <span className="tab-badge">{pendingRequestCount}</span>
            )}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'devices' ? 'active' : ''}`}
            onClick={() => setActiveTab('devices')}
          >
            Devices
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'maps' ? 'active' : ''}`}
            onClick={() => setActiveTab('maps')}
          >
            Floor Maps
          </button>
          {(isAdmin || isProvider) && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'device-types' ? 'active' : ''}`}
              onClick={() => setActiveTab('device-types')}
            >
              Device Types
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'locations' ? 'active' : ''}`}
            onClick={() => setActiveTab('locations')}
          >
            Locations
          </button>
          {isAdmin && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`}
              onClick={() => setActiveTab('users')}
            >
              Users
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'activity' ? 'active' : ''}`}
              onClick={() => setActiveTab('activity')}
            >
              Activity
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'decommissioned' ? 'active' : ''}`}
            onClick={() => setActiveTab('decommissioned')}
          >
            Decommissioned
          </button>
          {(isAdmin || isProvider) && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'pending-requests' ? 'active' : ''}`}
              onClick={() => setActiveTab('pending-requests')}
            >
              Pending Requests
            </button>
          )}
        </nav>

        {activeTab === 'todos' && (
          <>
            {(isAdmin || isProvider) && (
              <div className="todo-legend">
                <span className="legend-item legend-request">User requests</span>
                <span className="legend-item legend-user">User tasks</span>
              </div>
            )}
            {isAdmin && locations.length > 0 && (
              <div className="todo-location-filter">
                <label>
                  Filter by location
                  <select value={todoLocationFilter} onChange={(e) => setTodoLocationFilter(e.target.value)}>
                    <option value="">All locations</option>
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
