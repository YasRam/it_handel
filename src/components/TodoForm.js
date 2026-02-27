import React from 'react';

function TodoForm({ value, onChange, onSubmit, locations = [], selectedLocationId, onLocationChange, taskType, onTaskTypeChange, isAdmin, isProvider }) {
  return (
    <form onSubmit={onSubmit} className="todo-form">
      {!isAdmin && !isProvider && (
        <select
          value={taskType || 'user'}
          onChange={(e) => onTaskTypeChange?.(e.target.value)}
          className="todo-type-select"
          aria-label="Task type"
        >
          <option value="user">My task (location)</option>
          <option value="request">Request to manager</option>
        </select>
      )}
      {(isAdmin || isProvider) && locations.length > 0 && (
        <select
          value={selectedLocationId || ''}
          onChange={(e) => onLocationChange?.(e.target.value || null)}
          className="todo-location-select"
          aria-label="Location for todo"
        >
          <option value="">Select location</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
      )}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="What needs to be done?"
        aria-label="New todo"
      />
      <button type="submit" className="add-btn">
        Add
      </button>
    </form>
  );
}

export default TodoForm;
