(() => {
  const $ = (id) => document.getElementById(id);
  const state = { token: localStorage.getItem('tm_token'), user: null, tasks: [], editingId: null, mode: 'login', ws: null, retry: 0 };

  /* ---------- API helper ---------- */
  async function api(path, method = 'GET', body) {
    const res = await fetch('/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && state.token && !path.startsWith('/auth/')) { logout(); throw new Error('Session expired. Please login again.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2500); }

  /* ---------- auth ---------- */
  function setMode(mode) {
    state.mode = mode;
    $('tabLogin').classList.toggle('active', mode === 'login');
    $('tabRegister').classList.toggle('active', mode === 'register');
    $('nameWrap').classList.toggle('hidden', mode === 'login');
    $('authSubmit').textContent = mode === 'login' ? 'Login' : 'Create account';
    $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    $('authError').textContent = '';
  }
  $('tabLogin').onclick = () => setMode('login');
  $('tabRegister').onclick = () => setMode('register');

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('authError').textContent = '';
    const payload = { email: $('email').value, password: $('password').value };
    if (state.mode === 'register') payload.name = $('name').value;
    try {
      const data = await api('/auth/' + state.mode, 'POST', payload);
      state.token = data.token; state.user = data.user;
      localStorage.setItem('tm_token', data.token);
      $('authForm').reset();
      await showApp();
    } catch (err) { $('authError').textContent = err.message; }
  });

  function logout() {
    state.token = null; state.user = null; state.tasks = [];
    localStorage.removeItem('tm_token');
    if (state.ws) { state.ws.onclose = null; state.ws.close(); state.ws = null; }
    $('appView').classList.add('hidden');
    $('authView').classList.remove('hidden');
  }
  $('logoutBtn').onclick = logout;

  /* ---------- real-time (WebSocket) ---------- */
  function connectWS() {
    if (!state.token) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(state.token)}`);
    state.ws = ws;
    ws.onopen = () => { state.retry = 0; $('liveDot').classList.remove('off'); };
    ws.onclose = () => {
      $('liveDot').classList.add('off');
      if (!state.token) return;
      setTimeout(connectWS, Math.min(10000, 1000 * 2 ** state.retry++));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const showAll = $('scopeAll').checked;
      if (msg.type === 'task:deleted') state.tasks = state.tasks.filter((t) => t.id !== msg.id);
      else {
        // ignore other users' tasks unless admin is viewing "all"
        if (msg.task.userId !== state.user.id && !showAll) return;
        const i = state.tasks.findIndex((t) => t.id === msg.task.id);
        if (i >= 0) state.tasks[i] = msg.task; else state.tasks.unshift(msg.task);
      }
      render();
    };
  }

  /* ---------- tasks ---------- */
  async function loadTasks() {
    const scope = state.user.role === 'admin' && $('scopeAll').checked ? '?scope=all' : '';
    const data = await api('/tasks' + scope);
    state.tasks = data.tasks;
    render();
  }

  const today = () => new Date().toISOString().slice(0, 10);
  const label = { todo: 'To Do', 'in-progress': 'In Progress', done: 'Done' };

  function render() {
    const q = $('search').value.toLowerCase();
    const fs = $('filterStatus').value, fp = $('filterPriority').value;
    const list = state.tasks.filter((t) =>
      (!q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) &&
      (!fs || t.status === fs) && (!fp || t.priority === fp));

    const count = (s) => state.tasks.filter((t) => t.status === s).length;
    $('stats').innerHTML = [['Total', state.tasks.length], ['To Do', count('todo')], ['In Progress', count('in-progress')], ['Done', count('done')]]
      .map(([n, v]) => `<div class="stat"><b>${v}</b><span>${n}</span></div>`).join('');

    $('empty').classList.toggle('hidden', list.length > 0);
    $('taskList').innerHTML = list.map((t) => {
      const overdue = t.dueDate && t.status !== 'done' && t.dueDate < today();
      const showOwner = state.user.role === 'admin' && t.userId !== state.user.id;
      return `<article class="task p-${t.priority} ${t.status === 'done' ? 'done' : ''}" data-id="${t.id}">
        <h3>${esc(t.title)}</h3>
        ${t.description ? `<p>${esc(t.description)}</p>` : ''}
        <div class="meta">
          <span class="badge ${t.status}">${label[t.status]}</span>
          <span class="badge">${esc(t.priority)} priority</span>
          ${t.dueDate ? `<span class="badge ${overdue ? 'overdue' : ''}">📅 ${esc(t.dueDate)}${overdue ? ' (overdue)' : ''}</span>` : ''}
          ${showOwner ? `<span class="badge">👤 ${esc(t.ownerName)}</span>` : ''}
        </div>
        <div class="actions">
          <select data-act="status" aria-label="Change status">
            ${Object.entries(label).map(([v, l]) => `<option value="${v}" ${t.status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
          <button class="btn ghost small" data-act="edit" type="button">Edit</button>
          <button class="btn danger small" data-act="delete" type="button">Delete</button>
        </div>
      </article>`;
    }).join('');
  }

  $('taskList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const id = Number(btn.closest('.task').dataset.id);
    if (btn.dataset.act === 'edit') openModal(state.tasks.find((t) => t.id === id));
    if (btn.dataset.act === 'delete' && confirm('Delete this task?')) {
      try { await api('/tasks/' + id, 'DELETE'); state.tasks = state.tasks.filter((t) => t.id !== id); render(); toast('Task deleted'); }
      catch (err) { toast(err.message); }
    }
  });
  $('taskList').addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'status') return;
    const id = Number(e.target.closest('.task').dataset.id);
    try {
      const { task } = await api('/tasks/' + id, 'PUT', { status: e.target.value });
      const i = state.tasks.findIndex((t) => t.id === id); if (i >= 0) state.tasks[i] = task;
      render();
    } catch (err) { toast(err.message); render(); }
  });

  ['search', 'filterStatus', 'filterPriority'].forEach((id) => $(id).addEventListener('input', render));
  $('scopeAll').addEventListener('change', loadTasks);

  /* ---------- modal ---------- */
  function openModal(task) {
    state.editingId = task ? task.id : null;
    $('modalTitle').textContent = task ? 'Edit Task' : 'New Task';
    $('tTitle').value = task?.title || '';
    $('tDesc').value = task?.description || '';
    $('tStatus').value = task?.status || 'todo';
    $('tPriority').value = task?.priority || 'medium';
    $('tDue').value = task?.dueDate || '';
    $('taskError').textContent = '';
    $('modal').classList.remove('hidden');
    $('tTitle').focus();
  }
  const closeModal = () => $('modal').classList.add('hidden');
  $('newTaskBtn').onclick = () => openModal(null);
  $('cancelBtn').onclick = closeModal;
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  $('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { title: $('tTitle').value, description: $('tDesc').value, status: $('tStatus').value, priority: $('tPriority').value, dueDate: $('tDue').value };
    try {
      if (state.editingId) {
        const { task } = await api('/tasks/' + state.editingId, 'PUT', body);
        const i = state.tasks.findIndex((t) => t.id === task.id); if (i >= 0) state.tasks[i] = task;
        toast('Task updated');
      } else {
        const { task } = await api('/tasks', 'POST', body);
        if (!state.tasks.some((t) => t.id === task.id)) state.tasks.unshift(task);
        toast('Task created');
      }
      closeModal(); render();
    } catch (err) { $('taskError').textContent = err.message; }
  });

  /* ---------- boot ---------- */
  async function showApp() {
    $('authView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    $('userInfo').textContent = `${state.user.name} (${state.user.role})`;
    $('scopeWrap').classList.toggle('hidden', state.user.role !== 'admin');
    await loadTasks();
    connectWS();
  }

  (async function init() {
    setMode('login');
    if (state.token) {
      try { state.user = (await api('/auth/me')).user; return await showApp(); }
      catch { logout(); return; }
    }
    $('authView').classList.remove('hidden');
  })();
})();
