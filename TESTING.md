# Integration Testing Guide

This document describes the integration tests for the todo app and what each test verifies.

---

## Backend API Tests (`server/tests/api.test.js`)

**Run:** `cd server; npm test` (PowerShell) or `cd server && npm test` (cmd/bash)

On Windows PowerShell, set `NODE_ENV=test` first: `$env:NODE_ENV='test'; cd server; npm test`

Uses **supertest** and **Node's built-in test runner** to test the Express API with a real in-memory SQLite database. Tests hit actual HTTP endpoints and verify database changes.

### What's tested

| Test | What it verifies |
|------|------------------|
| **GET /api/todos** | |
| `returns empty array when no todos exist` | API returns 200 and `[]` when database has no todos |
| `returns all todos after creating them` | API returns all todos with correct `id`, `text`, and `status` |
| **POST /api/todos** | |
| `creates a new todo with status "task"` | POST creates todo, returns 201 and new todo with default status |
| `trims whitespace from text` | Leading/trailing spaces are removed before saving |
| `returns 400 when text is empty` | Empty or whitespace-only text is rejected |
| `returns 400 when text is missing` | Request body without `text` is rejected |
| **PATCH /api/todos/:id** | |
| `updates todo status to in_progress` | Status can be moved from task → in_progress |
| `updates todo status to done` | Status can be moved to done |
| `returns 400 for invalid status` | Only `task`, `in_progress`, `done` are accepted |
| `returns 404 when todo does not exist` | Non-existent ID returns 404 |
| **DELETE /api/todos/:id** | |
| `deletes an existing todo` | Todo is removed from database, returns 204 |
| `returns 404 when todo does not exist` | Deleting non-existent ID returns 404 |

---

## Frontend Integration Tests (`src/App.test.js`)

**Run:** `npm test` (or `npm test -- --watchAll=false` for a single run)

Uses **React Testing Library** and ** Jest** with **mocked `fetch`** to test the React UI without a real backend. Verifies user flows, API calls, and error handling.

### What's tested

| Test | What it verifies |
|------|------------------|
| **Initial load and API integration** | |
| `shows loading state while fetching todos` | "Loading..." is shown until API responds |
| `displays todos from API in correct columns` | Todos from API appear in Task, In Progress, Done columns |
| `shows empty message when API returns no todos` | "No tasks" appears in each column when empty |
| `shows error message when fetch fails` | Error alert is shown when API request fails |
| **Add todo flow** | |
| `adds new todo and sends POST to API` | Typing and clicking Add sends POST, todo appears, input clears |
| `does not add todo when input is empty` | Clicking Add with empty input does not call API |
| **Delete todo flow** | |
| `deletes todo when delete button is clicked and sends DELETE to API` | Delete button triggers DELETE request |
| **Move todo with buttons** | |
| `moves todo to next column when right arrow is clicked` | → button triggers PATCH to update status |
| **UI structure** | |
| `renders To-Do List heading and add form` | Main heading, input, and Add button are present |
| `renders all three column headers` | Task, In Progress, Done columns render |

---

## Running all tests

**PowerShell (Windows):**
```powershell
cd server
$env:NODE_ENV='test'
npm test
```

**cmd or Git Bash:**
```bash
cd server
set NODE_ENV=test   # cmd only
npm test
```

**Frontend:** `npm test -- --watchAll=false`
