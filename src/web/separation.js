// AI STEM SEPARATOR: song panel, background job tracking, players and model settings.
// Everything here talks to the local Elite Sound V1 service; no audio leaves the computer.

import {openDaw} from "/daw-bridge.js";

const $ = (id) => document.getElementById(id);

const ACTIVE = new Set(["queued", "preparing_audio", "loading_model", "separating", "processing_output", "saving"]);
const STEPS = [
  ["preparing_audio", "Preparing audio"],
  ["loading_model", "Loading separation model"],
  ["separating", "Separating tracks"],
  ["processing_output", "Processing output"],
  ["saving", "Saving stems"],
  ["completed", "Completed"],
];
const STEM_LABELS = {
  vocals: "Vocals", instrumental: "Instrumental", backing_vocals: "Backing Vocals",
  drums: "Drums", bass: "Bass", guitar: "Guitar", piano: "Keyboard / Piano",
  percussion: "Percussion", strings: "Strings", synth: "Synth", brass: "Brass",
  woodwinds: "Woodwinds", fx: "Sound Effects / FX", other: "Other / Remaining instruments",
};
const STATUS_LABELS = {
  queued: "Waiting to start",
  preparing_audio: "Preparing audio",
  loading_model: "Loading separation model",
  separating: "Separating tracks",
  processing_output: "Processing output",
  saving: "Saving stems",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

let ctx = null;
let dialog, chip;
let songwriter = null;      // song shown in the dialog {id,title}
let info = null;            // GET /api/sessions/{id}/separations
let sepStatus = null;       // GET /api/separation/status
let view = "setup";         // setup | progress | results | loading | error
let currentJob = null;      // job shown in the dialog
let selectedJobId = null;
let bgJob = null;           // background job followed while the dialog is closed
let setup = null;
let setupNotice = null;     // {text, tone} from a previous failed job
let panelError = "";
let resultsNote = "";
let players = [];
let pollTimer = null;
let settingsTimer = null;
let panelLoading = false;
const buttonCache = new Map();
const buttonFetching = new Set();

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "on") {
      for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    } else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "attrs") {
      for (const [name, val] of Object.entries(value)) if (val !== null && val !== undefined && val !== false) node.setAttribute(name, val === true ? "" : String(val));
    } else if (key in node) node[key] = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  const add = (child) => {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(add); return; }
    node.append(child && typeof child === "object" && child.nodeType ? child : document.createTextNode(String(child)));
  };
  children.forEach(add);
  return node;
}

async function api(path, data, method = "POST") {
  const options = data === undefined && method === "GET" ? {} : {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data ?? {}),
  };
  const response = await fetch(path, options);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response;
}

function isActive(job) { return Boolean(job && ACTIVE.has(job.status)); }
function modeLabel(mode) { return mode === "multi" ? "Multi-Stem Separation" : "Vocal Separation"; }
function stemLabel(key) { return STEM_LABELS[key] || key; }
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + " GB";
  return (bytes / 1024 ** 2).toFixed(1) + " MB";
}
function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60), s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 min";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}
function formatDate(epoch) {
  if (!Number.isFinite(epoch)) return "";
  try { return new Date(epoch * 1000).toLocaleString(); } catch { return ""; }
}
function qualityLabel(fmt, quality) {
  if (fmt === "mp3") return `${quality} kbps`;
  return `${quality}-bit`;
}
function cleanMessage(message, prefix) {
  let text = String(message || "");
  if (prefix && text.startsWith(prefix)) text = text.slice(prefix.length);
  return text.trim();
}
function latestCompleted(jobs) {
  return (jobs || []).filter((job) => job.status === "completed")
    .sort((a, b) => (b.created || 0) - (a.created || 0))[0] || null;
}
function mergeJob(job) {
  if (!info || String(info.song?.id) !== String(job.song_id)) return;
  info.jobs = info.jobs || [];
  const index = info.jobs.findIndex((item) => item.id === job.id);
  if (index >= 0) info.jobs[index] = job; else info.jobs.push(job);
}
function modelById(id) { return (sepStatus?.models || []).find((model) => model.id === id); }
function stemOptions() { return sepStatus?.stem_options || []; }
function notifyUpdated(songId) {
  window.dispatchEvent(new CustomEvent("ace:separation-updated", { detail: { songId } }));
}

// ------------------------------------------------------------------ custom confirm dialog

function confirmDialog(title, message, confirmLabel = "Confirm") {
  return new Promise((resolve) => {
    const confirm = h("button", { type: "button", class: "primary", text: confirmLabel });
    const cancel = h("button", { type: "button", text: "Cancel", autofocus: true });
    const box = h("dialog", { class: "sep-confirm", attrs: { "aria-labelledby": "sep-confirm-title" } },
      h("h2", { id: "sep-confirm-title", text: title }),
      h("p", { class: "sep-confirm-message", text: message }),
      h("div", { class: "sep-confirm-actions" }, cancel, confirm));
    const finish = (value) => { box.close(); box.remove(); resolve(value); };
    cancel.onclick = () => finish(false);
    confirm.onclick = () => finish(true);
    box.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); });
    box.addEventListener("close", () => { if (box.isConnected) box.remove(); });
    document.body.append(box);
    box.showModal();
    confirm.focus();
  });
}

// ------------------------------------------------------------------ status, restore & sync

async function fetchStatus() {
  const status = await (await api("/api/separation/status", undefined, "GET")).json();
  sepStatus = status;
  return status;
}

export async function syncSongButton(songId) {
  const button = $("song-separate");
  if (!button) return;
  const activeSong = ctx?.getActive?.();
  if (!songId || !activeSong || activeSong.id !== songId || activeSong.status !== "complete") { button.hidden = true; return; }
  button.hidden = false;
  let entry = buttonCache.get(songId);
  if (!entry && !buttonFetching.has(songId)) {
    buttonFetching.add(songId);
    try {
      const data = await (await api(`/api/sessions/${songId}/separations`, undefined, "GET")).json();
      buttonCache.set(songId, summaryEntry(data.jobs || []));
    } catch { /* keep the default label */ }
    buttonFetching.delete(songId);
    if (ctx?.getActive?.()?.id !== songId) return;
    entry = buttonCache.get(songId);
  }
  button.textContent = entry?.label || "Separate Audio";
  button.classList.toggle("has-stems", entry?.label === "View Stems");
}
function summaryEntry(jobs) {
  const completed = jobs.filter((job) => job.status === "completed");
  const active = jobs.find(isActive);
  if (completed.length) return { label: "View Stems" };
  if (active) return { label: "Separating…" };
  return { label: "Separate Audio" };
}

