import React from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useI18n } from '../i18n';

function TodoItem({ todo, onMove, onDelete, columnIndex, columns, isAdmin, isProvider, isViewer }) {
  const canEdit = !isViewer;
  const { t, lang } = useI18n();
  const locale = lang === 'ar' ? 'ar-EG' : undefined;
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
      return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
    }
    const today = new Date();
    return today.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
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
                {` ${t('todo.by')} `}
                <span className={`name-by-role name-role-${todo.created_by_role || 'user'}`}>{todo.created_by_name}</span>
              </small>
            )}
          </span>
        )}
        <span className="todo-times">
          {duration && <small title={t('todo.duration')}>⏱ {duration}</small>}
          {lastDate && <small title={todo.completed_at ? t('todo.completed') : t('todo.active')}>{todo.completed_at ? '✓' : '◉'} {lastDate}</small>}
        </span>
      </div>
      {canEdit && (
        <div className="todo-actions" onClick={(e) => e.stopPropagation()}>
          {columnIndex > 0 && (
            <button
              type="button"
              onClick={() => onMove(todo.id, columns[columnIndex - 1].key)}
              className="todo-move is-back"
              title={t('todo.moveTo', { name: columns[columnIndex - 1].title })}
              aria-label={t('todo.moveTo', { name: columns[columnIndex - 1].title })}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <span>{columns[columnIndex - 1].title}</span>
            </button>
          )}
          {columnIndex < columns.length - 1 && (
            <button
              type="button"
              onClick={() => onMove(todo.id, columns[columnIndex + 1].key)}
              className="todo-move is-next"
              title={t('todo.moveTo', { name: columns[columnIndex + 1].title })}
              aria-label={t('todo.moveTo', { name: columns[columnIndex + 1].title })}
            >
              <span>{columns[columnIndex + 1].title}</span>
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(todo.id)}
            className="delete-btn"
            aria-label={t('todo.delete', { name: todo.text })}
          >
            ×
          </button>
        </div>
      )}
    </li>
  );
}

export default TodoItem;
