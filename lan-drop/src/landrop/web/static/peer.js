/* Peer Transfer Page controller (opened by scanning QR on phone or second computer) */

(() => {
  const {
    ICONS,
    formatBytes,
    formatSpeed,
    formatEta,
    formatCountdown,
    escapeHtml,
    statusMeta,
    guessDeviceName,
    showToast,
    apiJson,
  } = window.LanDrop;

  // Extract session token from /s/<token>
  const pathParts = window.location.pathname.split("/").filter(Boolean);
  const token = pathParts[1] || "";

  const state = {
    hostName: "Host Computer",
    session: null,
    expiresAtMs: 0,
    expired: false,
    selectedFiles: [],
    // Map transfer_id -> Map(file_id -> File) so once host approves, we stream the exact selected Files
    pendingFileBlobs: new Map(),
    activeUploads: new Set(),
    activeXhrs: new Map(), // transfer_id -> XMLHttpRequest
    sse: null,
    pollTimer: null,
  };

  const els = {
    hostLabel: document.getElementById("peer-host-label"),
    pairingCode: document.getElementById("peer-pairing-code"),
    timerPill: document.getElementById("peer-timer-pill"),
    timer: document.getElementById("peer-timer"),
    expiredBanner: document.getElementById("peer-expired-banner"),
    connPill: document.getElementById("peer-conn-pill"),
    deviceNameInput: document.getElementById("device-name-input"),
    dropzone: document.getElementById("peer-dropzone"),
    fileInput: document.getElementById("peer-file-input"),
    queueWrap: document.getElementById("peer-queue-wrap"),
    queueList: document.getElementById("peer-queue-list"),
    queueSummary: document.getElementById("peer-queue-summary"),
    btnClear: document.getElementById("btn-peer-clear"),
    btnRequest: document.getElementById("btn-peer-request"),
    incomingSection: document.getElementById("incoming-offers-section"),
    incomingCount: document.getElementById("incoming-count"),
    incomingList: document.getElementById("incoming-offers-list"),
    transfersList: document.getElementById("peer-transfers-list"),
  };

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch {}
  }

  // Restore or initialize device name
  const savedName = safeStorageGet("landrop_device_name");
  els.deviceNameInput.value = savedName || guessDeviceName();
  els.deviceNameInput.addEventListener("change", () => {
    const clean = els.deviceNameInput.value.trim();
    if (clean) safeStorageSet("landrop_device_name", clean);
  });

  function setExpired(reason) {
    state.expired = true;
    els.expiredBanner.classList.remove("hidden");
    if (reason) {
      els.expiredBanner.innerHTML = `<strong>Session expired.</strong> ${escapeHtml(reason)} Scan a new QR code on the host computer.`;
    }
    els.timer.textContent = "Expired";
    els.timerPill.className = "pill pill-danger";
    els.btnRequest.disabled = true;
    els.fileInput.disabled = true;
    stopApprovalPoller();
    for (const xhr of state.activeXhrs.values()) {
      try {
        xhr.abort();
      } catch {}
    }
    state.activeXhrs.clear();
    if (state.sse) {
      state.sse.close();
      state.sse = null;
    }
  }

  function applyPeerState(payload) {
    state.hostName = payload.host_name || "Host Computer";
    const incomingSession = payload.session || null;

    // Preserve active client-side byte progress while an XHR upload is in flight
    if (incomingSession && state.session && state.activeUploads.size > 0) {
      const existingById = new Map((state.session.transfers || []).map((t) => [t.id, t]));
      incomingSession.transfers = (incomingSession.transfers || []).map((t) => {
        if (state.activeUploads.has(t.id) && t.status === "transferring") {
          const prev = existingById.get(t.id);
          if (prev && prev.transferred_bytes > t.transferred_bytes) {
            return prev;
          }
        }
        return t;
      });
    }

    state.session = incomingSession;
    if (state.session && state.session.expires_at) {
      state.expiresAtMs = state.session.expires_at * 1000;
    }
    els.hostLabel.textContent = `Connected to ${state.hostName}`;
    els.pairingCode.textContent = state.session ? state.session.pairing_code : "--- ---";
    if (!state.session || state.session.expired) {
      setExpired("This session has expired.");
    }
    updateCountdown();
    renderTransfers();
    maybeStartApprovedUploads();
    syncApprovalPoller();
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

    if (transfer.status === "approved" && transfer.direction === "peer_to_host") {
      maybeStartApprovedUploads();
    } else if (
      (transfer.status === "cancelled" || transfer.status === "expired" || transfer.status === "declined") &&
      state.activeXhrs.has(transfer.id)
    ) {
      const xhr = state.activeXhrs.get(transfer.id);
      try {
        xhr.abort();
      } catch {}
      state.activeXhrs.delete(transfer.id);
      state.pendingFileBlobs.delete(transfer.id);
    } else if (["completed", "declined", "cancelled", "expired", "failed"].includes(transfer.status)) {
      state.pendingFileBlobs.delete(transfer.id);
    }
    syncApprovalPoller();
  }

  function stopApprovalPoller() {
    if (state.pollTimer !== null) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  // Fallback poller: mobile browsers frequently pause or drop EventSource while backgrounded
  // or waiting for the user to approve on the laptop. Polling every 1.5s while a transfer is
  // waiting guarantees uploads start immediately once approved.
  function syncApprovalPoller() {
    if (state.expired) {
      stopApprovalPoller();
      return;
    }
    const needsPoll =
      state.pendingFileBlobs.size > 0 && state.activeUploads.size < state.pendingFileBlobs.size;

    if (needsPoll && state.pollTimer === null) {
      state.pollTimer = setInterval(refreshPeerState, 1500);
    } else if (!needsPoll && state.pollTimer !== null) {
      stopApprovalPoller();
    }
  }

  async function refreshPeerState() {
    if (state.expired) return;
    try {
      const payload = await apiJson(`/api/s/${encodeURIComponent(token)}/state`);
      applyPeerState(payload);
    } catch (err) {
      if (err && err.status === 410) {
        setExpired(err.message);
      }
    }
  }

  function updateCountdown() {
    if (state.expired || !state.session) return;
    const remaining = Math.max(0, Math.ceil((state.expiresAtMs - Date.now()) / 1000));
    els.timer.textContent = formatCountdown(remaining);
    if (remaining <= 0) {
      setExpired("Session expired automatically.");
    } else if (remaining <= 120) {
      els.timerPill.className = "pill pill-warning";
    } else {
      els.timerPill.className = "pill";
    }
  }

  function renderSelectedFiles() {
    const files = state.selectedFiles;
    els.queueWrap.classList.toggle("hidden", files.length === 0);
    els.btnRequest.disabled = state.expired || files.length === 0;
    if (!files.length) return;

    const total = files.reduce((acc, f) => acc + f.size, 0);
    els.queueSummary.textContent = `${files.length} file${files.length === 1 ? "" : "s"} · ${formatBytes(total)}`;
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
          <button class="btn btn-sm" data-remove-idx="${idx}" type="button">Remove</button>
        </li>`
      )
      .join("");
  }

  function addFiles(fileList) {
    if (state.expired) return;
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    state.selectedFiles.push(...incoming);
    renderSelectedFiles();
  }

  async function requestTransfer() {
    if (state.expired || !state.selectedFiles.length) return;
    const filesToSend = [...state.selectedFiles];
    const senderName = els.deviceNameInput.value.trim() || guessDeviceName();

    els.btnRequest.disabled = true;
    try {
      const payload = await apiJson(`/api/s/${encodeURIComponent(token)}/transfers`, {
        method: "POST",
        body: JSON.stringify({
          sender_name: senderName,
          files: filesToSend.map((f) => ({
            name: f.name,
            size: f.size,
            mime_type: f.type || "application/octet-stream",
          })),
        }),
      });

      const transfer = payload.transfer;
      const blobMap = new Map();
      transfer.files.forEach((tf, idx) => {
        if (filesToSend[idx]) {
          blobMap.set(tf.id, filesToSend[idx]);
        }
      });
      state.pendingFileBlobs.set(transfer.id, blobMap);

      state.selectedFiles = [];
      renderSelectedFiles();
      upsertTransfer(transfer);
      showToast(`Transfer requested! Approve it on ${state.hostName}.`);
    } catch (err) {
      if (err.status === 410) {
        setExpired(err.message);
      } else {
        showToast(err.message);
      }
    } finally {
      els.btnRequest.disabled = state.expired || state.selectedFiles.length === 0;
    }
  }

  function maybeStartApprovedUploads() {
    if (state.expired || !state.session) return;
    for (const transfer of state.session.transfers || []) {
      if (
        transfer.direction === "peer_to_host" &&
        transfer.status === "approved" &&
        state.pendingFileBlobs.has(transfer.id) &&
        !state.activeUploads.has(transfer.id)
      ) {
        uploadTransferFiles(transfer);
      }
    }
  }

  async function reportPeerUploadFailure(transferId, message) {
    try {
      const payload = await apiJson(
        `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(transferId)}/fail`,
        {
          method: "POST",
          body: JSON.stringify({ error: message }),
        }
      );
      if (payload && payload.transfer) {
        upsertTransfer(payload.transfer);
      }
    } catch {
      // Fallback: update local UI state so the user still sees the error
      if (state.session) {
        const t = (state.session.transfers || []).find((item) => item.id === transferId);
        if (t) {
          t.status = "failed";
          t.error = message;
          renderTransfers();
        }
      }
    }
  }

  async function uploadTransferFiles(transfer) {
    const blobMap = state.pendingFileBlobs.get(transfer.id);
    if (!blobMap) return;
    state.activeUploads.add(transfer.id);
    syncApprovalPoller();

    try {
      for (const fileMeta of transfer.files) {
        const blob = blobMap.get(fileMeta.id);
        if (!blob) continue;

        // Check latest transfer status before each file
        const latest = (state.session.transfers || []).find((t) => t.id === transfer.id);
        if (!latest || ["cancelled", "expired", "failed", "declined"].includes(latest.status)) {
          break;
        }
        if (fileMeta.status === "completed") continue;

        await uploadSingleFile(transfer.id, fileMeta, blob);
      }
      state.pendingFileBlobs.delete(transfer.id);
    } catch (err) {
      state.pendingFileBlobs.delete(transfer.id);
      if (err && err.status === 410) {
        setExpired(err.message);
      } else if (err && !err.aborted) {
        const msg = err.message || "File upload failed.";
        showToast(msg);
        await reportPeerUploadFailure(transfer.id, msg);
      }
    } finally {
      state.activeUploads.delete(transfer.id);
      state.activeXhrs.delete(transfer.id);
      syncApprovalPoller();
    }
  }

  function uploadSingleFile(transferId, fileMeta, blob) {
    return new Promise((resolve, reject) => {
      const url = `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(transferId)}/files/${encodeURIComponent(fileMeta.id)}`;
      const xhr = new XMLHttpRequest();
      state.activeXhrs.set(transferId, xhr);

      // Use POST with a fixed octet-stream Content-Type for universal mobile browser & Wi-Fi compatibility
      xhr.open("POST", url, true);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");

      const startedAt = Date.now();
      xhr.upload.onprogress = (ev) => {
        if (!state.session) return;
        const current = (state.session.transfers || []).find((t) => t.id === transferId);
        if (!current) return;
        const item = current.files.find((f) => f.id === fileMeta.id);
        if (!item) return;

        item.bytes_transferred = ev.loaded;
        item.progress_percent =
          fileMeta.size > 0 ? Math.min(100, (ev.loaded / fileMeta.size) * 100) : 100;
        item.status = "transferring";
        current.status = "transferring";
        current.transferred_bytes = current.files.reduce((a, f) => a + f.bytes_transferred, 0);
        current.progress_percent =
          current.total_bytes > 0
            ? Math.min(100, (current.transferred_bytes / current.total_bytes) * 100)
            : 100;
        const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 0.1);
        current.speed_bps = ev.loaded / elapsedSec;
        renderTransfers();
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const payload = JSON.parse(xhr.responseText);
            if (payload.transfer) upsertTransfer(payload.transfer);
          } catch {}
          resolve();
        } else {
          let message = `Upload failed (${xhr.status})`;
          try {
            message = JSON.parse(xhr.responseText).error || message;
          } catch {}
          const err = new Error(message);
          err.status = xhr.status;
          reject(err);
        }
      };

      xhr.onabort = () => {
        const err = new Error("Upload cancelled.");
        err.aborted = true;
        reject(err);
      };

      xhr.onerror = () => {
        reject(new Error("Could not upload file over Wi-Fi (connection dropped or file unreadable)."));
      };

      try {
        xhr.send(blob);
      } catch (err) {
        reject(new Error(`Could not read selected file: ${err.message || err}`));
      }
    });
  }

  function triggerBrowserDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function acceptOfferAndDownload(transferId) {
    try {
      const payload = await apiJson(
        `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(transferId)}/accept`,
        { method: "POST" }
      );
      const transfer = payload.transfer;
      upsertTransfer(transfer);
      showToast("Approved! Starting download...");

      // Trigger first file immediately; if multiple files, stagger slightly and also keep Save buttons visible
      transfer.files.forEach((f, idx) => {
        const dlUrl = `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(transfer.id)}/files/${encodeURIComponent(f.id)}`;
        setTimeout(() => triggerBrowserDownload(dlUrl, f.safe_name), idx * 350);
      });
    } catch (err) {
      if (err.status === 410) setExpired(err.message);
      else showToast(err.message);
    }
  }

  function renderTransfers() {
    const transfers = (state.session && state.session.transfers) || [];

    // Pending incoming host offers
    const incomingPending = transfers.filter(
      (t) => t.direction === "host_to_peer" && t.status === "pending_approval"
    );
    els.incomingSection.classList.toggle("hidden", incomingPending.length === 0);
    els.incomingCount.textContent = `${incomingPending.length} pending`;
    els.incomingList.innerHTML = incomingPending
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
          <div class="transfer-card pending">
            <div class="transfer-head">
              <div class="transfer-title-wrap">
                <div class="dir-badge in" aria-hidden="true">${ICONS.arrowDown}</div>
                <div>
                  <div class="transfer-title">${escapeHtml(t.sender_name)}</div>
                  <div class="transfer-telemetry">
                    Wants to send ${t.file_count} file${t.file_count === 1 ? "" : "s"} · ${formatBytes(t.total_bytes)}
                  </div>
                </div>
              </div>
              <span class="pill pill-warning"><span class="dot dot-pulse"></span>Approval required</span>
            </div>
            <ul class="file-list">${filesHtml}</ul>
            <div class="row">
              <button class="btn btn-success" data-peer-action="accept" data-id="${escapeHtml(t.id)}" type="button">
                ${ICONS.download} Approve &amp; Download
              </button>
              <button class="btn btn-danger" data-peer-action="decline" data-id="${escapeHtml(t.id)}" type="button">
                Decline
              </button>
            </div>
          </div>`;
      })
      .join("");

    // Activity transfers
    const activity = transfers.filter(
      (t) => !(t.direction === "host_to_peer" && t.status === "pending_approval")
    );
    if (!activity.length) {
      els.transfersList.innerHTML =
        '<div class="empty-state">Choose one or more files above to start a transfer.</div>';
      return;
    }

    els.transfersList.innerHTML = activity
      .map((t) => {
        const meta = statusMeta(t.status);
        const isOutgoing = t.direction === "peer_to_host";
        const dirText = isOutgoing
          ? `Sending to ${escapeHtml(state.hostName)}`
          : `Receiving from ${escapeHtml(t.sender_name)}`;
        const canCancel =
          !state.expired &&
          (t.status === "pending_approval" || t.status === "approved" || t.status === "transferring");
        const canDownloadFiles =
          !state.expired &&
          t.direction === "host_to_peer" &&
          (t.status === "approved" || t.status === "transferring" || t.status === "completed");
        const missingLocalFiles =
          !state.expired &&
          t.direction === "peer_to_host" &&
          t.status === "approved" &&
          !state.pendingFileBlobs.has(t.id) &&
          !state.activeUploads.has(t.id);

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
            const dlUrl = `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(t.id)}/files/${encodeURIComponent(f.id)}`;
            const statusText =
              f.status === "completed" && f.sha256
                ? "Verified (SHA-256)"
                : f.status === "completed"
                ? "Done"
                : f.error
                ? escapeHtml(f.error)
                : `${formatBytes(f.bytes_transferred)} / ${formatBytes(f.size)}`;
            return `
              <li class="file-item">
                <div class="file-lead">
                  <div class="file-glyph" aria-hidden="true">${ICONS.file}</div>
                  <div class="file-info">
                    <div class="file-name">${escapeHtml(f.safe_name)}</div>
                    <div class="file-meta mono">${statusText}</div>
                  </div>
                </div>
                ${
                  canDownloadFiles
                    ? `<a class="btn btn-sm" href="${dlUrl}" download="${escapeHtml(f.safe_name)}">${ICONS.download} Save</a>`
                    : `<span class="small muted mono">${Math.round(f.progress_percent)}%</span>`
                }
              </li>`;
          })
          .join("");

        return `
          <div class="transfer-card ${meta.card}">
            <div class="transfer-head">
              <div class="transfer-title-wrap">
                <div class="dir-badge ${isOutgoing ? "out" : "in"}" aria-hidden="true">${
                  isOutgoing ? ICONS.arrowUp : ICONS.arrowDown
                }</div>
                <div>
                  <div class="transfer-title">${dirText}</div>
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
                  canCancel
                    ? `<button class="btn btn-sm btn-danger" data-peer-action="cancel" data-id="${escapeHtml(t.id)}" type="button">Cancel</button>`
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
              missingLocalFiles
                ? `<div class="small" style="color: var(--warning-text);">This tab reloaded after requesting, so the selected files are no longer attached. Cancel and pick the files again to send.</div>`
                : ""
            }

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

  function connectEvents() {
    if (state.expired) return;
    const name = encodeURIComponent(els.deviceNameInput.value.trim() || guessDeviceName());
    const sse = new EventSource(`/api/s/${encodeURIComponent(token)}/events?name=${name}`);
    state.sse = sse;

    sse.onopen = () => {
      els.connPill.className = "pill pill-success";
      els.connPill.innerHTML = '<span class="dot"></span>Local Wi-Fi';
    };

    sse.addEventListener("state", (ev) => {
      applyPeerState(JSON.parse(ev.data));
    });

    sse.addEventListener("session_updated", (ev) => {
      const snap = JSON.parse(ev.data);
      state.session = snap;
      if (snap.expires_at) state.expiresAtMs = snap.expires_at * 1000;
      updateCountdown();
    });

    sse.addEventListener("session_expired", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.session) state.session = payload.session;
      renderTransfers();
      setExpired(payload.reason || "Session expired automatically.");
    });

    sse.addEventListener("transfer_requested", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer) {
        upsertTransfer(payload.transfer);
        if (payload.transfer.direction === "host_to_peer") {
          showToast(`${payload.transfer.sender_name} wants to send you files.`);
        }
      }
    });

    sse.addEventListener("transfer_updated", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer) upsertTransfer(payload.transfer);
    });

    sse.addEventListener("transfer_progress", (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.transfer && !state.activeUploads.has(payload.transfer.id)) {
        upsertTransfer(payload.transfer);
      }
    });

    sse.onerror = () => {
      if (state.expired) return;
      els.connPill.className = "pill pill-warning";
      els.connPill.innerHTML = '<span class="dot dot-pulse"></span>Reconnecting...';
    };
  }

  // Event bindings
  function openFilePicker() {
    if (state.expired) return;
    // Only reset the input right before choosing new files, never right before uploading
    // (clearing value immediately after selection can invalidate File handles on some Android browsers).
    if (state.pendingFileBlobs.size === 0) {
      els.fileInput.value = "";
    }
    els.fileInput.click();
  }

  els.dropzone.addEventListener("click", openFilePicker);
  els.dropzone.addEventListener("keydown", (ev) => {
    if ((ev.key === "Enter" || ev.key === " ") && !state.expired) {
      ev.preventDefault();
      openFilePicker();
    }
  });
  els.fileInput.addEventListener("change", () => addFiles(els.fileInput.files));
  els.dropzone.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    if (!state.expired) els.dropzone.classList.add("drag-over");
  });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("drag-over"));
  els.dropzone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    els.dropzone.classList.remove("drag-over");
    addFiles(ev.dataTransfer.files);
  });

  els.btnClear.addEventListener("click", () => {
    state.selectedFiles = [];
    if (state.pendingFileBlobs.size === 0) {
      els.fileInput.value = "";
    }
    renderSelectedFiles();
  });

  els.btnRequest.addEventListener("click", requestTransfer);

  document.addEventListener("click", async (ev) => {
    const removeBtn = ev.target.closest("button[data-remove-idx]");
    if (removeBtn) {
      state.selectedFiles.splice(Number(removeBtn.dataset.removeIdx), 1);
      renderSelectedFiles();
      return;
    }

    const actionBtn = ev.target.closest("button[data-peer-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.peerAction;
    const id = actionBtn.dataset.id;
    actionBtn.disabled = true;

    if (action === "accept") {
      await acceptOfferAndDownload(id);
      return;
    }

    try {
      if (action === "cancel" && state.activeXhrs.has(id)) {
        try {
          state.activeXhrs.get(id).abort();
        } catch {}
        state.activeXhrs.delete(id);
      }
      await apiJson(
        `/api/s/${encodeURIComponent(token)}/transfers/${encodeURIComponent(id)}/${action}`,
        { method: "POST" }
      );
    } catch (err) {
      if (err.status === 410) setExpired(err.message);
      else showToast(err.message);
      actionBtn.disabled = false;
    }
  });

  // Immediately re-sync when returning to the phone browser tab after approving on PC
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshPeerState();
    }
  });
  window.addEventListener("focus", refreshPeerState);

  // Boot
  apiJson(`/api/s/${encodeURIComponent(token)}/state`)
    .then((payload) => {
      applyPeerState(payload);
      connectEvents();
    })
    .catch((err) => {
      setExpired(err.message || "This session is invalid or expired.");
    });

  setInterval(updateCountdown, 1000);
})();
