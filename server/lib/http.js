/** Error with an HTTP status that the error handler returns to the client as-is. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

const badRequest = (msg) => new HttpError(400, msg);
const forbidden = (msg = 'Access denied') => new HttpError(403, msg);
const notFound = (msg = 'Not found') => new HttpError(404, msg);

/** Wraps a (possibly async) handler so thrown errors reach the error middleware. */
const wrap = (fn) => (req, res, next) => {
  try {
    const result = fn(req, res, next);
    if (result && typeof result.catch === 'function') result.catch(next);
  } catch (err) {
    next(err);
  }
};

/** Parses a positive integer id; returns null when missing/invalid. */
function toId(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Like toId but throws 400 when a value was given and is invalid. */
function optionalId(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const id = toId(value);
  if (!id) throw badRequest(`Invalid ${field}`);
  return id;
}

/** Trims a string field; returns null when empty. Throws 400 if longer than max. */
function cleanText(value, field, max = 500) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (s.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return s;
}

module.exports = { HttpError, badRequest, forbidden, notFound, wrap, toId, optionalId, cleanText };