export async function openSeparation(song, { fromChip = false } = {}) {
  if (!song?.id) return;
  if (fromChip) bgJob = null;
  songwriter = { id: song.id, title: song.title || "Untitled" };
  selectedJobId = null;
  currentJob = null;
  panelError = "";
  resultsNote = "";
  setupNotice = null;
  stopPlayers();
  view = "loading";
  minimizeDialog();
  ensureDialog();
  if (!dialog.open) dialog.show();
  updateChip();
  render();
  await loadSongPanel();
}

async function loadSongPanel() {
  panelLoading = true;
  try {
    const statusPromise = fetchStatus().catch(() => sepStatus);
    info = await (await api(`/api/sessions/${songwriter.id}/separations`, undefined, "GET")).json();
    await statusPromise;
    songwriter.title = info.song?.title || songwriter.title;
    const jobs = info.jobs || [];
    const active = jobs.find(isActive);
    const completed = latestCompleted(jobs);
    if (active) {
      currentJob = active; selectedJobId = active.id;
      view = "progress"; ensurePolling();
    } else if (completed) {
      currentJob = completed; selectedJobId = completed.id;
      view = "results"; stopPollingIfIdle();
    } else {
      initSetup();
      const last = jobs[jobs.length - 1];
      if (last && last.status === "failed" && last.error) setupNotice = { text: last.error, tone: "error" };
      else if (last && last.status === "failed") setupNotice = { text: "The last separation failed. Check the models and try again.", tone: "error" };
      else if (last && last.status === "cancelled") setupNotice = { text: "The last separation was cancelled.", tone: "info" };
      currentJob = null;
      view = "setup";
    }
  } catch (error) {
    panelError = cleanMessage(error.message);
    view = "error";
  }
  panelLoading = false;
  render();
}

function initSetup() {
  const supported = stemOptions().filter((option) => option.supported).map((option) => option.key);
  setup = {
    mode: "vocals",
    stems: new Set(supported),
    format: "wav",
    quality: "24",
    device: "auto",
    autoSave: true,
    customDir: info?.default_output_dir || "",
  };
}

function ensureDialog() {
  dialog = $("separation-dialog");
  chip = $("separation-chip");
  if (dialog.dataset.ready) return;
  dialog.dataset.ready = "1";
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeOrMinimize();
  });
  dialog.addEventListener("close", () => {
    stopPlayers();
    if (currentJob && isActive(currentJob)) {
      bgJob = currentJob;
      ensurePolling();
    }
    updateChip();
  });
  if (chip) chip.addEventListener("click", () => {
    if (bgJob) openSeparation({ id: bgJob.song_id, title: bgJob.song_title }, { fromChip: true });
  });
}

function minimizeDialog() {
  if (dialog?.open) dialog.close();
}

function closeOrMinimize() {
  if (currentJob && isActive(currentJob)) {
    stopPlayers();
    minimizeDialog();
    bgJob = currentJob;
    ensurePolling();
    updateChip();
  } else {
    stopPlayers();
    minimizeDialog();
    updateChip();
  }
}

// ------------------------------------------------------------------ polling & background chip

function anyActive() {
  return (currentJob && isActive(currentJob)) || (bgJob && isActive(bgJob));
}
function ensurePolling() {
  if (pollTimer || !anyActive()) return;
  pollTimer = setInterval(pollTick, 650);
  pollTick();
}
function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}
function stopPollingIfIdle() {
  if (!anyActive()) stopPolling();
  updateChip();
}

async function pollTick() {
  try {
    const openHere = dialog?.open;
    if (currentJob && isActive(currentJob) && (openHere || bgJob?.id === currentJob.id)) {
      await refreshJob(currentJob.id, "current");
    }
    if (bgJob && isActive(bgJob) && bgJob.id !== currentJob?.id) {
      await refreshJob(bgJob.id, "background");
    }
  } catch { /* transient status errors keep the last known state */ }
  if (!anyActive()) stopPolling();
  updateChip();
}

async function refreshJob(id, which) {
  const job = await (await api(`/api/separations/${id}`, undefined, "GET")).json();
  if (which === "current" && currentJob?.id === id) {
    const wasActive = isActive(currentJob);
    currentJob = job;
    mergeJob(job);
    if (wasActive && !isActive(job)) {
      onJobFinished(job);
    } else if (dialog?.open && view === "progress" && selectedJobId === id) {
      renderProgress();
    }
    if (job.status === "completed") mergeJob(job);
  } else if (which === "background") {
    bgJob = job;
    mergeJob(job);
    if (!isActive(job)) onBackgroundFinished(job);
  }
}

function onJobFinished(job) {
  if (job.status === "completed") {
    buttonCache.set(job.song_id, { label: "View Stems" });
    notifyUpdated(job.song_id);
  }
  if (dialog?.open) {
    if (songwriter?.id === job.song_id) {
      if (job.status === "completed") {
        selectedJobId = job.id;
        view = "results";
        render();
      } else {
        view = "progress";
        renderProgress();
      }
    }
  } else {
    bgJob = job;
    updateChip();
  }
}

function onBackgroundFinished(job) {
  if (job.status === "completed") {
    buttonCache.set(job.song_id, { label: "View Stems" });
    notifyUpdated(job.song_id);
  }
  updateChip();
}

function updateChip() {
  if (!chip) return;
  const job = bgJob;
  if (dialog?.open || !job || job.status === "cancelled") { chip.hidden = true; return; }
  chip.hidden = false;
  const title = job.song_title || "Song";
  const pct = typeof job.progress === "number" ? ` · ${Math.round(job.progress * 100)}%` : "";
  if (isActive(job)) chip.textContent = `${STATUS_LABELS[job.status] || "Separating"} · ${title}${pct}`;
  else if (job.status === "completed") chip.textContent = `View Stems · ${title}`;
  else if (job.status === "failed") chip.textContent = `Separation failed · ${title}`;
  chip.dataset.state = job.status;
  chip.title = "Open AI Stem Separator";
}

// ------------------------------------------------------------------ dialog shell & header

function render() {
  ensureDialog();
  if (!dialog) return;
  stopPlayers();
  const header = h("header", { class: "sep-head" },
    h("div", {},
      h("span", { class: "sep-kicker", text: "AI STEM SEPARATOR" }),
      h("h2", { id: "sep-dialog-title", text: songwriter?.title || "Separate Audio" })),
    h("button", { type: "button", class: "quiet glyph sep-close", attrs: { "aria-label": "Minimize separation panel", title: "Minimize" }, text: "×", on: { click: closeOrMinimize } }));
  const body = h("div", { class: "sep-body" });
  if (view === "loading" || panelLoading) body.append(h("p", { class: "hint", text: "Loading song and Audio Separation Models…" }));
  else if (view === "error") body.append(errorCard(panelError, true));
  else if (!sepStatus && !info) body.append(errorCard("Could not read the audio separation status.", true));
  else if (view === "setup") renderSetup(body);
  else if (view === "progress") renderProgress(body);
  else if (view === "results") renderResults(body);
  if (dialog.open) dialog.replaceChildren(header, body);
  else dialog.replaceChildren(header, body);
}

