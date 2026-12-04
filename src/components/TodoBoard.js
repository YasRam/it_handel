import React from 'react';
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import TodoColumn from './TodoColumn';
import TodoItem from './TodoItem';
import { COLUMNS } from '../constants';
import { useI18n } from '../i18n';

function TodoBoard({ todos, onMove, onDelete, onDragEnd, isAdmin, isProvider, isViewer }) {
  const canEdit = !isViewer;
  const { t } = useI18n();
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const getTodosByStatus = (status) =>
    todos.filter((todo) => todo.status === status);

  return (
    <DndContext sensors={sensors} onDragEnd={canEdit ? onDragEnd : () => {}}>
      <div className="columns">
        {COLUMNS.map((col, index) => (
          <TodoColumn
            key={col.key}
            id={col.key}
            title={t(`todo.col.${col.key}`)}
            color={col.color}
          >
            <ul className="todo-list">
              {getTodosByStatus(col.key).map((todo) => (
                <TodoItem
                  key={todo.id}
                  todo={todo}
                  onMove={onMove}
                  onDelete={onDelete}
                  columnIndex={index}
                  columns={COLUMNS.map((c) => ({ ...c, title: t(`todo.col.${c.key}`) }))}
                  isAdmin={isAdmin}
                  isProvider={isProvider}
                  isViewer={isViewer}
                />
              ))}
            </ul>
            {getTodosByStatus(col.key).length === 0 && (
              <p className="empty-message">{t('todo.noTasks')}</p>
            )}
          </TodoColumn>
        ))}
      </div>
    </DndContext>
  );
}

export default TodoBoard;
