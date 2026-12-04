import React, { useState } from 'react';

function Login({ onLogin, error, onClearError }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    onClearError?.();
    await onLogin(username, password);
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <h1>To-Do & Devices</h1>
        <p className="login-subtitle">Sign in to continue</p>

        {error && (
          <div className="device-types-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="login-form">
          <label>
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin or user"
              autoComplete="username"
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" className="add-btn">
            Sign In
          </button>
        </form>

        {process.env.NODE_ENV === 'development' && (
          <p className="login-hint">Demo: admin/admin123 or user/user123</p>
        )}
      </div>
    </div>
  );
}

export default Login;