function errorCard(message, withClose = false) {
  return h("div", { class: "sep-error-card", attrs: { role: "alert" } },
    h("strong", { text: "Something went wrong" }),
    h("p", { text: cleanMessage(message) || "Unknown error" }),
    withClose ? h("div", { class: "sep-row-buttons" }, h("button", { type: "button", text: "Close", on: { click: closeOrMinimize } })) : null);
}

// ------------------------------------------------------------------ setup view

function renderSetup(body) {
  if (!setup) initSetup();
  const engine = sepStatus?.engine || info?.engine || {};
  const engineOk = engine.installed === true;
  const six = modelById("htdemucs_6s") || (info?.models || []).find((model) => model.id === "htdemucs_6s");
  const four = modelById("htdemucs") || (info?.models || []).find((model) => model.id === "htdemucs");
  const sixInstalled = Boolean(six?.installed);
  const primary = sepStatus?.primary_engine;
  const options = stemOptions();

  // Engine and model notices.
  if (!engineOk) {
    body.append(h("div", { class: "sep-notice error", attrs: { role: "alert" } },
      h("strong", { text: "Separation engine unavailable" }),
      h("p", { text: engine.error || "The Demucs engine is not installed in the Elite Sound V1 Python environment." })));
  }
  if (primary) {
    body.append(h("details", { class: "sep-info-fold" },
      h("summary", { text: "ACE-Step 1.5 Extract — not active" }),
      h("p", { text: primary.requirement || "ACE-Step 1.5 Extract requires a Base model." }),
      h("p", { text: primary.reason || "Your installed generation model is not changed." })));
  }
  if (engineOk && six && !sixInstalled) {
    body.append(h("div", { class: "sep-notice warn" },
      h("strong", { text: "Separation model not installed" }),
      h("p", { text: `Install ${six.label} (${formatBytes(six.size)}) in Settings > Audio Separation Models to enable separation. Your generation model is not affected.` }),
      h("button", { type: "button", class: "sep-small-btn", text: "Open Audio Separation Models", on: { click: openModelsSettings } })));
  } else if (engineOk && !sixInstalled && four?.installed) {
    body.append(h("p", { class: "sep-note", text: "HTDemucs 6-stem is needed for Vocal Separation and for guitar / piano." }));
  }
  if (setupNotice) {
    body.append(h("div", { class: `sep-notice ${setupNotice.tone === "error" ? "error" : "info"}`, attrs: { role: "status" } },
      h("p", { text: setupNotice.text })));
  }

  // --- Mode A / Mode B
  const modeCard = (value, title, description, badge) => h("label", { class: `sep-mode-card${setup.mode === value ? " selected" : ""}` },
    h("input", {
      type: "radio", name: "sep-mode", value, checked: setup.mode === value,
      on: { change: () => { setup.mode = value; render(); } },
    }),
    h("span", { class: "sep-mode-copy" },
      h("span", { class: "sep-mode-title" }, title, badge ? h("span", { class: "sep-pill accent", text: badge }) : null),
      h("span", { class: "sep-mode-desc", text: description })));
  body.append(h("section", { class: "sep-section", attrs: { "aria-label": "Separation mode" } },
    h("h3", { text: "Separation mode" }),
    h("div", { class: "sep-modes" },
      modeCard("vocals", "Vocal Separation", "Separate the song into Vocals and Instrumental. The simplest, recommended option.", "Recommended"),
      modeCard("multi", "Multi-Stem Separation", "Choose individual instruments to isolate. Select one or several stems."))));

  if (setup.mode === "multi") {
    const grid = h("div", { class: "sep-stem-grid" });
    for (const option of options) {
      const checkbox = h("input", {
        type: "checkbox", checked: option.supported && setup.stems.has(option.key), disabled: !option.supported,
        dataset: { key: option.key },
        on: {
          change: (event) => {
            if (event.target.checked) setup.stems.add(option.key); else setup.stems.delete(option.key);
          },
        },
      });
      const label = h("label", { class: `sep-stem-option${option.supported ? "" : " unavailable"}` },
        checkbox,
        h("span", {}, h("span", { class: "sep-stem-name", text: option.label }),
          option.supported ? null : h("small", { text: option.reason || "Not available with the installed engine." })));
      grid.append(label);
    }
    const supportedBoxes = () => [...grid.querySelectorAll('input[type="checkbox"]:not(:disabled)')];
    const selectAll = h("button", { type: "button", class: "sep-small-btn quiet", text: "Select all", on: {
      click: () => { supportedBoxes().forEach((box) => { box.checked = true; setup.stems.add(box.dataset.key); }); },
    } });
    const deselectAll = h("button", { type: "button", class: "sep-small-btn quiet", text: "Deselect all", on: {
      click: () => { supportedBoxes().forEach((box) => { box.checked = false; setup.stems.delete(box.dataset.key); }); },
    } });
    body.append(h("section", { class: "sep-section", attrs: { "aria-label": "Stems" } },
      h("div", { class: "sep-section-head" }, h("h3", { text: "Stems to extract" }),
        h("div", { class: "sep-row-buttons" }, selectAll, deselectAll)),
      grid,
      h("p", { class: "sep-note", text: "Greyed-out stems are not separated individually by Demucs; they stay inside Vocals or Other / Remaining instruments." })));
  }

  // --- Processing options
  const formatSelect = h("select", { attrs: { "aria-label": "Output format" } },
    h("option", { value: "wav", text: "WAV" }),
    h("option", { value: "flac", text: "FLAC" }),
    h("option", { value: "mp3", text: "MP3" }));
  formatSelect.value = setup.format;
  const qualitySelect = h("select", { attrs: { "aria-label": "Output quality" } });
  const fillQuality = () => {
    qualitySelect.replaceChildren();
    const choices = setup.format === "mp3"
      ? [["320", "320 kbps — highest quality"], ["192", "192 kbps — smaller files"]]
      : [["24", "24-bit — highest quality"], ["16", "16-bit — smaller files"]];
    for (const [value, text] of choices) qualitySelect.append(h("option", { value, text }));
    if (!choices.some(([value]) => value === setup.quality)) setup.quality = choices[0][0];
    qualitySelect.value = setup.quality;
  };
  fillQuality();
  formatSelect.onchange = () => { setup.format = formatSelect.value; fillQuality(); };
  qualitySelect.onchange = () => { setup.quality = qualitySelect.value; };

  const destination = h("input", {
    type: "text", value: setup.autoSave ? info.default_output_dir : setup.customDir, dir: "ltr", spellcheck: false, autocomplete: "off",
    disabled: setup.autoSave, attrs: { "aria-label": "Output folder" },
    on: { input: (event) => { setup.customDir = event.target.value; } },
  });
  const defaultPath = info.default_output_dir || "";
  const rootPath = info.output_root || sepStatus?.output_root || "";
  const autoSave = h("input", { type: "checkbox", checked: setup.autoSave, on: { change: (event) => {
    setup.autoSave = event.target.checked;
    if (setup.autoSave) { destination.value = defaultPath; destination.disabled = true; }
    else { destination.value = setup.customDir || defaultPath; if (!setup.customDir) setup.customDir = destination.value; destination.disabled = false; destination.focus(); }
  } } });
  const preserve = h("input", { type: "checkbox", checked: true, disabled: true });
  const deviceSelect = h("select", { attrs: { "aria-label": "Processing device" } },
    h("option", { value: "auto", text: "Automatic — GPU when enough memory is free, otherwise CPU" }),
    h("option", { value: "cuda", text: "GPU (NVIDIA CUDA)" }),
    h("option", { value: "cpu", text: "CPU only — slower, lower memory" }));
  deviceSelect.value = setup.device;
  deviceSelect.onchange = () => { setup.device = deviceSelect.value; };

  const estimate = info.estimated_seconds
    ? h("p", { class: "sep-note", text: `Estimated processing time: about ${formatDuration(info.estimated_seconds)} (song length ${formatDuration(info.song?.seconds)}). An estimate only; time depends on the hardware and selected stems.` })
    : null;

  body.append(h("section", { class: "sep-section", attrs: { "aria-label": "Processing options" } },
    h("h3", { text: "Processing options" }),
    h("div", { class: "sep-fields" },
      h("label", {}, h("span", { text: "Output format" }), formatSelect),
      h("label", {}, h("span", { text: "Quality" }), qualitySelect)),
    h("label", { class: "sep-field-block" }, h("span", { text: "Output destination" }), destination,
      h("small", { class: "sep-note", text: setup.autoSave
        ? `Default folder: ${info.default_relative_dir || "Title/stems"} (relative to the Elite Sound V1 output folder).`
        : `Folder relative to ${rootPath} or an absolute path. Path traversal is rejected.` })),
    h("label", { class: "sep-check" }, autoSave,
      h("span", {}, h("span", { text: "Automatically save in a folder associated with the original song" }),
        h("small", { text: "Title/stems/ inside the Elite Sound V1 output folder." }))),
    h("label", { class: "sep-check" }, preserve,
      h("span", {}, h("span", { text: "Preserve the original song" }),
        h("small", { text: "Always on. The original generated song is never modified, moved or overwritten." }))),
    h("label", { class: "sep-field-block" }, h("span", { text: "Processing device" }), deviceSelect,
      h("small", { class: "sep-note", text: hardwareSummary(sepStatus?.hardware) })),
    estimate));

  const setupError = h("p", { class: "sep-inline-error", attrs: { role: "alert" } });
  if (panelError) setupError.textContent = panelError;
  if (setupNotice?.tone === "error") setupError.textContent = "";

  const canStart = engineOk && sixInstalled;
  const startButton = h("button", {
    type: "button", class: "primary sep-start", disabled: !canStart, text: "SEPARATE AUDIO",
    on: { click: () => submitSetup(startButton, setupError) },
  });
  const hasCompleted = Boolean(latestCompleted(info?.jobs));
  const footer = h("div", { class: "sep-setup-footer" },
    h("div", { class: "sep-start-row" },
      startButton,
      hasCompleted ? h("button", { type: "button", class: "quiet", text: "Back to results", on: { click: () => {
        const done = latestCompleted(info.jobs); currentJob = done; selectedJobId = done.id; view = "results"; render();
      } } }) : null),
    setupError,
    h("p", { class: "sep-note sep-footer-note", text: canStart
      ? "The song stays untouched. Stems are processed locally by Demucs; nothing is uploaded."
      : engineOk ? "Install the HTDemucs 6-stem model in Settings > Audio Separation Models to start." : "The separation engine is unavailable in this installation." }));
  body.append(footer);
}

