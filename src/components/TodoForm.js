import React from 'react';
import { useI18n } from '../i18n';

function TodoForm({ value, onChange, onSubmit, locations = [], selectedLocationId, onLocationChange, taskType, onTaskTypeChange, isAdmin, isProvider }) {
  const { t } = useI18n();
  return (
    <form onSubmit={onSubmit} className="todo-form">
      {!isAdmin && !isProvider && (
        <select
          value={taskType || 'user'}
          onChange={(e) => onTaskTypeChange?.(e.target.value)}
          className="todo-type-select"
          aria-label={t('todo.taskType')}
        >
          <option value="user">{t('todo.myTask')}</option>
          <option value="request">{t('todo.request')}</option>
        </select>
      )}
      {(isAdmin || isProvider) && locations.length > 0 && (
        <select
          value={selectedLocationId || ''}
          onChange={(e) => onLocationChange?.(e.target.value || null)}
          className="todo-location-select"
          aria-label={t('todo.locationFor')}
        >
          <option value="">{t('common.selectLocation')}</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
      )}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('todo.placeholder')}
        aria-label={t('todo.new')}
      />
      <button type="submit" className="add-btn">
        {t('common.add')}
      </button>
    </form>
  );
}

export default TodoForm;
