# Todo App

A full-stack todo app with drag-and-drop, built with React and Node.js.

## Setup

### 1. Install dependencies

```bash
# Frontend (root)
npm install

# Backend (server)
cd server
npm install
```

### 2. Run the app

**Terminal 1 – Backend (port 3001):**
```bash
cd server
npm start
```

**Terminal 2 – Frontend (port 3000):**
```bash
npm start
```

Open http://localhost:3000 in your browser.

## Tech Stack

- **Frontend:** React, @dnd-kit (drag and drop)
- **Backend:** Express.js
- **Database:** SQLite (better-sqlite3), stored in `server/todos.db`