function hardwareSummary(hardware) {
  const fallback = "Automatic: uses an NVIDIA GPU when enough memory is free, otherwise CPU. Processing device can be changed below.";
  if (!hardware || typeof hardware !== "object") return fallback;
  const parts = [];
  const gpus = Array.isArray(hardware.gpus) ? hardware.gpus : [];
  for (const gpu of gpus) {
    let label = gpu?.name || gpu?.device_name || "GPU";
    if (Number.isFinite(gpu?.total_bytes) && gpu.total_bytes > 0) {
      label += ` (${(gpu.total_bytes / 1024 ** 3).toFixed(1)} GB VRAM)`;
    }
    parts.push(label);
  }
  if (!gpus.length) {
    const devices = Array.isArray(hardware.devices) ? hardware.devices : [];
    for (const device of devices) {
      if (typeof device === "string") parts.push(device);
      else if (device?.name) parts.push(device.name);
      else if (device?.device_name) parts.push(device.device_name);
    }
    if (!parts.length) {
      if (typeof hardware.gpu === "string") parts.push(hardware.gpu);
      else if (typeof hardware.gpu_name === "string") parts.push(hardware.gpu_name);
    }
  }
  if (hardware.cuda_available === false) return "CUDA not detected; CPU fallback available. Automatic mode uses CPU on this computer.";
  const detected = parts.length ? `${parts.join(" · ")}. ` : "";
  if (!detected && hardware.note) return `${hardware.note} Automatic mode uses the GPU when enough VRAM is free, otherwise CPU.`;
  return `${detected}Automatic mode uses CUDA when at least 1.8 GB of VRAM is free; otherwise it falls back to CPU.`;
}

async function submitSetup(button, errorBox) {
  errorBox.textContent = "";
  setupNotice = null;
  if (!setup) return;
  const mode = setup.mode;
  let stems = null;
  if (mode === "multi") {
    const order = stemOptions().filter((option) => option.supported).map((option) => option.key);
    stems = order.filter((key) => setup.stems.has(key));
    if (!stems.length) { errorBox.textContent = "Select at least one stem to separate."; return; }
  }
  let outputDir;
  if (setup.autoSave) outputDir = info.default_output_dir;
  else {
    outputDir = (setup.customDir || "").trim();
    if (!outputDir) { errorBox.textContent = "Enter an output folder or enable automatic saving."; return; }
  }
  const payload = {
    mode, format: setup.format, quality: setup.quality, device: setup.device,
    auto_save: setup.autoSave, preserve_original: true, output_dir: outputDir,
  };
  if (stems) payload.stems = stems;
  const previousLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Starting…";
  try {
    await createJob(payload, errorBox, button);
  } catch (error) {
    button.disabled = false;
    button.textContent = previousLabel;
    const message = String(error.message || "");
    if (message.startsWith("FILES_EXIST:")) {
      const files = cleanMessage(message, "FILES_EXIST:");
      const overwrite = await confirmDialog("Overwrite existing stem files?",
        `These files already exist:\n\n${files}\n\nOverwrite them? The original song will not be changed.`, "Overwrite");
      if (overwrite) {
        button.disabled = true;
        button.textContent = "Starting…";
        try {
          await createJob({ ...payload, overwrite: true }, errorBox, button);
        } catch (secondError) {
          button.disabled = false;
          button.textContent = previousLabel;
          showSetupError(errorBox, secondError.message);
        }
      } else {
        button.disabled = false;
        button.textContent = previousLabel;
      }
    } else if (message.startsWith("MODEL_MISSING:")) {
      showSetupError(errorBox, message);
      if (!errorBox.querySelector("button")) {
        errorBox.append(" ", h("button", { type: "button", class: "sep-small-btn", text: "Open Audio Separation Models", on: { click: openModelsSettings } }));
      }
    } else {
      showSetupError(errorBox, message);
    }
  }
}

