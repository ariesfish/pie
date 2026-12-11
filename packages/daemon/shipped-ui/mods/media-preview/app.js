(() => {
  const openBtnEl = document.getElementById("open-btn");
  const inputEl = document.getElementById("path-input");
  const stageEl = document.getElementById("media-stage");
  const metaEl = document.getElementById("media-meta");

  let lastPath = null;

  async function loadMedia(relPath) {
    const clean = String(relPath || "").trim();
    if (!clean) return;
    lastPath = clean;
    inputEl.value = clean;
    metaEl.textContent = "Requesting ticket for " + clean + "…";
    try {
      const ticket = await window.pie.getMediaTicket(clean);
      stageEl.innerHTML = "";
      if (ticket.mimeType.startsWith("video/")) {
        const video = document.createElement("video");
        video.controls = true;
        video.preload = "metadata";
        video.src = ticket.url;
        stageEl.appendChild(video);
      } else if (ticket.mimeType.startsWith("audio/")) {
        const audio = document.createElement("audio");
        audio.controls = true;
        audio.preload = "metadata";
        audio.src = ticket.url;
        stageEl.appendChild(audio);
      } else if (ticket.mimeType.startsWith("image/")) {
        const img = document.createElement("img");
        img.alt = clean;
        img.src = ticket.url;
        stageEl.appendChild(img);
      } else {
        const note = document.createElement("span");
        note.className = "meta";
        note.textContent = "Stream ready: " + clean;
        stageEl.appendChild(note);
      }
      metaEl.textContent = clean + " · " + ticket.mimeType + " · " + ticket.size + " B";
      stageEl.dataset.loadedPath = clean;
      stageEl.dataset.loadedMime = ticket.mimeType;
      stageEl.dataset.ticketUrl = ticket.url;
    } catch (err) {
      stageEl.innerHTML = "";
      metaEl.textContent = "Load failed: " + (err && err.message ? err.message : String(err));
    }
  }

  openBtnEl.addEventListener("click", () => {
    void loadMedia(inputEl.value);
  });
  inputEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void loadMedia(inputEl.value);
    }
  });

  window.pie.onState((state) => {
    const selected = state && state.shared && state.shared.selectedMedia;
    if (typeof selected === "string" && selected.trim() && selected !== lastPath) {
      void loadMedia(selected);
    }
  });
})();
