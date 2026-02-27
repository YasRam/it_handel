import React from 'react';
import { useDroppable } from '@dnd-kit/core';

function TodoColumn({ id, title, color, children }) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      className={`column ${isOver ? 'drag-over' : ''}`}
    >
      <h2 className="column-title" style={{ borderColor: color }}>
        {title}
      </h2>
      {children}
    </div>
  );
}

export default TodoColumn;
