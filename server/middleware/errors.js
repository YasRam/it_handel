function notFoundHandler(req, res) {
  res.status(404).json({ error: 'Not found' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }
  if (err.expose && err.status) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err.code === '23505') { // Postgres unique_violation
    return res.status(400).json({ error: 'Duplicate value' });
  }
  // Unknown error: log details on the server, return a generic message to the client.
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
}

module.exports = { notFoundHandler, errorHandler };
