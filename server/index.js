const config = require('./config');
const app = require('./app');

const db = require('./db');

db.ready.then(() => {
  require('./lib/ticketJobs').startTicketJobs();
  app.listen(config.port, () => {
    console.log(`Server running at http://localhost:${config.port} (${config.env}, database: ${db.kind})`);
  });
}).catch(() => process.exit(1));