function showSetupError(errorBox, message) {
  const cleaned = String(message || "");
  if (cleaned.startsWith("MODEL_MISSING:")) errorBox.textContent = cleanMessage(cleaned, "MODEL_MISSING:");
  else if (cleaned.startsWith("FILES_EXIST:")) errorBox.textContent = cleanMessage(cleaned, "FILES_EXIST:");
  else errorBox.textContent = cleanMessage(cleaned);
  if (cleaned.startsWith("MODEL_MISSING:")) {
    errorBox.append(" ", h("button", { type: "button", class: "sep-small-btn", text: "Open Audio Separation Models", on: { click: openModelsSettings } }));
  }
}

async function createJob(payload, errorBox, button) {
  const job = await (await api(`/api/sessions/${songwriter.id}/separations`, payload)).json();
  currentJob = job;
  selectedJobId = job.id;
  bgJob = null;
  mergeJob(job);
  buttonCache.set(songwriter.id, { label: "Separating…" });
  notifyUpdated(songwriter.id);
  view = "progress";
  panelError = "";
  render();
  ensurePolling();
}

function openModelsSettings() {
  const opener = $("settings-open");
  if (opener) opener.click();
  setTimeout(() => {
    refreshSeparationSettings();
    const section = $("separation-settings");
    if (section) section.scrollIntoView({ block: "start" });
  }, 60);
}

// ------------------------------------------------------------------ progress view

function stageIndex(job) {
  switch (job?.status) {
    case "preparing_audio": return 0;
    case "loading_model": return 1;
    case "separating": return 2;
    case "processing_output": return 3;
    case "saving": return 4;
    case "completed": return 5;
    default: return -1;
  }
}

function renderProgress(body) {
  if (!currentJob) return;
  const job = currentJob;
  const failed = job.status === "failed" || job.status === "cancelled";
  const done = job.status === "completed";
  if (done) { view = "results"; renderResults(body); return; }
  const stems = (job.requested_stems || []).map(stemLabel);
  const index = stageIndex(job);

  const top = h("section", { class: "sep-job-card" },
    h("div", { class: "sep-job-top" },
      h("div", {},
        h("h3", { text: job.song_title || songwriter?.title || "Song" }),
        h("p", { class: "sep-job-sub", text: `${modeLabel(job.mode)} · ${stems.join(", ")}` })),
      h("span", { class: `sep-pill ${failed ? "bad" : done ? "ok" : "live"}`, text: STATUS_LABELS[job.status] || job.status })),
    h("p", { class: "sep-job-meta", text: `${(job.format || "").toUpperCase()} ${qualityLabel(job.format, job.quality)} · ${job.model_label || job.model || "Demucs"} · ${job.engine || "demucs"}${job.device_name ? " · " + job.device_name : job.device_used ? " · " + job.device_used : ""}` }),
    h("p", { class: "sep-job-meta", text: `Output: ${job.output_dir || ""}` }));

  if (failed) {
    body.append(top);
    const cancelled = job.status === "cancelled";
    body.append(h("div", { class: `sep-notice ${cancelled ? "info" : "error"}`, attrs: { role: "alert" } },
      h("strong", { text: cancelled ? "Separation cancelled" : "Separation failed" }),
      h("p", { text: cancelled ? "No stem files were saved for this job." : (cleanMessage(job.error) || "The separation worker stopped unexpectedly.") }),
      job.error && String(job.error).startsWith("MODEL_MISSING:") ? h("button", { type: "button", class: "sep-small-btn", text: "Open Audio Separation Models", on: { click: openModelsSettings } }) : null));
    body.append(h("div", { class: "sep-row-buttons sep-progress-actions" },
      h("button", { type: "button", class: "primary", text: "Start a new separation", on: { click: () => {
        initSetup(); setupNotice = null; panelError = ""; currentJob = null; selectedJobId = null; view = "setup"; render();
      } } }),
      h("button", { type: "button", class: "quiet", text: "Close", on: { click: closeOrMinimize } })));
    return;
  }

  // Real progress only while the engine reports it; every other stage is indeterminate.
  const realProgress = job.status === "separating" && typeof job.progress === "number" && Number.isFinite(job.progress);
  const progressPercent = realProgress ? Math.max(0, Math.min(100, Math.round(job.progress * 100))) : null;
  const bar = realProgress
    ? h("div", { class: "sep-bar determinate", attrs: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(progressPercent), "aria-label": "Separation progress" } },
        h("span", { style: { width: `${progressPercent}%` } }))
    : h("div", { class: "sep-bar indeterminate", attrs: { role: "progressbar", "aria-label": "Separation in progress; progress not reported for this stage" } },
        h("span", {}));
  const progressLine = h("div", { class: "sep-progress-line" },
    h("span", { text: STATUS_LABELS[job.status] || job.status }),
    h("span", { class: "figures", text: realProgress ? `${progressPercent}%` : "Working…" }));

  const steps = h("ol", { class: "sep-steps" });
  STEPS.forEach(([key, label], i) => {
    const state = index > i ? "done" : index === i ? "active" : "pending";
    const item = h("li", { class: state },
      h("span", { class: "sep-step-dot", text: state === "done" ? "✓" : String(i + 1) }),
      h("span", { text: label }),
      state === "active" ? h("span", { class: "sep-step-state", text: "In progress" }) : state === "done" ? h("span", { class: "sep-step-state", text: "Done" }) : null);
    if (key === "separating" && state === "active" && realProgress) item.querySelector(".sep-step-state").textContent = `${progressPercent}%`;
    steps.append(item);
  });

  const warnings = (job.warnings || []).length
    ? h("ul", { class: "sep-warnings" }, ...(job.warnings || []).map((warning) => h("li", { text: warning })))
    : null;

  body.append(top,
    h("section", { class: "sep-progress-card", attrs: { "aria-live": "polite" } },
      progressLine, bar, steps, warnings,
      h("p", { class: "sep-note", text: realProgress
        ? "Progress comes from the separation engine. You can keep using Elite Sound V1 while it runs."
        : "This stage does not report a percentage; the indicator shows that the worker is active." }),
      h("p", { class: "sep-note", text: `Elapsed: ${formatDuration(job.elapsed || (job.started ? Math.max(0, Date.now() / 1000 - job.started) : 0))}${job.device_name ? " · " + job.device_name : ""}` })),
    h("div", { class: "sep-row-buttons sep-progress-actions" },
      h("button", { type: "button", class: "sep-danger-btn", text: "Cancel separation", on: { click: async (event) => {
        const cancelButton = event.currentTarget;
        cancelButton.disabled = true; cancelButton.textContent = "Cancelling…";
        try {
          currentJob = await (await api(`/api/separations/${job.id}/cancel`, {})).json();
          mergeJob(currentJob);
          render();
        } catch (error) {
          cancelButton.disabled = false; cancelButton.textContent = "Cancel separation";
          panelNotice(body, cleanMessage(error.message));
        }
      } } }),
      h("button", { type: "button", class: "quiet", text: "Minimize and continue in background", on: { click: closeOrMinimize } })));
  panelError = "";
}

