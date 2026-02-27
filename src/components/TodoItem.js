import React from 'react';
import { useDraggable } from '@dnd-kit/core';

function TodoItem({ todo, onMove, onDelete, columnIndex, columns, isAdmin, isProvider, isViewer }) {
  const canEdit = !isViewer;
  const showLegend = isAdmin || isProvider;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: todo.id,
    data: { todo },
    disabled: !canEdit,
  });

  const typeClass = showLegend
    ? (todo.type === 'request' ? 'todo-request' : 'todo-user')
    : '';

  const formatDuration = (todo) => {
    const startMs = (todo.started_at ? new Date(todo.started_at) : todo.created_at ? new Date(todo.created_at) : null)?.getTime();
    const endMs = todo.completed_at ? new Date(todo.completed_at).getTime() : Date.now();
    if (!startMs || startMs > endMs) return null;
    if (todo.status === 'task' && !todo.started_at) return '—';
    const ms = endMs - startMs;
    const mins = Math.floor(ms / 60000);
    const hours = Math.floor(mins / 60);
    const days = Math.floor(hours / 24);
    if (days > 0) return `${days}d`;
    if (hours > 0) return `${hours}h`;
    if (mins > 0) return `${mins}m`;
    return '<1m';
  };

  const formatLastDate = (todo) => {
    if (todo.completed_at) {
      const d = new Date(todo.completed_at);
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }
    const today = new Date();
    return today.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const duration = formatDuration(todo);
  const lastDate = formatLastDate(todo);

  return (
    <li
      ref={setNodeRef}
      className={`todo-item ${typeClass} ${isDragging ? 'dragging' : ''}`}
      {...(canEdit ? { ...attributes, ...listeners } : {})}
    >
      <div className="todo-item-content">
        <span className="todo-text">{todo.text}</span>
        {(todo.location_name || todo.created_by_name) && (
          <span className="todo-meta">
            {todo.location_name && <small className="todo-location">{todo.location_name}</small>}
            {todo.created_by_name && (
              <small>
                {' by '}
                <span className={`name-by-role name-role-${todo.created_by_role || 'user'}`}>{todo.created_by_name}</span>
              </small>
            )}
          </span>
        )}
        <span className="todo-times">
          {duration && <small title="Duration">⏱ {duration}</small>}
          {lastDate && <small title={todo.completed_at ? 'Completed' : 'Active'}>{todo.completed_at ? '✓' : '◉'} {lastDate}</small>}
        </span>
      </div>
      {canEdit && (
        <div className="todo-actions" onClick={(e) => e.stopPropagation()}>
          {columnIndex > 0 && (
            <button
              type="button"
              onClick={() => onMove(todo.id, columns[columnIndex - 1].key)}
              className="move-btn"
              aria-label={`Move to ${columns[columnIndex - 1].title}`}
            >
              ←
            </button>
          )}
          {columnIndex < columns.length - 1 && (
            <button
              type="button"
              onClick={() => onMove(todo.id, columns[columnIndex + 1].key)}
              className="move-btn"
              aria-label={`Move to ${columns[columnIndex + 1].title}`}
            >
              →
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(todo.id)}
            className="delete-btn"
            aria-label={`Delete "${todo.text}"`}
          >
            ×
          </button>
        </div>
      )}
    </li>
  );
}

export default TodoItem;
