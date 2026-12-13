(() => {
  const rootEl = document.getElementById("studio-root");
  const mediaPathInput = document.getElementById("media-path");
  const loadMediaBtn = document.getElementById("load-media-btn");
  const syncChip = document.getElementById("sync-chip");
  const askPiBtn = document.getElementById("ask-pi-btn");
  const monitorStage = document.getElementById("monitor-stage");
  const monitorCanvas = document.getElementById("monitor-canvas");
  const timelineCanvas = document.getElementById("timeline-canvas");
  const playBtn = document.getElementById("play-btn");
  const stepBackBtn = document.getElementById("step-back-btn");
  const stepFwdBtn = document.getElementById("step-fwd-btn");
  const setInBtn = document.getElementById("set-in-btn");
  const setOutBtn = document.getElementById("set-out-btn");
  const zoomOutBtn = document.getElementById("zoom-out-btn");
  const zoomInBtn = document.getElementById("zoom-in-btn");
  const zoomLabel = document.getElementById("zoom-label");
  const timecodeEl = document.getElementById("timecode");
  const extBanner = document.getElementById("ext-banner");
  const enableExtBtn = document.getElementById("enable-ext-btn");
  const markerInput = document.getElementById("marker-input");
  const addMarkerBtn = document.getElementById("add-marker-btn");
  const markerListEl = document.getElementById("marker-list");
  const markerCountLabel = document.getElementById("marker-count-label");
  const trimInLabel = document.getElementById("trim-in-label");
  const trimOutLabel = document.getElementById("trim-out-label");
  const statusText = document.getElementById("status-text");
  const mediaMeta = document.getElementById("media-meta");

  const monitorCtx = monitorCanvas.getContext("2d");
  const timelineCtx = timelineCanvas.getContext("2d");

  const LABEL_GUTTER = 68;
  const RULER_H = 26;

  let project = {
    mediaPath: "",
    durationSec: 60,
    trimInSec: 4,
    trimOutSec: 48,
    markers: [
      { id: "mk-1", timeSec: 6.5, label: "Hook intro", kind: "cut" },
      { id: "mk-2", timeSec: 21.0, label: "Demo transition", kind: "note" },
      { id: "mk-3", timeSec: 42.5, label: "Outro CTA", kind: "cut" },
    ],
  };

  let playheadSec = 12.0;
  let playing = false;
  let zoom = 1.0;
  let extSynced = false;
  let activeMediaEl = null;
  let dragging = false;
  let lastTickMs = 0;
  let rafId = null;
  let sharedPushTimer = null;

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function formatTime(sec) {
    const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
    return (
      String(mins).padStart(2, "0") +
      ":" +
      String(secs).padStart(2, "0") +
      "." +
      String(cs).padStart(2, "0")
    );
  }

  function waveSample(i) {
    const seed = project.mediaPath.length * 7 + 13;
    const v =
      Math.abs(Math.sin((i + seed) * 0.23)) * 0.55 +
      Math.abs(Math.cos((i + seed) * 0.61)) * 0.35 +
      0.1;
    return Math.max(0.08, Math.min(1, v));
  }

  function syncAttributes() {
    rootEl.dataset.playhead = playheadSec.toFixed(2);
    rootEl.dataset.trimIn = project.trimInSec.toFixed(2);
    rootEl.dataset.trimOut = project.trimOutSec.toFixed(2);
    rootEl.dataset.extSynced = String(extSynced);
    rootEl.dataset.markerCount = String(project.markers.length);
  }

  function scheduleSharedPlayhead() {
    if (sharedPushTimer) return;
    sharedPushTimer = setTimeout(() => {
      sharedPushTimer = null;
      void window.pie.setShared("clipPlayheadSec", Number(playheadSec.toFixed(2))).catch(() => {});
    }, 150);
  }

  function updateReadouts() {
    timecodeEl.textContent = formatTime(playheadSec) + " / " + formatTime(project.durationSec);
    trimInLabel.textContent = "IN " + formatTime(project.trimInSec);
    trimOutLabel.textContent = "OUT " + formatTime(project.trimOutSec);
    zoomLabel.textContent = zoom.toFixed(1) + "×";
    playBtn.textContent = playing ? "Pause" : "Play";
    markerCountLabel.textContent = String(project.markers.length);
    syncChip.textContent = extSynced ? "Project synced" : "Preview mode";
    syncChip.className = extSynced ? "sync-chip synced" : "sync-chip";
    extBanner.hidden = extSynced;
    syncAttributes();
  }

  function renderMarkers() {
    markerListEl.innerHTML = "";
    const sorted = [...project.markers].sort((a, b) => a.timeSec - b.timeSec);
    sorted.forEach((m) => {
      const row = document.createElement("div");
      row.className = "marker-row";
      row.dataset.markerId = m.id;

      const dot = document.createElement("span");
      dot.className = "marker-dot " + (m.kind || "note");

      const main = document.createElement("div");
      main.className = "marker-main";
      const labelEl = document.createElement("div");
      labelEl.className = "marker-label";
      labelEl.textContent = m.label;
      const timeEl = document.createElement("div");
      timeEl.className = "marker-time";
      timeEl.textContent = formatTime(m.timeSec);
      main.appendChild(labelEl);
      main.appendChild(timeEl);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "marker-del";
      delBtn.setAttribute("aria-label", "Remove marker " + m.label);
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void removeMarker(m.id);
      });

      row.appendChild(dot);
      row.appendChild(main);
      row.appendChild(delBtn);
      row.addEventListener("click", () => {
        setPlayhead(m.timeSec, true);
      });
      markerListEl.appendChild(row);
    });
    updateReadouts();
  }

  function resizeCanvas(canvas, ctx) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
  }

  function drawMonitor() {
    if (activeMediaEl) return;
    const { w, h } = resizeCanvas(monitorCanvas, monitorCtx);
    const bg = cssVar("--pie-surface-code", "#0D0F14");
    const panel = cssVar("--pie-surface-1", "#181B22");
    const border = cssVar("--pie-border", "#2E3646");
    const fg = cssVar("--pie-foreground", "#EDF0F5");
    const muted = cssVar("--pie-foreground-muted", "#9BA6B8");
    const accent = cssVar("--pie-accent", "#EDF0F5");
    const warning = cssVar("--pie-warning", "#9A6700");

    monitorCtx.fillStyle = bg;
    monitorCtx.fillRect(0, 0, w, h);

    // Subtle 16:9 safe-frame guide
    const pad = Math.min(28, Math.round(Math.min(w, h) * 0.08));
    monitorCtx.strokeStyle = border;
    monitorCtx.lineWidth = 1;
    monitorCtx.strokeRect(pad + 0.5, pad + 0.5, w - pad * 2, h - pad * 2);

    // Animated scrub bar inside monitor
    const progress = project.durationSec > 0 ? playheadSec / project.durationSec : 0;
    const barW = Math.max(40, w - pad * 4);
    const barX = pad * 2;
    const barY = h - pad - 24;
    monitorCtx.fillStyle = panel;
    monitorCtx.fillRect(barX, barY, barW, 6);
    const inX = barX + (project.trimInSec / project.durationSec) * barW;
    const outX = barX + (project.trimOutSec / project.durationSec) * barW;
    monitorCtx.fillStyle = border;
    monitorCtx.fillRect(inX, barY, Math.max(2, outX - inX), 6);
    monitorCtx.fillStyle = accent;
    monitorCtx.fillRect(barX + progress * barW - 2, barY - 3, 4, 12);

    // Center timecode & active marker badge
    monitorCtx.fillStyle = fg;
    monitorCtx.font = '600 28px ui-monospace, SFMono-Regular, Menlo, monospace';
    monitorCtx.textAlign = "center";
    monitorCtx.textBaseline = "middle";
    monitorCtx.fillText(formatTime(playheadSec), w / 2, h / 2 - 14);

    const nearMarker = project.markers.find((m) => Math.abs(m.timeSec - playheadSec) <= 1.2);
    monitorCtx.font = "500 13px system-ui, sans-serif";
    monitorCtx.fillStyle = nearMarker ? accent : muted;
    monitorCtx.fillText(
      nearMarker
        ? "Marker: " + nearMarker.label
        : project.mediaPath
          ? project.mediaPath
          : "Clip Studio Preview Monitor · Range " +
            formatTime(project.trimInSec) +
            " – " +
            formatTime(project.trimOutSec),
      w / 2,
      h / 2 + 18,
    );

    // Top-left live indicator
    monitorCtx.fillStyle = playing ? warning : muted;
    monitorCtx.beginPath();
    monitorCtx.arc(pad + 14, pad + 14, 4, 0, Math.PI * 2);
    monitorCtx.fill();
    monitorCtx.fillStyle = muted;
    monitorCtx.font = "600 11px ui-monospace, Menlo, monospace";
    monitorCtx.textAlign = "left";
    monitorCtx.fillText(playing ? "PLAYING" : "STANDBY", pad + 24, pad + 14);
  }

  function timeToX(sec, trackW) {
    const visibleSec = Math.max(1, project.durationSec / zoom);
    const windowStart = Math.max(
      0,
      Math.min(project.durationSec - visibleSec, playheadSec - visibleSec * 0.5),
    );
    return LABEL_GUTTER + ((sec - windowStart) / visibleSec) * trackW;
  }

  function xToTime(clientX) {
    const rect = timelineCanvas.getBoundingClientRect();
    const trackW = Math.max(1, rect.width - LABEL_GUTTER);
    const visibleSec = Math.max(1, project.durationSec / zoom);
    const windowStart = Math.max(
      0,
      Math.min(project.durationSec - visibleSec, playheadSec - visibleSec * 0.5),
    );
    const rel = Math.max(0, Math.min(1, (clientX - rect.left - LABEL_GUTTER) / trackW));
    return Math.max(0, Math.min(project.durationSec, windowStart + rel * visibleSec));
  }

  function drawTimeline() {
    const { w, h } = resizeCanvas(timelineCanvas, timelineCtx);
    const trackW = Math.max(1, w - LABEL_GUTTER);
    const bg = cssVar("--pie-surface-code", "#0D0F14");
    const s1 = cssVar("--pie-surface-1", "#181B22");
    const s2 = cssVar("--pie-surface-2", "#222731");
    const border = cssVar("--pie-border", "#2E3646");
    const fg = cssVar("--pie-foreground", "#EDF0F5");
    const muted = cssVar("--pie-foreground-muted", "#9BA6B8");
    const accent = cssVar("--pie-accent", "#EDF0F5");
    const warn = cssVar("--pie-warning", "#9A6700");
    const danger = cssVar("--pie-danger", "#B42318");

    timelineCtx.fillStyle = bg;
    timelineCtx.fillRect(0, 0, w, h);

    // Track lane geometry
    const bodyH = Math.max(40, h - RULER_H);
    const v1Y = RULER_H + 6;
    const v1H = Math.round(bodyH * 0.44);
    const a1Y = v1Y + v1H + 8;
    const a1H = Math.max(24, h - a1Y - 8);

    // Ruler background & gutter
    timelineCtx.fillStyle = s1;
    timelineCtx.fillRect(0, 0, w, RULER_H);
    timelineCtx.fillRect(0, RULER_H, LABEL_GUTTER, h - RULER_H);
    timelineCtx.strokeStyle = border;
    timelineCtx.lineWidth = 1;
    timelineCtx.beginPath();
    timelineCtx.moveTo(0, RULER_H + 0.5);
    timelineCtx.lineTo(w, RULER_H + 0.5);
    timelineCtx.moveTo(LABEL_GUTTER + 0.5, 0);
    timelineCtx.lineTo(LABEL_GUTTER + 0.5, h);
    timelineCtx.stroke();

    // Track labels
    timelineCtx.fillStyle = muted;
    timelineCtx.font = "600 11px ui-monospace, Menlo, monospace";
    timelineCtx.textAlign = "left";
    timelineCtx.textBaseline = "middle";
    timelineCtx.fillText("TIME", 10, RULER_H / 2);
    timelineCtx.fillText("V1 CLIP", 10, v1Y + v1H / 2);
    timelineCtx.fillText("A1 WAVE", 10, a1Y + a1H / 2);

    // Time ticks
    const visibleSec = Math.max(1, project.durationSec / zoom);
    const windowStart = Math.max(
      0,
      Math.min(project.durationSec - visibleSec, playheadSec - visibleSec * 0.5),
    );
    const step = visibleSec <= 15 ? 2 : visibleSec <= 35 ? 5 : 10;
    const firstTick = Math.ceil(windowStart / step) * step;
    timelineCtx.font = "500 11px ui-monospace, Menlo, monospace";
    for (let t = firstTick; t <= windowStart + visibleSec + 0.01; t += step) {
      const x = timeToX(t, trackW);
      if (x < LABEL_GUTTER) continue;
      timelineCtx.strokeStyle = border;
      timelineCtx.beginPath();
      timelineCtx.moveTo(Math.round(x) + 0.5, RULER_H - 8);
      timelineCtx.lineTo(Math.round(x) + 0.5, h);
      timelineCtx.stroke();
      timelineCtx.fillStyle = muted;
      timelineCtx.fillText(formatTime(t).slice(0, 5), x + 4, RULER_H / 2);
    }

    // Clip into track area
    timelineCtx.save();
    timelineCtx.beginPath();
    timelineCtx.rect(LABEL_GUTTER + 1, RULER_H + 1, trackW - 1, h - RULER_H - 1);
    timelineCtx.clip();

    const startX = timeToX(0, trackW);
    const endX = timeToX(project.durationSec, trackW);
    const inX = timeToX(project.trimInSec, trackW);
    const outX = timeToX(project.trimOutSec, trackW);

    // V1 full clip bar (dimmed) + active trim window
    timelineCtx.fillStyle = s1;
    timelineCtx.fillRect(startX, v1Y, Math.max(2, endX - startX), v1H);
    timelineCtx.fillStyle = s2;
    timelineCtx.fillRect(inX, v1Y, Math.max(4, outX - inX), v1H);
    timelineCtx.strokeStyle = accent;
    timelineCtx.lineWidth = 1.5;
    timelineCtx.strokeRect(inX + 0.5, v1Y + 0.5, Math.max(4, outX - inX), v1H - 1);

    // Clip label inside active range
    timelineCtx.fillStyle = fg;
    timelineCtx.font = "500 12px system-ui, sans-serif";
    timelineCtx.textAlign = "left";
    timelineCtx.textBaseline = "middle";
    timelineCtx.fillText(
      (project.mediaPath || "sequence-main") +
        " (" +
        (project.trimOutSec - project.trimInSec).toFixed(1) +
        "s active)",
      Math.max(LABEL_GUTTER + 8, inX + 10),
      v1Y + v1H / 2,
    );

    // A1 waveform envelope
    timelineCtx.fillStyle = s1;
    timelineCtx.fillRect(startX, a1Y, Math.max(2, endX - startX), a1H);
    const barCount = Math.min(180, Math.max(48, Math.floor(trackW / 5)));
    const barStep = (endX - startX) / barCount;
    const midY = a1Y + a1H / 2;
    for (let i = 0; i < barCount; i += 1) {
      const bx = startX + i * barStep;
      const amp = waveSample(i) * (a1H * 0.42);
      const inside = bx >= inX && bx <= outX;
      timelineCtx.fillStyle = inside ? muted : border;
      timelineCtx.fillRect(bx, midY - amp, Math.max(2, barStep * 0.6), amp * 2);
    }

    // Marker pins
    project.markers.forEach((m) => {
      const mx = timeToX(m.timeSec, trackW);
      if (mx < LABEL_GUTTER || mx > w) return;
      const color = m.kind === "cut" ? warn : m.kind === "issue" ? danger : accent;
      timelineCtx.strokeStyle = color;
      timelineCtx.lineWidth = 1.5;
      timelineCtx.beginPath();
      timelineCtx.moveTo(mx, RULER_H);
      timelineCtx.lineTo(mx, h);
      timelineCtx.stroke();

      timelineCtx.fillStyle = color;
      timelineCtx.beginPath();
      timelineCtx.arc(mx, RULER_H + 6, 4.5, 0, Math.PI * 2);
      timelineCtx.fill();
    });

    // Playhead line + handle
    const phX = timeToX(playheadSec, trackW);
    timelineCtx.strokeStyle = accent;
    timelineCtx.lineWidth = 2;
    timelineCtx.beginPath();
    timelineCtx.moveTo(phX, RULER_H);
    timelineCtx.lineTo(phX, h);
    timelineCtx.stroke();

    timelineCtx.fillStyle = accent;
    timelineCtx.beginPath();
    timelineCtx.moveTo(phX, RULER_H + 10);
    timelineCtx.lineTo(phX - 6, RULER_H + 1);
    timelineCtx.lineTo(phX + 6, RULER_H + 1);
    timelineCtx.closePath();
    timelineCtx.fill();

    timelineCtx.restore();
  }

  function redrawAll() {
    updateReadouts();
    drawMonitor();
    drawTimeline();
  }

  function setPlayhead(nextSec, pushShared) {
    playheadSec = Math.max(0, Math.min(project.durationSec, nextSec));
    if (activeMediaEl && Number.isFinite(activeMediaEl.duration)) {
      if (Math.abs(activeMediaEl.currentTime - playheadSec) > 0.15) {
        try {
          activeMediaEl.currentTime = playheadSec;
        } catch {
          // Ignore seek errors before metadata loads.
        }
      }
    }
    if (pushShared) scheduleSharedPlayhead();
    redrawAll();
  }

  function tick(now) {
    if (!playing) {
      rafId = null;
      return;
    }
    if (activeMediaEl && !activeMediaEl.paused) {
      playheadSec = activeMediaEl.currentTime;
      if (playheadSec >= project.trimOutSec) {
        playheadSec = project.trimInSec;
        activeMediaEl.currentTime = playheadSec;
      }
    } else {
      const dt = lastTickMs ? Math.min(0.1, (now - lastTickMs) / 1000) : 0;
      playheadSec += dt;
      if (playheadSec >= project.trimOutSec) {
        playheadSec = project.trimInSec;
      }
    }
    lastTickMs = now;
    redrawAll();
    rafId = requestAnimationFrame(tick);
  }

  function togglePlay() {
    playing = !playing;
    if (playing) {
      if (playheadSec < project.trimInSec || playheadSec >= project.trimOutSec) {
        playheadSec = project.trimInSec;
      }
      if (activeMediaEl) {
        activeMediaEl.currentTime = playheadSec;
        void activeMediaEl.play().catch(() => {});
      }
      lastTickMs = performance.now();
      rafId = requestAnimationFrame(tick);
    } else {
      if (activeMediaEl) activeMediaEl.pause();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    }
    redrawAll();
  }

  async function syncFromExtension() {
    try {
      const res = await window.pie.invokeAction("clip_project_get", {});
      const remote = res && res.details && res.details.project;
      if (remote && typeof remote === "object") {
        project = remote;
        extSynced = true;
        if (project.mediaPath && mediaPathInput.value !== project.mediaPath) {
          mediaPathInput.value = project.mediaPath;
        }
        renderMarkers();
        redrawAll();
        return true;
      }
    } catch {
      extSynced = false;
      updateReadouts();
    }
    return false;
  }

  async function enableExtension() {
    enableExtBtn.disabled = true;
    statusText.textContent = "Installing clip-studio extension…";
    try {
      await window.pie.run("ui.sampleExtension.install", { id: "clip-studio" });
      for (let i = 0; i < 6; i += 1) {
        const ok = await syncFromExtension();
        if (ok) {
          statusText.textContent = "Clip Studio extension enabled and synced.";
          return;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      statusText.textContent = "Extension installed; click again if session was busy.";
    } catch (err) {
      statusText.textContent = "Install failed: " + (err && err.message ? err.message : String(err));
    } finally {
      enableExtBtn.disabled = false;
    }
  }

  async function addMarker(labelText) {
    const label = String(labelText || "").trim() || "Cut @" + formatTime(playheadSec);
    markerInput.value = "";
    if (extSynced) {
      try {
        const res = await window.pie.invokeAction("clip_marker_add", {
          timeSec: Number(playheadSec.toFixed(2)),
          label,
          kind: "cut",
        });
        if (res && res.details && res.details.project) {
          project = res.details.project;
          statusText.textContent = "Saved marker \"" + label + "\" to .pi/clip-project.json";
          renderMarkers();
          redrawAll();
          return;
        }
      } catch (err) {
        statusText.textContent = "Marker save failed: " + (err && err.message ? err.message : String(err));
      }
    }
    project.markers = [
      ...project.markers,
      { id: "local-" + Date.now().toString(36), timeSec: Number(playheadSec.toFixed(2)), label, kind: "cut" },
    ].sort((a, b) => a.timeSec - b.timeSec);
    statusText.textContent = "Added local marker \"" + label + "\"";
    renderMarkers();
    redrawAll();
  }

  async function removeMarker(id) {
    if (extSynced) {
      try {
        const res = await window.pie.invokeAction("clip_marker_remove", { id });
        if (res && res.details && res.details.project) {
          project = res.details.project;
          statusText.textContent = "Removed marker " + id;
          renderMarkers();
          redrawAll();
          return;
        }
      } catch {
        // Fall through to local removal.
      }
    }
    project.markers = project.markers.filter((m) => m.id !== id);
    renderMarkers();
    redrawAll();
  }

  async function persistTrim(nextIn, nextOut) {
    const cleanIn = Math.max(0, Math.min(project.durationSec - 0.5, Number(nextIn.toFixed(2))));
    const cleanOut = Math.max(cleanIn + 0.5, Math.min(project.durationSec, Number(nextOut.toFixed(2))));
    project.trimInSec = cleanIn;
    project.trimOutSec = cleanOut;
    redrawAll();
    if (extSynced) {
      try {
        const res = await window.pie.invokeAction("clip_trim_set", {
          trimInSec: cleanIn,
          trimOutSec: cleanOut,
          mediaPath: project.mediaPath,
          durationSec: project.durationSec,
        });
        if (res && res.details && res.details.project) {
          project = res.details.project;
          statusText.textContent =
            "Saved trim " + formatTime(cleanIn) + " – " + formatTime(cleanOut);
          redrawAll();
        }
      } catch (err) {
        statusText.textContent = "Trim save failed: " + (err && err.message ? err.message : String(err));
      }
    }
  }

  async function loadMedia(rawPath) {
    const clean = String(rawPath || "").trim();
    if (!clean) return;
    mediaPathInput.value = clean;
    statusText.textContent = "Requesting HTTP Range ticket for " + clean + "…";
    try {
      const ticket = await window.pie.getMediaTicket(clean);
      project.mediaPath = clean;
      if (activeMediaEl) {
        activeMediaEl.remove();
        activeMediaEl = null;
      }
      if (ticket.mimeType.startsWith("video/") || ticket.mimeType.startsWith("audio/")) {
        const el = document.createElement(ticket.mimeType.startsWith("video/") ? "video" : "audio");
        el.controls = true;
        el.preload = "metadata";
        el.src = ticket.url;
        el.addEventListener("loadedmetadata", () => {
          if (Number.isFinite(el.duration) && el.duration > 0.5) {
            project.durationSec = Number(el.duration.toFixed(2));
            if (project.trimOutSec > project.durationSec) project.trimOutSec = project.durationSec;
            if (project.trimInSec >= project.trimOutSec) project.trimInSec = 0;
            redrawAll();
          }
        });
        el.addEventListener("timeupdate", () => {
          if (!dragging) {
            playheadSec = el.currentTime;
            redrawAll();
          }
        });
        monitorCanvas.hidden = true;
        monitorStage.appendChild(el);
        activeMediaEl = el;
      } else {
        monitorCanvas.hidden = false;
      }
      mediaMeta.textContent = clean + " · " + ticket.mimeType + " · " + ticket.size + " B";
      statusText.textContent = "Loaded workspace media via HTTP Range ticket.";
      void window.pie.setShared("selectedMedia", clean).catch(() => {});
      if (extSynced) {
        void persistTrim(project.trimInSec, project.trimOutSec);
      }
      redrawAll();
    } catch (err) {
      statusText.textContent = "Media load failed: " + (err && err.message ? err.message : String(err));
    }
  }

  // Event wiring
  timelineCanvas.addEventListener("pointerdown", (ev) => {
    dragging = true;
    try { timelineCanvas.setPointerCapture(ev.pointerId); } catch {}
    setPlayhead(xToTime(ev.clientX), true);
  });
  timelineCanvas.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    setPlayhead(xToTime(ev.clientX), false);
  });
  timelineCanvas.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    scheduleSharedPlayhead();
  });

  playBtn.addEventListener("click", () => togglePlay());
  stepBackBtn.addEventListener("click", () => setPlayhead(playheadSec - 1, true));
  stepFwdBtn.addEventListener("click", () => setPlayhead(playheadSec + 1, true));
  setInBtn.addEventListener("click", () => void persistTrim(playheadSec, Math.max(playheadSec + 1, project.trimOutSec)));
  setOutBtn.addEventListener("click", () => void persistTrim(Math.min(project.trimInSec, playheadSec - 1), playheadSec));
  zoomOutBtn.addEventListener("click", () => {
    zoom = Math.max(1.0, Number((zoom - 0.5).toFixed(1)));
    redrawAll();
  });
  zoomInBtn.addEventListener("click", () => {
    zoom = Math.min(4.0, Number((zoom + 0.5).toFixed(1)));
    redrawAll();
  });
  loadMediaBtn.addEventListener("click", () => void loadMedia(mediaPathInput.value));
  mediaPathInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void loadMedia(mediaPathInput.value);
    }
  });
  addMarkerBtn.addEventListener("click", () => void addMarker(markerInput.value));
  markerInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void addMarker(markerInput.value);
    }
  });
  enableExtBtn.addEventListener("click", () => void enableExtension());

  askPiBtn.addEventListener("click", () => {
    const summary = [
      "Clip Studio cut-list review:",
      "- Media: " + (project.mediaPath || "(synthetic preview)"),
      "- Active trim: " + formatTime(project.trimInSec) + " – " + formatTime(project.trimOutSec),
      "- Playhead: " + formatTime(playheadSec),
      "- Markers (" + project.markers.length + "): " +
        project.markers.map((m) => formatTime(m.timeSec) + " " + m.label).join("; "),
      "Suggest pacing edits or an ffmpeg trim/chapter command for this sequence.",
    ].join("\n");
    void window.pie.run("session.prompt", { text: summary });
    statusText.textContent = "Sent cut-list summary to Pi.";
  });

  window.addEventListener("keydown", (ev) => {
    const tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (ev.code === "Space") {
      ev.preventDefault();
      togglePlay();
    } else if (ev.key === "[") {
      ev.preventDefault();
      void persistTrim(playheadSec, Math.max(playheadSec + 1, project.trimOutSec));
    } else if (ev.key === "]") {
      ev.preventDefault();
      void persistTrim(Math.min(project.trimInSec, playheadSec - 1), playheadSec);
    } else if (ev.key === "m" || ev.key === "M") {
      ev.preventDefault();
      void addMarker("");
    }
  });

  window.pie.onInit(() => {
    void syncFromExtension();
    renderMarkers();
    redrawAll();
  });
  window.pie.onTheme(() => redrawAll());
  window.pie.onState((state) => {
    const selected = state && state.shared && state.shared.selectedMedia;
    if (typeof selected === "string" && selected.trim() && selected !== project.mediaPath) {
      void loadMedia(selected);
    }
  });

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => redrawAll());
    ro.observe(monitorStage);
    ro.observe(timelineCanvas);
  }
  window.addEventListener("resize", redrawAll);

  renderMarkers();
  redrawAll();
})();