function panelNotice(body, message) {
  let note = body.querySelector(".sep-panel-note");
  if (!note) { note = h("p", { class: "sep-panel-note sep-inline-error", attrs: { role: "alert" } }); body.append(note); }
  note.textContent = message;
}

// ------------------------------------------------------------------ results view

function stopPlayers() {
  for (const entry of players) {
    try { entry.audio.pause(); entry.audio.removeAttribute("src"); entry.audio.load(); } catch { /* already gone */ }
  }
  players = [];
}

function pauseOtherPlayers(audio) {
  for (const entry of players) if (entry.audio !== audio && !entry.audio.paused) entry.audio.pause();
}

function makePlayer(url, label) {
  const audio = h("audio", { preload: "metadata", attrs: { "aria-label": `${label} player` } });
  audio.src = url;
  const playButton = h("button", { type: "button", class: "sep-play", text: "Play", attrs: { "aria-label": `Play ${label}` } });
  const seek = h("input", { type: "range", min: "0", max: "1000", step: "1", value: "0", class: "sep-seek", disabled: true, attrs: { "aria-label": `Seek ${label}` } });
  const time = h("span", { class: "figures sep-time", text: "0:00 / 0:00" });
  const volume = h("input", { type: "range", min: "0", max: "100", step: "1", value: "100", class: "sep-vol", attrs: { "aria-label": `Volume for ${label}`, title: "Volume" } });
  const error = h("span", { class: "sep-inline-error sep-audio-error", attrs: { role: "status" } });
  let seeking = false;
  const updateTime = () => {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    time.textContent = `${formatTime(audio.currentTime)} / ${formatTime(duration)}`;
    if (!seeking && duration > 0) seek.value = String(Math.round((audio.currentTime / duration) * 1000));
  };
  const setPlaying = (playing) => {
    playButton.textContent = playing ? "Pause" : "Play";
    playButton.setAttribute("aria-label", `${playing ? "Pause" : "Play"} ${label}`);
    playButton.classList.toggle("playing", playing);
  };
  playButton.onclick = () => {
    error.textContent = "";
    if (audio.paused) {
      pauseOtherPlayers(audio);
      const promise = audio.play();
      if (promise?.catch) promise.catch((failure) => { error.textContent = "This browser could not play the file: " + (failure.message || "unsupported format"); });
    } else audio.pause();
  };
  audio.addEventListener("play", () => { pauseOtherPlayers(audio); setPlaying(true); });
  audio.addEventListener("pause", () => setPlaying(false));
  audio.addEventListener("ended", () => { setPlaying(false); audio.currentTime = 0; updateTime(); });
  audio.addEventListener("loadedmetadata", () => { seek.disabled = false; updateTime(); });
  audio.addEventListener("durationchange", updateTime);
  audio.addEventListener("timeupdate", updateTime);
  audio.addEventListener("error", () => { if (audio.getAttribute("src")) error.textContent = "The audio file could not be loaded from the local service."; });
  seek.addEventListener("input", () => { seeking = true; if (Number.isFinite(audio.duration) && audio.duration > 0) { audio.currentTime = (Number(seek.value) / 1000) * audio.duration; updateTime(); } });
  seek.addEventListener("change", () => { seeking = false; });
  volume.addEventListener("input", () => { audio.volume = Math.max(0, Math.min(1, Number(volume.value) / 100)); });
  players.push({ audio });
  return h("div", { class: "sep-player" },
    h("div", { class: "sep-player-row" },
      playButton,
      seek,
      time),
    h("div", { class: "sep-player-row sep-player-bottom" },
      h("span", { class: "sep-vol-label", text: "Vol" }), volume, error));
}

function stemCard(stem, job, prominent = false) {
  const card = h("article", { class: `sep-stem-card${prominent ? " prominent" : ""}` },
    h("div", { class: "sep-stem-head" },
      h("h3", { text: stem.label || stemLabel(stem.key) }),
      h("span", { class: "sep-pill", text: (stem.format || job.format || "").toUpperCase() })),
    makePlayer(stem.url, stem.label || stemLabel(stem.key)),
    h("div", { class: "sep-stem-meta" },
      h("span", { text: `${(stem.format || job.format || "").toUpperCase()} · ${qualityLabel(job.format, job.quality)} · ${Number.isFinite(stem.sample_rate) ? (stem.sample_rate / 1000).toFixed(1) + " kHz" : ""}${stem.channels ? " · " + (stem.channels === 2 ? "Stereo" : stem.channels === 1 ? "Mono" : stem.channels + " ch") : ""} · ${formatBytes(stem.bytes)}` }),
      h("span", { class: "sep-path", text: `File: ${stem.path || stem.file || ""}`, attrs: { title: stem.path || stem.file || "", dir: "ltr" } })),
    h("div", { class: "sep-stem-actions" },
      h("a", { class: "sep-btn sep-download", href: stem.download || `${stem.url}?download=1`, attrs: { download: "" }, text: `Download ${stem.label || stemLabel(stem.key)}` })));
  return card;
}

function selectJob(jobId) {
  const job = (info?.jobs || []).find((item) => item.id === jobId);
  if (!job) return;
  currentJob = job; selectedJobId = job.id; resultsNote = ""; view = "results"; render();
}

