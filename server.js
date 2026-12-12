const express = require('express');
const http = require('http');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { WebSocketServer } = require('ws');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret-in-production';
const STATUSES = ['todo', 'in-progress', 'done'];
const PRIORITIES = ['low', 'medium', 'high'];

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- helpers ---------- */
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });
const signToken = (u) => jwt.sign({ id: u.id, role: u.role }, JWT_SECRET, { expiresIn: '7d' });
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const validDate = (v) => v === '' || v === null || v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v);

function taskView(t) {
  const owner = db.data.users.find((u) => u.id === t.userId);
  return { ...t, ownerName: owner ? owner.name : 'Unknown' };
}

/* ---------- auth middleware (authentication) ---------- */
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.data.users.find((u) => u.id === payload.id);
    if (!user) return res.status(401).json({ error: 'User no longer exists' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/* ---------- auth routes ---------- */
app.post('/api/auth/register', (req, res) => {
  const name = clean(req.body.name, 60);
  const email = clean(req.body.email, 120).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email is required' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (db.data.users.some((u) => u.email === email)) return res.status(409).json({ error: 'Email already registered' });

  const user = {
    id: db.nextId('user'),
    name,
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    // first registered user becomes admin (authorization demo)
    role: db.data.users.length === 0 ? 'admin' : 'user',
    createdAt: new Date().toISOString()
  };
  db.data.users.push(user);
  db.save();
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = db.data.users.find((u) => u.email === email);
  if (!user || !bcrypt.compareSync(password, user.passwordHash))
    return res.status(401).json({ error: 'Invalid email or password' });
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

/* ---------- task routes (CRUD + authorization) ---------- */
const canAccess = (user, task) => user.role === 'admin' || task.userId === user.id;

app.get('/api/tasks', auth, (req, res) => {
  const all = req.user.role === 'admin' && req.query.scope === 'all';
  const list = db.data.tasks
    .filter((t) => (all ? true : t.userId === req.user.id))
    .sort((a, b) => b.id - a.id)
    .map(taskView);
  res.json({ tasks: list });
});

app.post('/api/tasks', auth, (req, res) => {
  const title = clean(req.body.title, 120);
  const description = clean(req.body.description, 1000);
  const status = req.body.status || 'todo';
  const priority = req.body.priority || 'medium';
  const dueDate = req.body.dueDate || '';
  if (!title) return res.status(400).json({ error: 'Title is required' });
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });
  if (!validDate(dueDate)) return res.status(400).json({ error: 'Invalid due date' });

  const now = new Date().toISOString();
  const task = { id: db.nextId('task'), userId: req.user.id, title, description, status, priority, dueDate, createdAt: now, updatedAt: now };
  db.data.tasks.push(task);
  db.save();
  broadcast({ type: 'task:created', task: taskView(task) }, task);
  res.status(201).json({ task: taskView(task) });
});

app.put('/api/tasks/:id', auth, (req, res) => {
  const task = db.data.tasks.find((t) => t.id === Number(req.params.id));
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (!canAccess(req.user, task)) return res.status(403).json({ error: 'Forbidden' });

  const b = req.body;
  if (b.title !== undefined) {
    const t = clean(b.title, 120);
    if (!t) return res.status(400).json({ error: 'Title cannot be empty' });
    task.title = t;
  }
  if (b.description !== undefined) task.description = clean(b.description, 1000);
  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Invalid status' });
    task.status = b.status;
  }
  if (b.priority !== undefined) {
    if (!PRIORITIES.includes(b.priority)) return res.status(400).json({ error: 'Invalid priority' });
    task.priority = b.priority;
  }
  if (b.dueDate !== undefined) {
    if (!validDate(b.dueDate)) return res.status(400).json({ error: 'Invalid due date' });
    task.dueDate = b.dueDate || '';
  }
  task.updatedAt = new Date().toISOString();
  db.save();
  broadcast({ type: 'task:updated', task: taskView(task) }, task);
  res.json({ task: taskView(task) });
});

app.delete('/api/tasks/:id', auth, (req, res) => {
  const idx = db.data.tasks.findIndex((t) => t.id === Number(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });
  const task = db.data.tasks[idx];
  if (!canAccess(req.user, task)) return res.status(403).json({ error: 'Forbidden' });
  db.data.tasks.splice(idx, 1);
  db.save();
  broadcast({ type: 'task:deleted', id: task.id }, task);
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

/* ---------- WebSocket real-time updates ---------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const payload = jwt.verify(url.searchParams.get('token') || '', JWT_SECRET);
    ws.userId = payload.id;
    ws.role = payload.role;
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
  } catch {
    ws.close(4401, 'Unauthorized');
  }
});

function broadcast(message, task) {
  const data = JSON.stringify(message);
  wss.clients.forEach((c) => {
    if (c.readyState !== 1) return;
    // owner's devices + admins receive the event
    if (c.userId === task.userId || c.role === 'admin') c.send(data);
  });
}

setInterval(() => {
  wss.clients.forEach((c) => {
    if (c.isAlive === false) return c.terminate();
    c.isAlive = false;
    c.ping();
  });
}, 30000);

server.listen(PORT, () => console.log(`Task Manager running at http://localhost:${PORT}`));
