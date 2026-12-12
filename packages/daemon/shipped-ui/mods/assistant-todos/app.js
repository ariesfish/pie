(() => {
  const todoListEl = document.getElementById("todo-list");
  const scheduleListEl = document.getElementById("schedule-list");
  const statusEl = document.getElementById("status-line");
  const badgeEl = document.getElementById("session-badge");
  const addBtnEl = document.getElementById("add-btn");
  const inputEl = document.getElementById("todo-input");
  const enableBannerEl = document.getElementById("enable-ext-banner");
  const enableBtnEl = document.getElementById("enable-ext-btn");

  let items = [];
  let schedule = [
    { time: "10:00", title: "Weekly voice memo review", media: "voice-note.wav" },
    { time: "14:30", title: "Design cover review", media: "cover.svg" },
  ];
  let loadedSessionId = null;

  function renderTodos() {
    todoListEl.innerHTML = "";
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.textContent = "No tasks yet.";
      todoListEl.appendChild(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "row" + (item.done ? " done" : "");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(item.done);
      cb.setAttribute("aria-label", "Toggle " + item.title);
      cb.addEventListener("change", () => toggleTodo(item.id));
      const title = document.createElement("span");
      title.className = "row-title";
      title.textContent = item.title;
      row.appendChild(cb);
      row.appendChild(title);
      todoListEl.appendChild(row);
    }
  }

  function renderSchedule() {
    scheduleListEl.innerHTML = "";
    for (const slot of schedule) {
      const row = document.createElement("div");
      row.className = "row";
      const time = document.createElement("span");
      time.className = "time";
      time.textContent = slot.time;
      const title = document.createElement("span");
      title.className = "row-title";
      title.textContent = slot.title;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Preview";
      btn.addEventListener("click", () => {
        void window.pie.setShared("selectedMedia", slot.media);
        statusEl.textContent = "Previewing " + slot.media;
      });
      row.appendChild(time);
      row.appendChild(title);
      row.appendChild(btn);
      scheduleListEl.appendChild(row);
    }
  }

  async function refreshTodos() {
    try {
      const res = await window.pie.invokeAction("assistant_todos_list", {});
      const details = res && res.details;
      if (enableBannerEl) enableBannerEl.classList.remove("visible");
      if (details && Array.isArray(details.items)) {
        items = details.items;
        renderTodos();
        statusEl.textContent = items.length + " task(s) synced via extension action";
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (msg.toLowerCase().includes("not found") || msg.includes("not_found")) {
        if (enableBannerEl) enableBannerEl.classList.add("visible");
        statusEl.textContent = "Todos extension not enabled in this workspace yet.";
      } else {
        statusEl.textContent = "Action unavailable: " + msg;
      }
      renderTodos();
    }
  }

  async function enableTodosExtension() {
    if (enableBtnEl) enableBtnEl.disabled = true;
    statusEl.textContent = "Enabling Todos extension…";
    try {
      await window.pie.run("ui.sampleExtension.install", { id: "assistant-todos" });
      await refreshTodos();
    } catch (err) {
      statusEl.textContent = "Enable failed: " + (err && err.message ? err.message : String(err));
    } finally {
      if (enableBtnEl) enableBtnEl.disabled = false;
    }
  }

  async function addTodo(title) {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const res = await window.pie.invokeAction("assistant_todos_add", { title: trimmed });
      if (res && res.details && Array.isArray(res.details.items)) {
        items = res.details.items;
      } else {
        await refreshTodos();
      }
      renderTodos();
      inputEl.value = "";
      statusEl.textContent = "Added task";
    } catch (err) {
      statusEl.textContent = "Add failed: " + (err && err.message ? err.message : String(err));
    }
  }

  async function toggleTodo(id) {
    try {
      const res = await window.pie.invokeAction("assistant_todos_toggle", { id });
      if (res && res.details && Array.isArray(res.details.items)) {
        items = res.details.items;
      } else {
        await refreshTodos();
      }
      renderTodos();
    } catch (err) {
      statusEl.textContent = "Toggle failed: " + (err && err.message ? err.message : String(err));
    }
  }

  if (enableBtnEl) {
    enableBtnEl.addEventListener("click", () => {
      void enableTodosExtension();
    });
  }
  addBtnEl.addEventListener("click", () => {
    void addTodo(inputEl.value);
  });
  inputEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void addTodo(inputEl.value);
    }
  });

  renderSchedule();
  renderTodos();

  window.pie.onState((state) => {
    badgeEl.textContent = state.streaming ? "Running" : state.sessionId ? "Ready" : "No session";
    if (state.sessionId && state.sessionId !== loadedSessionId) {
      loadedSessionId = state.sessionId;
      void refreshTodos();
    }
  });
})();
