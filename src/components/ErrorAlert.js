import React from 'react';

function ErrorAlert({ message }) {
  if (!message) return null;
  const isNetworkError = /^(Failed to fetch|Network request failed|Connection refused|Server returned HTML)/i.test(message)
    || /net::err_|connection refused/i.test(message);
  const hint = isNetworkError ? ' — Make sure the server is running (npm start in server folder)' : '';

  return (
    <p className="error-message" role="alert">
      {message}{hint}
    </p>
  );
}

export default ErrorAlert;