function renderResults(body) {
  if (!currentJob) return;
  const job = currentJob;
  const stems = job.stems || [];
  if (!stems.length) {
    body.append(errorCard("This separation has no saved stems on record.", true));
    return;
  }
  const completed = (info?.jobs || []).filter((item) => item.status === "completed")
    .sort((a, b) => (b.created || 0) - (a.created || 0));
  const vocals = stems.find((stem) => stem.key === "vocals");
  const instrumental = stems.find((stem) => stem.key === "instrumental");
  const rest = stems.filter((stem) => stem.key !== "vocals" && stem.key !== "instrumental");

  const headerCard = h("section", { class: "sep-result-summary" },
    h("div", { class: "sep-job-top" },
      h("div", {},
        h("h3", { text: job.song_title || songwriter?.title || "Song" }),
        h("p", { class: "sep-job-sub", text: `${modeLabel(job.mode)} · ${stems.map((stem) => stem.label || stemLabel(stem.key)).join(", ")}` })),
      h("span", { class: "sep-pill ok", text: "Completed" })),
    h("p", { class: "sep-job-meta", text: `Engine: ${job.engine || "demucs"} ${job.engine_version || ""} · Model: ${job.model_label || job.model} · ${(job.format || "").toUpperCase()} ${qualityLabel(job.format, job.quality)} · ${formatDate(job.finished || job.created)}` }),
    h("p", { class: "sep-job-meta", text: `Output folder: ${job.output_dir || ""}` }),
    h("div", { class: "sep-result-actions" },
      h("a", { class: "sep-btn primary", href: `/api/separations/${encodeURIComponent(job.id)}/zip`, attrs: { download: "" }, text: "Download All Stems (ZIP)" }),
      h("button", { type: "button", class: "sep-btn", text: "Open in DAW", on: { click: () => openDaw({ jobId: job.id, songId: job.song_id, title: job.song_title || songwriter?.title || "" }) } }),
      h("button", { type: "button", class: "sep-btn", text: "Open Output Folder", on: { click: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const result = await (await api(`/api/separations/${job.id}/open-folder`, {})).json();
          resultsNote = `Opened output folder: ${result.path || job.output_dir}`;
        } catch (error) { resultsNote = cleanMessage(error.message); }
        button.disabled = false;
        const note = body.querySelector(".sep-results-note");
        if (note) note.textContent = resultsNote;
      } } }),
      h("button", { type: "button", class: "sep-btn", text: "New Separation", on: { click: () => {
        initSetup(); setupNotice = null; panelError = ""; selectedJobId = null; view = "setup"; render();
      } } })));
  body.append(headerCard);
  if (completed.length > 1) {
    const select = h("select", { attrs: { "aria-label": "Previous separations" }, on: { change: () => selectJob(select.value) } },
      ...completed.map((item) => h("option", { value: item.id, text: `${formatDate(item.created)} · ${modeLabel(item.mode)} · ${(item.stems || []).map((stem) => stem.label || stemLabel(stem.key)).join(", ")} · ${(item.format || "").toUpperCase()}` })));
    select.value = job.id;
    body.append(h("label", { class: "sep-history-select" }, h("span", { text: "Separation history" }), select));
  }
  const note = h("p", { class: "sep-note sep-results-note", attrs: { role: "status" } });
  if (resultsNote) note.textContent = resultsNote;
  body.append(note);

  if (vocals && instrumental) {
    body.append(h("section", { class: "sep-priority", attrs: { "aria-label": "Vocals and Instrumental" } },
      stemCard(vocals, job, true), stemCard(instrumental, job, true)));
  } else {
    if (vocals) body.append(stemCard(vocals, job, true));
    if (instrumental) body.append(stemCard(instrumental, job, true));
  }
  if (rest.length) {
    body.append(h("section", { class: "sep-other-stems", attrs: { "aria-label": "Individual stems" } },
      h("h3", { class: "sep-subhead", text: "Individual stems" }),
      ...rest.map((stem) => stemCard(stem, job, false))));
  }
  if (job.original?.url) {
    const originalCard = h("article", { class: "sep-stem-card sep-original-card" },
      h("div", { class: "sep-stem-head" },
        h("h3", { text: "Original song (unchanged)" }),
        h("span", { class: "sep-pill", text: "WAV" })),
      makePlayer(job.original.url, "Original song"),
      h("div", { class: "sep-stem-meta" },
        h("span", { text: `Private copy of the original audio · ${formatBytes(job.original.bytes)}` })),
      h("div", { class: "sep-stem-actions" },
        h("a", { class: "sep-btn sep-download", href: job.original.download || `${job.original.url}?download=1`, attrs: { download: "" }, text: "Download original copy" })));
    body.append(originalCard);
  }
}

// ------------------------------------------------------------------ settings: Audio Separation Models

function renderSettings(status) {
  const root = $("sep-settings-body");
  if (!root) return;
  root.replaceChildren();
  const engine = status.engine || {};
  const models = status.models || [];
  const downloads = status.downloads || {};
  const engineOk = engine.installed === true;
  root.append(h("div", { class: "sep-settings-engine" },
    h("span", { class: `sep-badge ${engineOk ? "ok" : "bad"}`, text: engineOk ? "Engine installed" : "Engine unavailable" }),
    h("span", { text: engineOk ? `Demucs ${engine.version || ""}` : (engine.error || "Demucs is not installed in the Elite Sound V1 Python environment.") })));
  if (status.primary_engine) {
    root.append(h("details", { class: "sep-info-fold" },
      h("summary", { text: "ACE-Step 1.5 Extract (requires a Base model)" }),
      h("p", { text: status.primary_engine.requirement || "" }),
      h("p", { text: status.primary_engine.reason || "" }),
      h("p", { class: "sep-note", text: "Your installed Flash / Turbo generation model is not switched or replaced." })));
  }
  root.append(h("p", { class: "sep-note", text: hardwareSummary(status.hardware) }));
  root.append(h("p", { class: "sep-note", text: "Models are stored locally under " + (status.models_root || "the Elite Sound V1 models folder") + ". Downloads are verified with SHA-256 and never start without confirmation." }));

  for (const model of models) {
    const seen = downloads[model.id];
    const downloading = seen?.status === "downloading";
    const failed = seen?.status === "failed";
    const card = h("div", { class: `sep-model-card${model.installed ? " installed" : ""}` },
      h("div", { class: "sep-model-head" },
        h("strong", { text: model.label }),
        h("span", { class: `sep-badge ${model.installed ? "ok" : "muted"}`, text: downloading ? "Downloading…" : model.installed ? "Installed" : "Not installed" })),
      h("p", { class: "sep-model-desc", text: model.description || "" }),
      h("div", { class: "sep-model-facts" },
        h("span", { text: `Size: ${formatBytes(model.size)}` }),
        h("span", { text: "GPU: NVIDIA CUDA when available · CPU fallback" }),
        h("span", { text: `Modes: ${(model.modes || []).map(modeLabel).join(" · ")}` })),
      downloading ? h("div", { class: "sep-download-progress" },
        h("div", { class: "sep-bar determinate" }, h("span", { style: { width: `${Math.round((seen.fraction || 0) * 100)}%` } })),
        h("span", { class: "figures", text: `${formatBytes(seen.bytes || 0)} / ${formatBytes(seen.total || model.size)} · ${Math.round((seen.fraction || 0) * 100)}%` })) : null,
      failed ? h("p", { class: "sep-inline-error", text: seen.error || "The download failed." }) : null,
      h("div", { class: "sep-model-actions" },
        !model.installed
          ? h("button", { type: "button", class: "primary sep-small-btn", disabled: !engineOk || downloading, text: `Install (${formatBytes(model.size)})`, on: { click: () => installModel(model) } })
          : h("button", { type: "button", class: "sep-small-btn", disabled: downloading, text: "Update", on: { click: () => updateModel(model) } }),
        model.installed
          ? h("button", { type: "button", class: "sep-small-btn quiet sep-danger-text", disabled: downloading, text: "Remove", on: { click: () => removeModel(model) } })
          : null));
    root.append(card);
  }
  const missing = models.filter((model) => !model.installed && !(downloads[model.id]?.status === "downloading"));
  if (missing.length > 1) {
    const total = missing.reduce((sum, model) => sum + (model.size || 0), 0);
    root.append(h("button", { type: "button", class: "primary sep-small-btn", disabled: !engineOk, text: `Install both models (${formatBytes(total)})`, on: { click: () => installAll(missing, total) } }));
  }
  if (!engineOk) {
    root.append(h("p", { class: "sep-note", text: "The Demucs Python package is missing from Elite Sound V1's managed environment. See docs/SEPARATION.md for the setup command." }));
  }
}

