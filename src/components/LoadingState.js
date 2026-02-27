import React from 'react';

function LoadingState() {
  return (
    <div className="App">
      <div className="todo-container loading-state">
        <div className="loading-spinner" />
        <p className="loading-text">Loading...</p>
      </div>
    </div>
  );
}

export default LoadingState;
