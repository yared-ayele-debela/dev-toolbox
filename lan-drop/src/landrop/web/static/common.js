/* Shared formatting, DOM helpers, and status presentation for LanDrop */

window.LanDrop = (() => {
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let val = bytes / 1024;
    let idx = 0;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    return `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[idx]}`;
  }

  function formatSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0) return "";
    return `${formatBytes(bps)}/s`;
  }

  function formatEta(remainingBytes, bps) {
    if (!Number.isFinite(bps) || bps <= 0 || remainingBytes <= 0) return "";
    const seconds = Math.ceil(remainingBytes / bps);
    if (seconds < 60) return `${seconds}s left`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s left`;
  }

  function formatCountdown(seconds) {
    const clamped = Math.max(0, Math.floor(seconds || 0));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const pad = (n) => String(n).padStart(2, "0");
    if (hrs > 0) {
      return `${hrs}:${pad(mins)}:${pad(secs)}`;
    }
    return `${pad(mins)}:${pad(secs)}`;
  }

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function statusMeta(status) {
    switch (status) {
      case "pending_approval":
        return { label: "Waiting for approval", pill: "pill-warning", card: "pending" };
      case "approved":
        return { label: "Approved · Starting", pill: "pill-accent", card: "" };
      case "transferring":
        return { label: "Transferring", pill: "pill-accent", card: "" };
      case "completed":
        return { label: "Completed", pill: "pill-success", card: "completed" };
      case "declined":
        return { label: "Declined", pill: "pill-danger", card: "error" };
      case "cancelled":
        return { label: "Cancelled", pill: "", card: "" };
      case "expired":
        return { label: "Session expired", pill: "pill-danger", card: "error" };
      case "failed":
        return { label: "Failed", pill: "pill-danger", card: "error" };
      default:
        return { label: status || "Unknown", pill: "", card: "" };
    }
  }

  function guessDeviceName() {
    const ua = navigator.userAgent || "";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/iPad/i.test(ua)) return "iPad";
    if (/Android/i.test(ua)) return "Android Phone";
    if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
    if (/Windows/i.test(ua)) return "Windows PC";
    if (/Linux/i.test(ua)) return "Linux PC";
    return "Browser Device";
  }

  function showToast(message, durationMs = 3600) {
    let stack = document.getElementById("toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "toast-stack";
      stack.className = "toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    stack.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, durationMs);
  }

  async function apiJson(url, options = {}) {
    const resp = await fetch(url, {
      credentials: "same-origin",
      headers: {
        ...(options.body && !(options.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...(options.headers || {}),
      },
      ...options,
    });
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `Request failed (${resp.status})` };
    }
    if (!resp.ok) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  return {
    formatBytes,
    formatSpeed,
    formatEta,
    formatCountdown,
    escapeHtml,
    statusMeta,
    guessDeviceName,
    showToast,
    apiJson,
  };
})();