function setSettingsNote(message, error = false) {
  const note = $("sep-settings-note");
  if (!note) return;
  note.textContent = message || "";
  note.classList.toggle("sep-inline-error", Boolean(error));
}

function startSettingsWatch() {
  if (settingsTimer) return;
  settingsTimer = setInterval(async () => {
    try {
      const status = await fetchStatus();
      renderSettings(status);
      const busy = Object.values(status.downloads || {}).some((entry) => entry.status === "downloading");
      if (!busy) stopSettingsWatch();
      if (!busy && $("settings-dialog")?.open && $("separation-dialog")?.open && view === "setup") render();
    } catch { /* keep polling */ }
  }, 800);
}
function stopSettingsWatch() {
  if (settingsTimer) { clearInterval(settingsTimer); settingsTimer = null; }
}

async function refreshSeparationSettings() {
  try {
    const status = await fetchStatus();
    renderSettings(status);
    const busy = Object.values(status.downloads || {}).some((entry) => entry.status === "downloading");
    if (busy) startSettingsWatch(); else stopSettingsWatch();
    if ($("separation-dialog")?.open && view === "setup") render();
  } catch (error) { setSettingsNote(cleanMessage(error.message), true); }
}

async function installModel(model) {
  const freeNote = Math.ceil(model.size * 1.15 + 64 * 1024 * 1024);
  const ok = await confirmDialog(`Download ${model.label}?`,
    `Approximate download size: ${formatBytes(model.size)}.\nRequired disk space: about ${formatBytes(freeNote)} (model plus 64 MB safety margin).\n\nSaved to: ${sepStatus?.models_root || "the Elite Sound V1 models folder"}\n\nDownload now from Hugging Face?`, "Download and install");
  if (!ok) return;
  await modelAction({ action: "install", model: model.id, confirm: true }, model.label);
}
async function updateModel(model) {
  const ok = await confirmDialog(`Update ${model.label}?`,
    `Elite Sound V1 verifies the model files (${formatBytes(model.size)}). Missing or damaged files are downloaded again after confirmation. If they are valid, no download starts.`, "Check and update");
  if (!ok) return;
  await modelAction({ action: "update", model: model.id, confirm: true }, model.label);
}
async function installAll(missing, total) {
  const required = Math.ceil(total * 1.15 + 64 * 1024 * 1024);
  const ok = await confirmDialog("Download all separation models?",
    `Approximate download size: ${formatBytes(total)} (${missing.map((model) => model.label).join(" + ")}).\nRequired disk space: about ${formatBytes(required)} (models plus 64 MB safety margin).\n\nSaved to: ${sepStatus?.models_root || "the Elite Sound V1 models folder"}\n\nDownload now from Hugging Face?`, "Download both models");
  if (!ok) return;
  await modelAction({ action: "install", model: "all", confirm: true }, `${missing.length} models`);
}
async function modelAction(payload, label) {
  setSettingsNote(`Starting ${label}…`);
  try {
    const result = await (await api("/api/separation/models", payload)).json();
    if (result.up_to_date) setSettingsNote(`${label} is already installed and up to date.`);
    else setSettingsNote(`Downloading ${label}…`);
  } catch (error) {
    setSettingsNote(cleanMessage(error.message), true);
  }
  await refreshSeparationSettings();
  startSettingsWatch();
}
async function removeModel(model) {
  const ok = await confirmDialog(`Remove ${model.label}?`,
    `This removes the ${formatBytes(model.size)} model files from the computer. Stems already extracted stay untouched. You can install the model again later.`, "Remove model");
  if (!ok) return;
  setSettingsNote(`Removing ${model.label}…`);
  try {
    await api("/api/separation/models", { action: "remove", model: model.id, confirm: true });
    setSettingsNote(`${model.label} removed.`);
  } catch (error) { setSettingsNote(cleanMessage(error.message), true); }
  await refreshSeparationSettings();
}

// ------------------------------------------------------------------ init

export function initSeparation(context) {
  ctx = context || {};
  ensureDialog();
  const songButton = $("song-separate");
  if (songButton) {
    songButton.addEventListener("click", () => {
      const activeSong = ctx.getActive?.();
      if (activeSong?.id) openSeparation({ id: activeSong.id, title: activeSong.song?.title || "Song" });
    });
  }
  window.addEventListener("ace:separation-updated", (event) => {
    const songId = event.detail?.songId;
    if (songId && currentJob?.song_id === songId && currentJob.status === "completed") buttonCache.set(songId, { label: "View Stems" });
    ctx.onUpdated?.(event);
  });
  const settingsOpen = $("settings-open");
  if (settingsOpen) settingsOpen.addEventListener("click", () => {
    setTimeout(() => {
      refreshSeparationSettings();
      const section = $("separation-settings");
      if (section) section.scrollIntoView({ block: "start" });
    }, 80);
  });
  const settingsDialog = $("settings-dialog");
  if (settingsDialog) settingsDialog.addEventListener("close", () => {
    stopSettingsWatch();
    if (dialog?.open && view === "setup") refreshSeparationSettings();
    if (chip && !dialog?.open) updateChip();
  });
  // Restore a job that is still running (or just finished) after a page refresh.
  fetchStatus().then((status) => {
    renderSettings(status);
    if (status.active_job && isActive(status.active_job)) {
      bgJob = status.active_job;
      ensurePolling();
      updateChip();
    }
  }).catch(() => {});
}
