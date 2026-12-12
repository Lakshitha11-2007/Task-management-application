# TaskFlow – Task Management Application

Full-stack task management web app.

## Features
- **User authentication & authorization** – register/login with hashed passwords (bcrypt) and JWT tokens.
  The first registered user becomes `admin` (can view/edit/delete every user's tasks); others are `user` (own tasks only).
- **CRUD operations for tasks** – create, read, update, delete; status (To Do / In Progress / Done), priority, due date.
- **Real-time updates** – WebSockets (`ws`). Open the app on two devices/tabs and changes appear instantly.
- **Responsive design** – works on mobile and desktop. Search + filters + stats dashboard.

## Tech stack
Node.js, Express, JWT, bcryptjs, ws, vanilla HTML/CSS/JS, JSON-file storage (no native build tools needed).

## Run
```bash
npm install
npm start
# open http://localhost:3000
```
Optional env vars: `PORT` (default 3000), `JWT_SECRET` (set a strong value in production).

## API
| Method | Endpoint | Description |
|---|---|---|
| POST | /api/auth/register | Create account `{name,email,password}` |
| POST | /api/auth/login | Login `{email,password}` |
| GET | /api/auth/me | Current user |
| GET | /api/tasks | List tasks (`?scope=all` for admin) |
| POST | /api/tasks | Create task |
| PUT | /api/tasks/:id | Update task |
| DELETE | /api/tasks/:id | Delete task |

WebSocket: `ws://host/ws?token=<JWT>` → events `task:created`, `task:updated`, `task:deleted`.

## Project structure
```
server.js   Express API + WebSocket server
db.js       JSON file database helper
public/     Frontend (index.html, style.css, app.js)
data/       db.json is created here automatically
```
