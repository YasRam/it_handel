// Vercel entry point: the whole Express API runs as one Vercel Function.
// vercel.json sends every /api/* request here; the React build is served as static files.
module.exports = require('../server/app');
