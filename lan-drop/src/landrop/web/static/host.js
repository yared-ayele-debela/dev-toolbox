/* Host Dashboard controller (loopback-only) */

(() => {
  const {
    ICONS,
    formatBytes,
    formatSpeed,
    formatEta,
    formatCountdown,
    escapeHtml,
    statusMeta,
    showToast,
    apiJson,
  } = window.LanDrop;

  const state = {
    hostName: "",
    peerUrl: "",
    qrSvg: "",
    saveDir: "",
    session: null,
    selectedFiles: [],
    sse: null,
    expiresAtMs: 0,
  };

  const els = {
    hostName: document.getElementById("host-name"),
    lanIp: document.getElementById("lan-ip"),
    timerPill: document.getElementById("timer-pill"),
    sessionTimer: document.getElementById("session-timer"),
    expiredBanner: document.getElementById("expired-banner"),
    qrContainer: document.getElementById("qr-container"),
    pairingCode: document.getElementById("pairing-code"),
    peerUrl: document.getElementById("peer-url"),
    saveDir: document.getElementById("save-dir"),
    peerCountPill: document.getElementById("peer-count-pill"),
    peersList: document.getElementById("peers-list"),
    approvalsSection: document.getElementById("approvals-section"),
    approvalsCount: document.getElementById("approvals-count"),
    approvalsList: document.getElementById("approvals-list"),
    transfersList: document.getElementById("transfers-list"),
    connectionStatus: document.getElementById("connection-status"),
    btnExtend: document.getElementById("btn-extend"),
    btnNewSession: document.getElementById("btn-new-session"),
    btnEndSession: document.getElementById("btn-end-session"),
    btnRestartSession: document.getElementById("btn-restart-session"),
    btnCopyUrl: document.getElementById("btn-copy-url"),
    dropzone: document.getElementById("host-dropzone"),
    fileInput: document.getElementById("host-file-input"),
    queueWrap: document.getElementById("host-queue-wrap"),
    queueList: document.getElementById("host-queue-list"),
    queueSummary: document.getElementById("host-queue-summary"),
    btnClear: document.getElementById("btn-host-clear"),
    btnSend: document.getElementById("btn-host-send"),
    stageProgress: document.getElementById("host-stage-progress"),
    stageLabel: document.getElementById("host-stage-label"),
    stagePct: document.getElementById("host-stage-pct"),
    stageBar: document.getElementById("host-stage-bar"),
  };

  function applyHostState(payload) {
    state.hostName = payload.host_name || "";
    state.peerUrl = payload.peer_url || "";
    state.qrSvg = payload.qr_svg || "";
    state.saveDir = payload.save_dir || "";
    state.session = payload.session || null;

    if (state.session && state.session.expires_at) {
      state.expiresAtMs = state.session.expires_at * 1000;
    }

    els.hostName.textContent = state.hostName ? `· ${state.hostName}` : "";
    els.lanIp.textContent = `${payload.advertise_host}:${payload.port}`;
    els.saveDir.textContent = state.saveDir;
    els.peerUrl.textContent = state.peerUrl;
    els.pairingCode.textContent = state.session ? state.session.pairing_code : "--- ---";

    renderSessionStatus();
    renderPeers();
    renderTransfers();
  }

  function upsertTransfer(transfer) {
    if (!state.session) return;
    const list = state.session.transfers || [];
    const idx = list.findIndex((t) => t.id === transfer.id);
    if (idx >= 0) {
      list[idx] = transfer;
    } else {
      list.unshift(transfer);
    }
    state.session.transfers = list;
    renderTransfers();
  }

  function renderSessionStatus() {
    const expired = !state.session || state.session.expired;
    els.expiredBanner.classList.toggle("hidden", !expired);
    els.btnExtend.disabled = expired;
    els.btnEndSession.disabled = expired;
    els.btnSend.disabled = expired || state.selectedFiles.length === 0;

    if (expired) {
      els.qrContainer.innerHTML =
        '<div class="qr-expired-box"><strong>Session Expired</strong>Click "New QR" to start a fresh transfer session.</div>';
      els.timerPill.className = "pill pill-danger";
      els.sessionTimer.textContent = "Expired";
    } else {
      els.qrContainer.innerHTML = state.qrSvg || '<span class="muted">Generating QR...</span>';
      updateCountdown();
    }
  }

  function updateCountdown() {
    if (!state.session || state.session.expired) {
      els.sessionTimer.textContent = "Expired";
      els.timerPill.className = "pill pill-danger";
      return;
    }
    const remaining = Math.max(0, Math.ceil((state.expiresAtMs - Date.now()) / 1000));
    els.sessionTimer.textContent = formatCountdown(remaining);
    if (remaining <= 0) {
      state.session.expired = true;
      renderSessionStatus();
    } else if (remaining <= 120) {
      els.timerPill.className = "pill pill-warning";
    } else {
      els.timerPill.className = "pill";
    }
  }

  function renderPeers() {
    const peers = (state.session && state.session.connected_peers) || [];
    els.peerCountPill.textContent = `${peers.length} connected`;
    els.peerCountPill.className = peers.length > 0 ? "pill pill-success" : "pill";
    if (peers.length === 0) {
      els.peersList.innerHTML =
        '<div class="empty-state">No devices connected yet. Scan the QR code above.</div>';
      return;
    }
    els.peersList.innerHTML = peers
      .map(
        (peer) => `
        <div class="file-item">
          <div class="file-lead">
            <div class="file-glyph" aria-hidden="true">${ICONS.device}</div>
            <div class="file-info">
              <div class="file-name">${escapeHtml(peer.name)}</div>
              <div class="file-meta mono">${escapeHtml(peer.ip)}</div>
            </div>
          </div>
          <span class="pill pill-success"><span class="dot"></span>Online</span>
        </div>`
      )
      .join("");
  }

  function renderTransfers() {
    const transfers = (state.session && state.session.transfers) || [];
    const pendingIncoming = transfers.filter(
      (t) => t.direction === "peer_to_host" && t.status === "pending_approval"
    );

    // Render prominent approval cards
    els.approvalsSection.classList.toggle("hidden", pendingIncoming.length === 0);
    els.approvalsSection.classList.toggle("card-attention", pendingIncoming.length > 0);
    els.approvalsCount.textContent = `${pendingIncoming.length} pending`;

    els.approvalsList.innerHTML = pendingIncoming
      .map((t) => {
        const filesHtml = t.files
          .map(
            (f) => `
            <li class="file-item">
              <div class="file-lead">
                <div class="file-glyph" aria-hidden="true">${ICONS.file}</div>
                <div class="file-info">
                  <div class="file-name">${escapeHtml(f.safe_name)}</div>
                  <div class="file-meta mono">${formatBytes(f.size)}</div>
                </div>
              </div>
            </li>`
          )
          .join("");
        return `
          <div class="transfer-card pending" data-transfer-id="${escapeHtml(t.id)}">
            <div class="transfer-head">
              <div class="transfer-title-wrap">
                <div class="dir-badge in" aria-hidden="true">${ICONS.arrowDown}</div>
                <div>
                  <div class="transfer-title">
                    ${escapeHtml(t.sender_name)}
                    <span class="small muted mono">(${escapeHtml(t.sender_ip)})</span>
                  </div>
                  <div class="transfer-telemetry">
                    Wants to send ${t.file_count} file${t.file_count === 1 ? "" : "s"} · ${formatBytes(t.total_bytes)}
                  </div>
                </div>
              </div>
              <span class="pill pill-warning"><span class="dot dot-pulse"></span>Approval required</span>
            </div>
            <ul class="file-list">${filesHtml}</ul>
            <div class="row">
              <button class="btn btn-success" data-action="approve" data-id="${escapeHtml(t.id)}" type="button">
                ${ICONS.check} Approve Transfer
              </button>
              <button class="btn btn-danger" data-action="decline" data-id="${escapeHtml(t.id)}" type="button">
                Decline
              </button>
            </div>
          </div>`;
      })
      .join("");

    // Render all activity transfers (excluding pending_approval ones already highlighted, or show all)
    const activity = transfers.filter(
      (t) => !(t.direction === "peer_to_host" && t.status === "pending_approval")
    );

    if (activity.length === 0) {
      els.transfersList.innerHTML =
        '<div class="empty-state">No active or completed transfers yet.</div>';
      return;
    }

    els.transfersList.innerHTML = activity
      .map((t) => {
        const meta = statusMeta(t.status);
        const isIncoming = t.direction === "peer_to_host";
        const dirLabel = isIncoming
          ? `From ${escapeHtml(t.sender_name)} (${escapeHtml(t.sender_ip)})`
          : `Sent to peer (${t.file_count} file${t.file_count === 1 ? "" : "s"})`;
        const isActive = t.status === "approved" || t.status === "transferring" || t.status === "pending_approval";
        const speedText = t.status === "transferring" ? formatSpeed(t.speed_bps) : "";
        const etaText =
          t.status === "transferring"
            ? formatEta(Math.max(0, t.total_bytes - t.transferred_bytes), t.speed_bps)
            : "";
        const fillClass =
          t.status === "completed"
            ? "done"
            : t.status === "failed" || t.status === "declined" || t.status === "expired"
            ? "error"
            : "";
        const pct = Math.round(t.progress_percent);

        const filesHtml = t.files
          .map((f) => {
            const fDetail =
              f.status === "completed" && f.saved_path
                ? `Saved: ${escapeHtml(f.saved_path)}`
                : f.status === "completed"
                ? "Downloaded"
                : f.error
                ? escapeHtml(f.error)
                : `${formatBytes(f.bytes_transferred)} / ${formatBytes(f.size)}`;
            return `
              <li class="file-item">
                <div class="file-lead">
                  <div class="file-glyph" aria-hidden="true">${ICONS.file}</div>
                  <div class="file-info">
                    <div class="file-name">${escapeHtml(f.safe_name)}</div>
                    <div class="file-meta mono">${fDetail}</div>
                  </div>
                </div>
                <span class="small muted mono">${Math.round(f.progress_percent)}%</span>
              </li>`;
          })
          .join("");

        return `
          <div class="transfer-card ${meta.card}">
            <div class="transfer-head">
              <div class="transfer-title-wrap">
                <div class="dir-badge ${isIncoming ? "in" : "out"}" aria-hidden="true">${
                  isIncoming ? ICONS.arrowDown : ICONS.arrowUp
                }</div>
                <div>
                  <div class="transfer-title">${dirLabel}</div>
                  <div class="transfer-telemetry mono">
                    ${formatBytes(t.transferred_bytes)} / ${formatBytes(t.total_bytes)}${
                      speedText ? ` · ${speedText}` : ""
                    }${etaText ? ` · ${etaText}` : ""}
                  </div>
                </div>
              </div>
              <div class="row">
                <span class="pill ${meta.pill}">${escapeHtml(meta.label)}</span>
                ${
                  isActive
                    ? `<button class="btn btn-sm btn-danger" data-action="cancel" data-id="${escapeHtml(t.id)}" type="button">Cancel</button>`
                    : ""
                }
              </div>
            </div>

            <div class="progress-row">
              <div class="progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
                <div class="progress-fill ${fillClass}" style="width: ${t.progress_percent}%"></div>
              </div>
              <span class="progress-pct">${pct}%</span>
            </div>

            ${
              t.error
                ? `<div class="small" style="color: var(--danger-text);">${escapeHtml(t.error)}</div>`
                : ""
            }

            <ul class="file-list">${filesHtml}</ul>
          </div>`;
      })
      .join("");
  }

  function renderSelectedHostFiles() {
    const files = state.selectedFiles;
    els.queueWrap.classList.toggle("hidden", files.length === 0);
    els.btnSend.disabled = !state.session || state.session.expired || files.length === 0;
    if (files.length === 0) return;

    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    els.queueSummary.textContent = `${files.length} file${files.length === 1 ? "" : "s"} · ${formatBytes(totalSize)}`;
    els.queueList.innerHTML = files
      .map(
        (file, idx) => `
        <li class="file-item">
          <div class="file-lead">
            <div class="file-glyph" aria-hidden="true">${ICONS.file}</div>
            <div class="file-info">
              <div class="file-name">${escapeHtml(file.name)}</div>
              <div class="file-meta mono">${formatBytes(file.size)}</div>
            </div>
          </div>
          <button class="btn btn-sm" data-remove-idx="${idx}" type="button" aria-label="Remove ${escapeHtml(file.name)}">Remove</button>
        </li>`
      )
      .join("");
  }

  function addHostFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    state.selectedFiles.push(...incoming);
    renderSelectedHostFiles();
  }

  function sendHostOffer() {
    if (!state.selectedFiles.length) return;
    const form = new FormData();
    for (const file of state.selectedFiles) {
      form.append("files", file, file.name);
    }

    els.btnSend.disabled = true;
    els.btnClear.disabled = true;
    els.stageProgress.classList.remove("hidden");
    els.stageLabel.textContent = "Staging files for local transfer...";
    els.stagePct.textContent = "0%";
    els.stageBar.style.width = "0%";

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/host/offers", true);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.round((ev.loaded / ev.total) * 100);
        els.stagePct.textContent = `${pct}%`;
        els.stageBar.style.width = `${pct}%`;
      }
    };

    xhr.onload = () => {
      els.stageProgress.classList.add("hidden");
      els.btnClear.disabled = false;
      if (xhr.status >= 200 && xhr.status < 300) {
        state.selectedFiles = [];
        els.fileInput.value = "";
        renderSelectedHostFiles();
        showToast("Offer sent! Waiting for receiving device to approve.");
      } else {
        els.btnSend.disabled = false;
        let msg = "Failed to stage files.";
        try {
          msg = JSON.parse(xhr.responseText).error || msg;
        } catch {}
        showToast(msg);
      }
    };

    xhr.onerror = () => {
      els.stageProgress.classList.add("hidden");
      els.btnClear.disabled = false;
      els.btnSend.disabled = false;
      showToast("Could not connect to local LanDrop server.");
    };

    xhr.send(form);
  }

  function connectEvents() {
    if (state.sse) {
      state.sse.close();
    }
    const sse = new EventSource("/api/host/events");
    state.sse = sse;

    sse.onopen = () => {
      els.connectionStatus.className = "pill";
      els.connectionStatus.innerHTML = '<span class="dot" style="color: var(--success);"></span>Live';
    };

    sse.addEventListener("state", (ev) => {
      applyHostState(JSON.parse(ev.data));
    });

    sse.addEventListener("session_created", (ev) => {
      applyHostState(JSON.parse(ev.data));
    });

    sse.addEventListener("session_updated", (ev) => {
      const snap = JSON.parse(ev.data);
      state.session = snap;
      if (snap.expires_at) state.expiresAtMs = snap.expires_at * 1000;
      renderSessionStatus();
    });

    sse.addEventListener("session_expired", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.session) state.session = payload.session;
      renderSessionStatus();
      renderTransfers();
      showToast(payload.reason || "Session expired.");
    });

    sse.addEventListener("peers_updated", (ev) => {
      const payload = JSON.parse(ev.data);
      if (state.session) {
        state.session.connected_peers = payload.connected_peers || [];
        renderPeers();
      }
    });

    sse.addEventListener("transfer_requested", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer) {
        upsertTransfer(payload.transfer);
        if (payload.transfer.direction === "peer_to_host") {
          showToast(`Incoming transfer from ${payload.transfer.sender_name} — approval required.`);
        }
      }
    });

    sse.addEventListener("transfer_updated", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer) upsertTransfer(payload.transfer);
    });

    sse.addEventListener("transfer_progress", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer) upsertTransfer(payload.transfer);
    });

    sse.onerror = () => {
      els.connectionStatus.className = "pill pill-warning";
      els.connectionStatus.innerHTML = '<span class="dot dot-pulse"></span>Reconnecting...';
    };
  }

  // Event bindings
  let copyResetTimer = null;
  els.btnCopyUrl.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(state.peerUrl);
      els.btnCopyUrl.textContent = "Copied";
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        els.btnCopyUrl.textContent = "Copy";
      }, 1800);
      showToast("Transfer link copied to clipboard.");
    } catch {
      showToast("Select and copy the URL manually.");
    }
  });

  els.btnExtend.addEventListener("click", async () => {
    try {
      const payload = await apiJson("/api/host/session/extend", {
        method: "POST",
        body: JSON.stringify({ extra_seconds: 600 }),
      });
      applyHostState(payload);
      showToast("Session extended by 10 minutes.");
    } catch (err) {
      showToast(err.message);
    }
  });

  async function startFreshSession() {
    try {
      const payload = await apiJson("/api/host/session/new", { method: "POST", body: "{}" });
      applyHostState(payload);
      showToast("Started a new session with a fresh QR code.");
    } catch (err) {
      showToast(err.message);
    }
  }

  els.btnNewSession.addEventListener("click", startFreshSession);
  els.btnRestartSession.addEventListener("click", startFreshSession);

  els.btnEndSession.addEventListener("click", async () => {
    try {
      const payload = await apiJson("/api/host/session/end", { method: "POST" });
      applyHostState(payload);
      showToast("Session ended.");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-action]");
    if (btn) {
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      btn.disabled = true;
      try {
        await apiJson(`/api/host/transfers/${encodeURIComponent(id)}/${action}`, {
          method: "POST",
        });
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
      }
      return;
    }

    const removeBtn = ev.target.closest("button[data-remove-idx]");
    if (removeBtn) {
      const idx = Number(removeBtn.dataset.removeIdx);
      state.selectedFiles.splice(idx, 1);
      renderSelectedHostFiles();
    }
  });

  // Dropzone events
  els.dropzone.addEventListener("click", () => els.fileInput.click());
  els.dropzone.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener("change", () => addHostFiles(els.fileInput.files));
  els.dropzone.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    els.dropzone.classList.add("drag-over");
  });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("drag-over"));
  els.dropzone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    els.dropzone.classList.remove("drag-over");
    addHostFiles(ev.dataTransfer.files);
  });

  els.btnClear.addEventListener("click", () => {
    state.selectedFiles = [];
    els.fileInput.value = "";
    renderSelectedHostFiles();
  });

  els.btnSend.addEventListener("click", sendHostOffer);

  // Initialize
  apiJson("/api/host/state")
    .then(applyHostState)
    .catch((err) => showToast(err.message));
  connectEvents();
  setInterval(updateCountdown, 1000);
})();
