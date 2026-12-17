// Elite Sound DAW: a simplified multitrack editor for stems and imported audio.
// Everything runs locally in the browser; no audio leaves the computer.

const $ = (id) => document.getElementById(id);
const COLORS = ["#7c5cff", "#3ef2c5", "#ff8a5c", "#ffd166", "#ff6b8a", "#5cc8ff", "#b06bff", "#8ee06b", "#f78bd8", "#f2c14e"];
const STEM_COLORS = {
  vocals: "#ff8a5c",
  instrumental: "#7c5cff",
  drums: "#3ef2c5",
  bass: "#ffd166",
  guitar: "#ff6b8a",
  piano: "#5cc8ff",
  other: "#b06bff",
};

// ===== Built-in FX plugins =====
function makeImpulseResponse(ctx, seconds) {
  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * seconds));
  const buffer = ctx.createBuffer(2, length, sr);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.5);
  }
  return buffer;
}

function makeDistortionCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  const k = Math.max(0, Math.min(100, amount)) * 10;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

const PLUGIN_TYPES = [
  { type: "eq3", label: "EQ 3 bandas" },
  { type: "compressor", label: "Compresor" },
  { type: "reverb", label: "Reverb" },
  { type: "delay", label: "Delay" },
  { type: "chorus", label: "Chorus" },
  { type: "flanger", label: "Flanger" },
  { type: "distortion", label: "Distorsión" },
  { type: "filter", label: "Filtro" },
  { type: "tremolo", label: "Tremolo" },
  { type: "limiter", label: "Limiter" },
];

function createPluginNodes(ctx, cfg) {
  const p = cfg.params || {};
  switch (cfg.type) {
    case "eq3": {
      const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 200; low.gain.value = p.low ?? 0;
      const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1000; mid.Q.value = 1; mid.gain.value = p.mid ?? 0;
      const high = ctx.createBiquadFilter(); high.type = "highshelf"; high.frequency.value = 5000; high.gain.value = p.high ?? 0;
      low.connect(mid); mid.connect(high);
      return { input: low, output: high, params: { low: [{param: low.gain}], mid: [{param: mid.gain}], high: [{param: high.gain}] } };
    }
    case "compressor": {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = p.threshold ?? -24; c.knee.value = p.knee ?? 12; c.ratio.value = p.ratio ?? 4;
      c.attack.value = p.attack ?? 0.003; c.release.value = p.release ?? 0.25;
      return { input: c, output: c, params: { threshold: [{param: c.threshold}], knee: [{param: c.knee}], ratio: [{param: c.ratio}], attack: [{param: c.attack}], release: [{param: c.release}] } };
    }
    case "reverb": {
      const convolver = ctx.createConvolver();
      convolver.buffer = makeImpulseResponse(ctx, p.decay ?? 2.5);
      const wet = ctx.createGain(); wet.gain.value = p.mix ?? 0.3;
      const dry = ctx.createGain(); dry.gain.value = 1 - (p.mix ?? 0.3);
      const input = ctx.createGain(); const output = ctx.createGain();
      input.connect(dry); dry.connect(output);
      input.connect(convolver); convolver.connect(wet); wet.connect(output);
      return { input, output, params: { mix: [{param: wet.gain}, {param: dry.gain, transform: (v) => 1 - v}] } };
    }
    case "delay": {
      const delay = ctx.createDelay(5); delay.delayTime.value = p.time ?? 0.3;
      const feedback = ctx.createGain(); feedback.gain.value = p.feedback ?? 0.4;
      /*DELAY*/
      const wet = ctx.createGain(); wet.gain.value = p.mix ?? 0.3;
      const dry = ctx.createGain(); dry.gain.value = 1 - (p.mix ?? 0.3);
      const input = ctx.createGain(); const output = ctx.createGain();
      input.connect(dry); dry.connect(output);
      input.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(wet); wet.connect(output);
      return { input, output, params: { time: [{param: delay.delayTime}], feedback: [{param: feedback.gain}], mix: [{param: wet.gain}, {param: dry.gain, transform: (v) => 1 - v}] } };
    }
    case "chorus": {
      /*CHORUS*/
      const delay = ctx.createDelay(0.1); delay.delayTime.value = 0.02;
      const lfo = ctx.createOscillator(); lfo.frequency.value = p.rate ?? 1.5;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = p.depth ?? 0.005;
      lfo.connect(lfoGain); lfoGain.connect(delay.delayTime); lfo.start();
      const wet = ctx.createGain(); wet.gain.value = p.mix ?? 0.5;
      const dry = ctx.createGain(); dry.gain.value = 1 - (p.mix ?? 0.5);
      const input = ctx.createGain(); const output = ctx.createGain();
      input.connect(dry); dry.connect(output);
      input.connect(delay); delay.connect(wet); wet.connect(output);
      return { input, output, params: { rate: [{param: lfo.frequency}], depth: [{param: lfoGain.gain}], mix: [{param: wet.gain}, {param: dry.gain, transform: (v) => 1 - v}] } };
    }
    case "flanger": {
      const delay = ctx.createDelay(0.02); delay.delayTime.value = 0.005;
      const feedback = ctx.createGain(); feedback.gain.value = p.feedback ?? 0.5;
      /*FLANGER*/
      const lfo = ctx.createOscillator(); lfo.frequency.value = p.rate ?? 0.5;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = p.depth ?? 0.003;
      lfo.connect(lfoGain); lfoGain.connect(delay.delayTime); lfo.start();
      const wet = ctx.createGain(); wet.gain.value = p.mix ?? 0.5;
      const dry = ctx.createGain(); dry.gain.value = 1 - (p.mix ?? 0.5);
      const input = ctx.createGain(); const output = ctx.createGain();
      input.connect(dry); dry.connect(output);
      input.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(wet); wet.connect(output);
      return { input, output, params: { rate: [{param: lfo.frequency}], depth: [{param: lfoGain.gain}], feedback: [{param: feedback.gain}], mix: [{param: wet.gain}, {param: dry.gain, transform: (v) => 1 - v}] } };
    }
    case "distortion": {
      const ws = ctx.createWaveShaper(); ws.curve = makeDistortionCurve(p.drive ?? 50); ws.oversample = "2x";
      const wet = ctx.createGain(); wet.gain.value = p.mix ?? 1;
      const dry = ctx.createGain(); dry.gain.value = 1 - (p.mix ?? 0);
      const input = ctx.createGain(); const output = ctx.createGain();
      input.connect(dry); dry.connect(output);
      input.connect(ws); ws.connect(wet); wet.connect(output);
      return { input, output, params: { mix: [{param: wet.gain}, {param: dry.gain, transform: (v) => 1 - v}] } };
    }
    case "filter": {
      const f = ctx.createBiquadFilter(); f.type = p.type ?? "lowpass"; f.frequency.value = p.frequency ?? 1000; f.Q.value = p.q ?? 1;
      return { input: f, output: f, params: { frequency: [{param: f.frequency}], q: [{param: f.Q}] } };
    }
    case "tremolo": {
      const gain = ctx.createGain(); gain.gain.value = 1;
      const lfo = ctx.createOscillator(); lfo.frequency.value = p.rate ?? 5;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = p.depth ?? 0.5;
      lfo.connect(lfoGain); lfoGain.connect(gain.gain); lfo.start();
      return { input: gain, output: gain, params: { rate: [{param: lfo.frequency}], depth: [{param: lfoGain.gain}] } };
    }
    case "limiter": {
      const c = ctx.createDynamicsCompressor(); c.threshold.value = p.threshold ?? -3; c.knee.value = 0; c.ratio.value = 20; c.attack.value = 0.001; c.release.value = p.release ?? 0.1;
      return { input: c, output: c, params: { threshold: [{param: c.threshold}], release: [{param: c.release}] } };
    }
    default: {
      const g = ctx.createGain(); return { input: g, output: g };
    }
  }
}

function connectPlugins(ctx, plugins, input, output) {
  connectNodeChain(input, buildPluginNodes(ctx, plugins), output);
}

const state = {
  ctx: null,
  masterGain: null,
  tracks: [],
  sources: [],
  playing: false,
  offset: 0,
  startedAt: 0,
  duration: 0,
  masterVolume: 1,
  zoom: 1,
  selectedTrack: null,
  masterPlugins: [],
  _masterPluginNodes: [],
  lastExportPeak: 0,
  lastExportClipped: false,
  raf: 0,
  colorIndex: 0,
  currentProjectId: null,
  projectCreatedAt: null,
  songId: null,
  songTitle: null,
  loadingProject: false,
  saveTimer: 0,
  recording: false,
  mediaRecorder: null,
  recordStream: null,
  recordChunks: [],
  recordTimer: 0,
  recordStart: 0,
  recordCount: 0,
  recordPlayback: false,
};

function ensureContext() {
  if (!state.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("Este navegador no tiene Web Audio.");
    try {
      state.ctx = new AC({ sampleRate: 48000 });
    } catch {
      state.ctx = new AC();
    }
    state.masterGain = state.ctx.createGain();
    state.masterGain.gain.value = state.masterVolume;
    state.masterGain.connect(state.ctx.destination);
  }
  return state.ctx;
}

async function decodeArrayBuffer(data) {
  const ctx = ensureContext();
  return await ctx.decodeAudioData(data);
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function debounce(fn, delay) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

// --- Persistencia de proyectos (IndexedDB) ---
const DB_NAME = "elite-daw";
const DB_VERSION = 1;
let dbPromise = null;
function getDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("projects")) {
          db.createObjectStore("projects", { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function dbAll() {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("projects", "readonly");
    const store = tx.objectStore("projects");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPut(project) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("projects", "readwrite");
    const store = tx.objectStore("projects");
    const req = store.put(project);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbDelete(id) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("projects", "readwrite");
    const store = tx.objectStore("projects");
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbGet(id) {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("projects", "readonly");
    const store = tx.objectStore("projects");
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function scheduleSave() {
  if (state.loadingProject) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => { saveProject(); }, 900);
}

async function saveProject() {
  if (state.loadingProject) return;
  if (!state.currentProjectId) {
    state.currentProjectId = `p${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    state.projectCreatedAt = Date.now();
  }
  if (!state.projectCreatedAt) state.projectCreatedAt = Date.now();
  const name = ($("daw-project-name")?.value || "").trim() || "Proyecto sin título";
  const project = {
    id: state.currentProjectId,
    name,
    songId: state.songId || null,
    title: state.songTitle || null,
    masterVolume: state.masterVolume,
    createdAt: state.projectCreatedAt,
    updatedAt: Date.now(),
    tracks: state.tracks.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      volume: t.volume,
      muted: t.muted,
      solo: t.solo,
      source: t.source || null,
      pan: t.pan || 0,
      fadeIn: t.fadeIn || 0,
      fadeOut: t.fadeOut || 0,
      eqLow: t.eqLow || 0,
      eqMid: t.eqMid || 0,
      eqHigh: t.eqHigh || 0,
      plugins: t.plugins || [],
      clipStart: t.clipStart || 0,
      clipEnd: t.clipEnd || null,
      volumeAutomation: t.volumeAutomation || [],
      panAutomation: t.panAutomation || [],
      pluginAutomation: t.pluginAutomation || {},
    })),
    masterPlugins: state.masterPlugins || [],
  };
  try {
    await dbPut(project);
    localStorage.setItem("daw:lastProject", state.currentProjectId);
    setStatus("Guardado");
  } catch (error) {
    console.warn("No se pudo guardar el proyecto", error);
  }
}

async function loadTrackBuffer(source) {
  if (!source) return null;
  if (source.type === "file") {
    if (!source.data) return null;
    const data = source.data instanceof ArrayBuffer ? source.data : (source.data.buffer || source.data);
    return await decodeArrayBuffer(data.slice(0));
  }
  if (source.type === "stem") {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`Error ${response.status}`);
    return await decodeArrayBuffer(await response.arrayBuffer());
  }
  return null;
}

function disconnectTrack(track) {
  for (const node of [track.lowFilter, track.midFilter, track.highFilter, track.volumeGain, track.fadeGain, track.panner]) {
    try { node?.disconnect(); } catch { /* already disconnected */ }
  }
}

function removeAllTracks() {
  for (const track of state.tracks) {
    disconnectTrack(track);
    track.el?.remove();
  }
  state.tracks = [];
  state.colorIndex = 0;
}

async function loadProject(project) {
  if (!project) return;
  state.loadingProject = true;
  try {
    stop();
    removeAllTracks();
    state.masterVolume = (typeof project.masterVolume === "number") ? project.masterVolume : 1;
    state.masterPlugins = project.masterPlugins || [];
    rebuildMasterChain();
    $("daw-master-volume").value = Math.round(state.masterVolume * 100);
    $("daw-master-value").textContent = `${Math.round(state.masterVolume * 100)}%`;
    if (state.masterGain && state.ctx) state.masterGain.gain.value = state.masterVolume;
    state.currentProjectId = project.id;
    state.projectCreatedAt = project.createdAt || Date.now();
    state.songId = project.songId || null;
    state.songTitle = project.title || null;
    $("daw-project-name").value = project.name || "Proyecto sin título";
    document.title = `${project.name || "Proyecto"} · Elite Sound DAW`;
    updateEmptyState();
    updateDuration();
    updateGains();
    let loaded = 0;
    for (const t of project.tracks || []) {
      try {
        const buffer = await loadTrackBuffer(t.source);
        if (!buffer) continue;
        addTrack(buffer, {
          id: t.id,
          name: t.name,
          color: t.color,
          volume: t.volume,
          muted: t.muted,
          solo: t.solo,
          pan: t.pan,
          fadeIn: t.fadeIn,
          fadeOut: t.fadeOut,
          eqLow: t.eqLow,
          eqMid: t.eqMid,
          eqHigh: t.eqHigh,
          source: t.source,
          plugins: t.plugins || [],
          clipStart: t.clipStart,
          clipEnd: t.clipEnd,
          volumeAutomation: t.volumeAutomation || [],
          panAutomation: t.panAutomation || [],
          pluginAutomation: t.pluginAutomation || {},
        });
        loaded++;
      } catch (error) {
        console.warn("No se pudo cargar la pista", t.name, error);
      }
    }
    updateEmptyState();
    updateDuration();
    updateGains();
    if (loaded) setStatus(`${loaded} pista(s) cargadas`);
  } finally {
    state.loadingProject = false;
  }
}

function newProject() {
  state.loadingProject = true;
  try {
    stop();
    removeAllTracks();
    state.currentProjectId = null;
    state.projectCreatedAt = null;
    state.songId = null;
    state.songTitle = null;
    $("daw-project-name").value = "Proyecto sin título";
    document.title = "Elite Sound DAW · by @nacho_web3";
    state.masterVolume = 1;
    state.masterPlugins = [];
    rebuildMasterChain();
    $("daw-master-volume").value = 100;
    $("daw-master-value").textContent = "100%";
    if (state.masterGain && state.ctx) state.masterGain.gain.value = 1;
    updateEmptyState();
    updateDuration();
    updateGains();
    localStorage.removeItem("daw:lastProject");
    setStatus("Nuevo proyecto");
  } finally {
    state.loadingProject = false;
  }
}

async function refreshProjectsList() {
  const list = $("daw-projects-list");
  const empty = $("daw-projects-empty");
  if (!list) return;
  list.replaceChildren();
  const projects = await dbAll();
  projects.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!projects.length) { empty.hidden = false; return; }
  empty.hidden = true;
  for (const p of projects) {
    const li = document.createElement("li");
    li.className = "daw-project-item";
    const info = document.createElement("div");
    info.className = "daw-project-info";
    const name = document.createElement("strong");
    name.textContent = p.name || "Sin título";
    const meta = document.createElement("span");
    meta.textContent = `${(p.tracks || []).length} pistas · ${new Date(p.updatedAt || Date.now()).toLocaleString()}`;
    info.append(name, meta);
    const actions = document.createElement("div");
    actions.className = "daw-project-actions";
    const openBtn = document.createElement("button");
    openBtn.type = "button"; openBtn.className = "daw-quiet"; openBtn.textContent = "Abrir";
    openBtn.addEventListener("click", async () => {
      $("daw-projects-dialog").close();
      await loadProject(p);
    });
    const delBtn = document.createElement("button");
    delBtn.type = "button"; delBtn.className = "daw-quiet"; delBtn.textContent = "Eliminar";
    delBtn.addEventListener("click", async () => {
      await dbDelete(p.id);
      if (state.currentProjectId === p.id) {
        state.currentProjectId = null;
        localStorage.removeItem("daw:lastProject");
      }
      await refreshProjectsList();
    });
    actions.append(openBtn, delBtn);
    li.append(info, actions);
    list.append(li);
  }
}

function setStatus(message, tone = "") {
  const el = $("daw-status");
  if (!el) return;
  el.textContent = message;
  el.dataset.tone = tone;
}

function projectTitle() {
  const title = new URLSearchParams(location.search).get("title");
  return (title || "Elite Sound").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
}

function effectiveGain(track) {
  if (track.muted) return 0;
  const anySolo = state.tracks.some((item) => item.solo);
  if (anySolo && !track.solo) return 0;
  return track.volume;
}

function updateGains() {
  const ctx = state.ctx;
  for (const track of state.tracks) {
    const value = effectiveGain(track);
    if (ctx && track.volumeGain) track.volumeGain.gain.setTargetAtTime(value, ctx.currentTime, 0.01);
    track.el?.classList.toggle("is-muted", track.muted);
    track.el?.classList.toggle("is-solo", track.solo);
    track.muteBtn?.setAttribute("aria-pressed", String(track.muted));
    track.soloBtn?.setAttribute("aria-pressed", String(track.solo));
  }
}

function drawWaveform(track) {
  const canvas = track.canvas;
  const lane = track.lane;
  if (!canvas || !lane) return;
  const rect = lane.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  const g = canvas.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, height);
  const mid = height / 2;
  g.strokeStyle = "rgba(255,255,255,.08)";
  g.beginPath();
  g.moveTo(0, mid);
  g.lineTo(width, mid);
  g.stroke();
  const buffer = track.buffer;
  if (!buffer) return;
  const channels = Math.min(2, buffer.numberOfChannels);
  const data = [];
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
  const samples = buffer.length;
  const step = Math.max(1, Math.floor(samples / width / 2));
  g.fillStyle = track.color;
  g.globalAlpha = 0.9;
  for (let x = 0; x < width; x++) {
    const start = Math.floor((x / width) * samples);
    const end = Math.min(samples, Math.floor(((x + 1) / width) * samples));
    let min = 1;
    let max = -1;
    for (let i = start; i < end; i += step) {
      let value = 0;
      for (let c = 0; c < channels; c++) value += data[c][i] || 0;
      value /= channels;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (min > max) { min = 0; max = 0; }
    const y1 = mid - max * mid * 0.92;
    const y2 = mid - min * mid * 0.92;
    g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }
  g.globalAlpha = 1;
}

function renderTrack(track) {
  const el = document.createElement("article");
  el.className = "daw-track";
  el.dataset.id = track.id;
  el.style.setProperty("--track-color", track.color);

  const head = document.createElement("div");
  head.className = "daw-track-head";

  const title = document.createElement("div");
  title.className = "daw-track-title";
  const dot = document.createElement("span");
  dot.className = "daw-track-dot";
  const name = document.createElement("input");
  name.className = "daw-track-name";
  name.value = track.name;
  name.spellcheck = false;
  name.setAttribute("aria-label", "Nombre de pista");
  name.addEventListener("input", () => { track.name = name.value; scheduleSave(); });
  title.append(dot, name);

  const controls = document.createElement("div");
  controls.className = "daw-track-controls";
  const mute = document.createElement("button");
  mute.type = "button";
  mute.className = "daw-track-btn";
  mute.textContent = "M";
  mute.title = "Silenciar";
  mute.setAttribute("aria-label", `Silenciar ${track.name}`);
  mute.setAttribute("aria-pressed", "false");
  mute.addEventListener("click", () => { track.muted = !track.muted; updateGains(); scheduleSave(); });
  const solo = document.createElement("button");
  solo.type = "button";
  solo.className = "daw-track-btn";
  solo.textContent = "S";
  solo.title = "Solo";
  solo.setAttribute("aria-label", `Solo ${track.name}`);
  solo.setAttribute("aria-pressed", "false");
  solo.addEventListener("click", () => { track.solo = !track.solo; updateGains(); scheduleSave(); });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "daw-track-btn daw-remove";
  remove.textContent = "Eliminar";
  remove.title = "Eliminar pista";
  remove.setAttribute("aria-label", `Eliminar ${track.name}`);
  remove.addEventListener("click", () => removeTrack(track));
  const fxBtn = document.createElement("button");
  fxBtn.type = "button";
  fxBtn.className = "daw-track-btn";
  fxBtn.textContent = "FX";
  fxBtn.title = "Plugins";
  fxBtn.setAttribute("aria-label", `Plugins de ${track.name}`);
  fxBtn.addEventListener("click", () => openFxDialog({ type: "track", track }));
  const splitBtn = document.createElement("button");
  splitBtn.type = "button"; splitBtn.className = "daw-track-btn"; splitBtn.textContent = "✂"; splitBtn.title = "Dividir en el cursor";
  splitBtn.addEventListener("click", () => splitTrackAtPlayhead(track));
  const autoBtn = document.createElement("button");
  autoBtn.type = "button"; autoBtn.className = "daw-track-btn"; autoBtn.textContent = "A"; autoBtn.title = "Automatización";
  autoBtn.addEventListener("click", () => {
    track.showAutomation = !track.showAutomation;
    if (track.autoLane) track.autoLane.hidden = !track.showAutomation;
    if (track.showAutomation) {
      populateAutoSelect(track);
      drawAutomation(track);
    }
  });
  controls.append(mute, solo, remove, fxBtn, splitBtn, autoBtn);

  const volume = document.createElement("div");
  volume.className = "daw-track-volume";
  const volumeLabel = document.createElement("span");
  volumeLabel.textContent = "Vol";
  const volumeInput = document.createElement("input");
  volumeInput.type = "range";
  volumeInput.min = "0";
  volumeInput.max = "100";
  volumeInput.step = "1";
  volumeInput.value = "100";
  volumeInput.setAttribute("aria-label", `Volumen de ${track.name}`);
  const volumeValue = document.createElement("span");
  volumeValue.className = "daw-track-vol";
  volumeValue.textContent = "100%";
  volumeInput.addEventListener("input", () => {
    track.volume = Number(volumeInput.value) / 100;
    volumeValue.textContent = `${volumeInput.value}%`;
    updateGains();
    scheduleSave();
  });
  volume.append(volumeLabel, volumeInput, volumeValue);

  // Pan + fades (basic automation).
  const fx = document.createElement("div");
  fx.className = "daw-track-fx";
  const panLabel = document.createElement("span");
  panLabel.textContent = "Pan";
  const panInput = document.createElement("input");
  panInput.type = "range";
  panInput.min = "-100";
  panInput.max = "100";
  panInput.step = "1";
  panInput.value = String(Math.round(track.pan * 100));
  panInput.setAttribute("aria-label", `Pan de ${track.name}`);
  const panValue = document.createElement("span");
  panValue.className = "daw-track-vol";
  panValue.textContent = `${panInput.value}`;
  panInput.addEventListener("input", () => {
    track.pan = Number(panInput.value) / 100;
    panValue.textContent = panInput.value;
    if (track.panner) track.panner.pan.setTargetAtTime(track.pan, state.ctx.currentTime, 0.01);
    scheduleSave();
  });
  const eqWrap = document.createElement("div");
  eqWrap.className = "daw-track-eq";
  for (const [key, label] of [["eqLow", "Low"], ["eqMid", "Mid"], ["eqHigh", "High"]]) {
    const wrap = document.createElement("label");
    wrap.className = "daw-eq-band";
    const span = document.createElement("span");
    span.textContent = label;
    const input = document.createElement("input");
    input.type = "range";
    input.min = "-12";
    input.max = "12";
    input.step = "1";
    input.value = String(track[key] || 0);
    input.setAttribute("aria-label", `${label} EQ de ${track.name}`);
    const val = document.createElement("span");
    val.className = "daw-track-vol";
    val.textContent = `${input.value} dB`;
    input.addEventListener("input", () => {
      track[key] = Number(input.value);
      val.textContent = `${input.value} dB`;
      const node = key === "eqLow" ? track.lowFilter : key === "eqMid" ? track.midFilter : track.highFilter;
      if (node) node.gain.setTargetAtTime(track[key], state.ctx.currentTime, 0.01);
      scheduleSave();
    });
    wrap.append(span, input, val);
    eqWrap.append(wrap);
  }

  const fadeWrap = document.createElement("div");
  fadeWrap.className = "daw-track-fades";
  const fiLabel = document.createElement("span");
  fiLabel.textContent = "In";
  const fiInput = document.createElement("input");
  fiInput.type = "number";
  fiInput.min = "0";
  fiInput.step = "0.1";
  fiInput.value = track.fadeIn || 0;
  fiInput.className = "daw-fade-input";
  const foLabel = document.createElement("span");
  foLabel.textContent = "Out";
  const foInput = document.createElement("input");
  foInput.type = "number";
  foInput.min = "0";
  foInput.step = "0.1";
  foInput.value = track.fadeOut || 0;
  foInput.className = "daw-fade-input";
  fiInput.addEventListener("change", () => { track.fadeIn = Math.max(0, Number(fiInput.value) || 0); scheduleSave(); });
  foInput.addEventListener("change", () => { track.fadeOut = Math.max(0, Number(foInput.value) || 0); scheduleSave(); });
  fadeWrap.append(fiLabel, fiInput, foLabel, foInput);
  const clipWrap = document.createElement("div");
  clipWrap.className = "daw-track-fades";
  const csLabel = document.createElement("span"); csLabel.textContent = "Start";
  const csInput = document.createElement("input"); csInput.type = "number"; csInput.min = "0"; csInput.step = "0.1"; csInput.value = Number(track.clipStart || 0).toFixed(2); csInput.className = "daw-fade-input";
  const ceLabel = document.createElement("span"); ceLabel.textContent = "End";
  const ceInput = document.createElement("input"); ceInput.type = "number"; ceInput.min = "0"; ceInput.step = "0.1"; ceInput.value = Number(track.clipEnd || (track.buffer?.duration || 0)).toFixed(2); ceInput.className = "daw-fade-input";
  csInput.addEventListener("change", () => {
    const dur = track.buffer?.duration || 0;
    const ce = track.clipEnd || dur;
    let cs = Number(csInput.value);
    if (!Number.isFinite(cs)) cs = track.clipStart || 0;
    cs = Math.max(0, Math.min(cs, Math.max(0, ce - 0.01)));
    cs = Math.round(cs * 100) / 100;
    track.clipStart = cs;
    csInput.value = cs.toFixed(2);
    scheduleSave();
  });
  ceInput.addEventListener("change", () => {
    const dur = track.buffer?.duration || 0;
    const cs = track.clipStart || 0;
    let ce = Number(ceInput.value);
    if (!Number.isFinite(ce)) ce = track.clipEnd || dur;
    ce = Math.min(dur, Math.max(cs + 0.01, ce));
    ce = Math.round(ce * 100) / 100;
    track.clipEnd = ce;
    ceInput.value = ce.toFixed(2);
    scheduleSave();
  });
  clipWrap.append(csLabel, csInput, ceLabel, ceInput);
  fx.append(eqWrap, panLabel, panInput, panValue, fadeWrap, clipWrap);

  head.append(title, controls, volume, fx);

  const lane = document.createElement("div");
  lane.className = "daw-track-lane";
  const canvas = document.createElement("canvas");
  canvas.className = "daw-wave";
  canvas.setAttribute("aria-hidden", "true");
  lane.append(canvas);
  lane.addEventListener("click", (event) => {
    const rect = lane.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    seek(ratio * state.duration);
  });

  const autoLane = document.createElement("div");
  autoLane.className = "daw-auto-lane";
  autoLane.hidden = true;
  const autoSelect = document.createElement("select");
  autoSelect.className = "daw-auto-select";
  const autoCanvas = document.createElement("canvas");
  autoCanvas.className = "daw-auto-canvas";
  autoLane.append(autoSelect, autoCanvas);
  el.append(head, lane, autoLane);
  track.el = el;
  track.canvas = canvas;
  track.autoLane = autoLane;
  track.autoSelect = autoSelect;
  track.autoCanvas = autoCanvas;
  track.showAutomation = false;
  track.autoSelect.addEventListener("change", () => drawAutomation(track));
  track.autoCanvas.addEventListener("click", (e) => addAutomationPoint(track, e));
  track.autoCanvas.addEventListener("contextmenu", (e) => { e.preventDefault(); removeAutomationPoint(track, e); });
  el.addEventListener("click", () => {
    state.selectedTrack = track;
    document.querySelectorAll(".daw-track").forEach((node) => node.classList.remove("is-selected"));
    el.classList.add("is-selected");
  });
  track.lane = lane;
  track.muteBtn = mute;
  track.soloBtn = solo;
  track.volumeInput = volumeInput;
  track.volumeValue = volumeValue;
  $("daw-tracks").append(el);
  drawWaveform(track);
  requestAnimationFrame(() => drawWaveform(track));
}

function buildPluginNodes(ctx, plugins) {
  return (plugins || []).map((cfg) => (cfg && !cfg.bypass) ? createPluginNodes(ctx, cfg) : null);
}

function connectNodeChain(input, nodes, output) {
  let prev = input;
  for (const pn of nodes || []) {
    if (!pn) continue;
    prev.connect(pn.input); prev = pn.output;
  }
  prev.connect(output);
}

function rebuildTrackChain(track) {
  if (!state.ctx) return;
  const tail = track.panner || track.fadeGain;
  try { tail.disconnect(); } catch { /* ok */ }
  for (const pn of track._pluginNodes || []) {
    try { pn.input.disconnect(); } catch { /* ok */ }
    try { pn.output.disconnect(); } catch { /* ok */ }
  }
  track._pluginNodes = buildPluginNodes(state.ctx, track.plugins);
  connectNodeChain(tail, track._pluginNodes, state.masterGain);
}

function rebuildMasterChain() {
  if (!state.ctx) return;
  try { state.masterGain.disconnect(); } catch { /* ok */ }
  for (const pn of state._masterPluginNodes || []) {
    try { pn.input.disconnect(); } catch { /* ok */ }
    try { pn.output.disconnect(); } catch { /* ok */ }
  }
  state._masterPluginNodes = buildPluginNodes(state.ctx, state.masterPlugins);
  connectNodeChain(state.masterGain, state._masterPluginNodes, state.ctx.destination);
}

function normalizeTrackClip(track) {
  if (!track.buffer) return;
  const dur = track.buffer.duration || 0;
  let cs = Number(track.clipStart);
  if (!Number.isFinite(cs)) cs = 0;
  let ce = Number(track.clipEnd);
  if (!Number.isFinite(ce)) ce = dur;
  cs = Math.max(0, Math.min(cs, dur));
  ce = Math.max(cs, Math.min(ce, dur));
  if (ce - cs < 0.01) { cs = 0; ce = dur; }
  cs = Math.round(cs * 100) / 100;
  ce = Math.round(ce * 100) / 100;
  track.clipStart = cs;
  track.clipEnd = ce;
}

function addTrack(buffer, opts = {}) {
  const ctx = ensureContext();
  const track = {
    id: opts.id || `t${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: opts.name || "Pista",
    color: opts.color || COLORS[state.colorIndex++ % COLORS.length],
    buffer,
    volume: (typeof opts.volume === "number") ? opts.volume : 1,
    muted: !!opts.muted,
    solo: !!opts.solo,
    pan: (typeof opts.pan === "number") ? opts.pan : 0,
    fadeIn: (typeof opts.fadeIn === "number") ? opts.fadeIn : 0,
    fadeOut: (typeof opts.fadeOut === "number") ? opts.fadeOut : 0,
    eqLow: (typeof opts.eqLow === "number") ? opts.eqLow : 0,
    eqMid: (typeof opts.eqMid === "number") ? opts.eqMid : 0,
    eqHigh: (typeof opts.eqHigh === "number") ? opts.eqHigh : 0,
    source: opts.source || null,
    plugins: opts.plugins || [],
    _pluginNodes: [],
    volumeAutomation: Array.isArray(opts.volumeAutomation) ? opts.volumeAutomation : [],
    panAutomation: Array.isArray(opts.panAutomation) ? opts.panAutomation : [],
    pluginAutomation: (opts.pluginAutomation && typeof opts.pluginAutomation === "object") ? opts.pluginAutomation : {},
    clipStart: (typeof opts.clipStart === "number") ? opts.clipStart : 0,
    clipEnd: (typeof opts.clipEnd === "number") ? opts.clipEnd : null,
    lowFilter: ctx.createBiquadFilter(),
    midFilter: ctx.createBiquadFilter(),
    highFilter: ctx.createBiquadFilter(),
    volumeGain: ctx.createGain(),
    fadeGain: ctx.createGain(),
    panner: (typeof ctx.createStereoPanner === "function") ? ctx.createStereoPanner() : null,
  };
  track.lowFilter.type = "lowshelf";
  track.lowFilter.frequency.value = 200;
  track.lowFilter.gain.value = track.eqLow;
  track.midFilter.type = "peaking";
  track.midFilter.frequency.value = 1000;
  track.midFilter.Q.value = 1;
  track.midFilter.gain.value = track.eqMid;
  track.highFilter.type = "highshelf";
  track.highFilter.frequency.value = 5000;
  track.highFilter.gain.value = track.eqHigh;
  track.volumeGain.gain.value = track.volume;
  track.fadeGain.gain.value = 1;
  track.lowFilter.connect(track.midFilter);
  track.midFilter.connect(track.highFilter);
  track.highFilter.connect(track.volumeGain);
  if (track.panner) {
    track.panner.pan.value = track.pan;
    track.volumeGain.connect(track.fadeGain);
    track.fadeGain.connect(track.panner);
  } else {
    track.volumeGain.connect(track.fadeGain);
  }
  track.gain = track.lowFilter;
  track.inputNode = track.lowFilter;
  normalizeTrackClip(track);
  state.tracks.push(track);
  rebuildTrackChain(track);
  // Show the track area before measuring the lane, or the waveform canvas is 1×1.
  updateEmptyState();
  renderTrack(track);
  applyZoom();
  if (track.volumeInput) {
    track.volumeInput.value = Math.round(track.volume * 100);
    track.volumeValue.textContent = `${Math.round(track.volume * 100)}%`;
  }
  updateDuration();
  updateGains();
  scheduleSave();
  return track;
}

function stopSources() {
  for (const source of state.sources) {
    try { source.stop(); } catch { /* already stopped */ }
    try { source.disconnect(); } catch { /* already disconnected */ }
  }
  state.sources = [];
}

function scheduleFades(track, offset, ctx) {
  if (!track.fadeGain) return;
  const gain = track.fadeGain.gain;
  const dur = track.buffer?.duration || 0;
  const now = ctx.currentTime;
  gain.cancelScheduledValues(now);
  const fadeIn = Math.max(0, track.fadeIn || 0);
  const fadeOut = Math.max(0, track.fadeOut || 0);
  if (fadeIn > 0 && offset < fadeIn) {
    gain.setValueAtTime(offset / fadeIn, now);
    gain.linearRampToValueAtTime(1, now + (fadeIn - offset));
  } else {
    gain.setValueAtTime(1, now);
  }
  const outStart = dur - fadeOut;
  if (fadeOut > 0 && offset < dur && outStart > offset) {
    gain.setValueAtTime(1, now + (outStart - offset));
    gain.linearRampToValueAtTime(0, now + (dur - offset));
  }
}

function scheduleVolumeAutomation(track, offset, ctx) {
  if (!track.volumeGain || !track.volumeAutomation?.length) return;
  const gain = track.volumeGain.gain;
  const now = ctx.currentTime;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(track.volumeGain.gain.value, now);
  const pts = [...track.volumeAutomation].filter((p) => p.time >= offset).sort((a, b) => a.time - b.time);
  for (const p of pts) {
    gain.linearRampToValueAtTime(p.value, now + (p.time - offset));
  }
}

function schedulePanAutomation(track, offset, ctx) {
  if (!track.panner || !track.panAutomation?.length) return;
  const param = track.panner.pan;
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  const pts = [...track.panAutomation].filter((p) => p.time >= offset).sort((a, b) => a.time - b.time);
  for (const p of pts) {
    param.linearRampToValueAtTime(p.value, now + (p.time - offset));
  }
}

function schedulePluginAutomation(track, offset, ctx, pluginNodes, absolute = false) {
  if (!pluginNodes || !track.pluginAutomation) return;
  for (let i = 0; i < (track.plugins || []).length; i++) {
    const node = pluginNodes[i];
    if (!node || !node.params) continue;
    const cfg = track.plugins[i];
    const defs = PLUGIN_PARAMS[cfg.type] || [];
    for (const def of defs) {
      const key = `plugin:${i}:${def.key}`;
      const ptsAll = track.pluginAutomation[key];
      if (!Array.isArray(ptsAll) || !ptsAll.length) continue;
      const targets = node.params[def.key] || [];
      if (!targets.length) continue;
      const baseVal = (typeof cfg.params?.[def.key] === "number") ? cfg.params[def.key] : def.default;
      const pts = [...ptsAll].filter((p) => p.time >= offset).sort((a, b) => a.time - b.time);
      for (const t of targets) {
        const param = t.param;
        const transform = t.transform || ((v) => v);
        const now = ctx.currentTime;
        try { param.cancelScheduledValues(now); } catch { /* ok */ }
        param.setValueAtTime(transform(baseVal), absolute ? 0 : now);
        for (const p of pts) {
          const when = absolute ? p.time : now + (p.time - offset);
          param.linearRampToValueAtTime(transform(p.value), when);
        }
      }
    }
  }
}

function startSources(offset) {
  const ctx = state.ctx;
  stopSources();
  if (!ctx) return;
  for (const track of state.tracks) {
    if (!track.buffer) continue;
    const cs = Math.max(0, Math.min(track.clipStart || 0, track.buffer.duration));
    const ce = Math.max(cs, Math.min(track.clipEnd || track.buffer.duration, track.buffer.duration));
    const startAt = Math.max(cs, offset);
    if (startAt >= ce) continue;
    const source = ctx.createBufferSource();
    source.buffer = track.buffer;
    source.connect(track.gain);
    source.start(ctx.currentTime + (startAt - offset), startAt, ce - startAt);
    state.sources.push(source);
    scheduleFades(track, startAt, ctx);
    scheduleVolumeAutomation(track, startAt, ctx);
    schedulePanAutomation(track, startAt, ctx);
    schedulePluginAutomation(track, startAt, ctx, track._pluginNodes);
  }
}

function currentTime() {
  if (state.playing && state.ctx) {
    return Math.min(state.duration, Math.max(0, state.ctx.currentTime - state.startedAt));
  }
  return state.offset;
}

function updatePlayhead() {
  const playhead = $("daw-playhead");
  const tracksEl = $("daw-tracks");
  const now = currentTime();
  $("daw-current").textContent = formatTime(now);
  $("daw-total").textContent = formatTime(state.duration);
  const lane = tracksEl.querySelector(".daw-track-lane");
  if (!lane || !state.tracks.length) {
    playhead.hidden = true;
    return;
  }
  playhead.hidden = false;
  const laneRect = lane.getBoundingClientRect();
  const tracksRect = tracksEl.getBoundingClientRect();
  const progress = state.duration > 0 ? Math.min(1, Math.max(0, now / state.duration)) : 0;
  playhead.style.left = `${laneRect.left - tracksRect.left + laneRect.width * progress}px`;
}

function renderRuler() {
  const inner = $("daw-ruler-inner");
  if (!inner) return;
  inner.replaceChildren();
  if (state.duration <= 0) return;
  let step = 2;
  if (state.duration > 600) step = 60;
  else if (state.duration > 180) step = 30;
  else if (state.duration > 60) step = 15;
  else if (state.duration > 20) step = 5;
  for (let t = 0; t <= state.duration + 0.001; t += step) {
    const tick = document.createElement("span");
    tick.className = "daw-tick";
    tick.style.left = `${t * state.pixelsPerSecond}px`;
    tick.textContent = formatTime(t);
    inner.append(tick);
  }
}

function updateDuration() {
  state.duration = state.tracks.reduce((max, track) => {
    const dur = track.buffer?.duration || 0;
    const ce = Math.min(track.clipEnd || dur, dur);
    return Math.max(max, ce);
  }, 0);
  if (state.offset > state.duration) state.offset = state.duration;
  renderRuler();
  applyZoom();
  updatePlayhead();
  const hasTracks = state.tracks.length > 0;
  $("daw-export").disabled = !hasTracks;
  updateMasterButton();
  const saveBtn = $("daw-save-library");
  if (saveBtn) saveBtn.disabled = !hasTracks;
  const aiBtn = $("daw-generate-ai");
  if (aiBtn) aiBtn.disabled = !hasTracks;
  $("daw-play").disabled = !hasTracks;
  $("daw-stop").disabled = !hasTracks;
  $("daw-rewind").disabled = !hasTracks;
}

function updateTransport() {
  const play = $("daw-play");
  play.textContent = state.playing ? "⏸" : "▶";
  play.setAttribute("aria-label", state.playing ? "Pausar" : "Reproducir");
  play.title = state.playing ? "Pausar (Espacio)" : "Reproducir (Espacio)";
  if (!state.playing) {
    $("daw-status").textContent = state.tracks.length ? "Listo" : "Sin pistas";
    $("daw-status").dataset.tone = "";
  } else {
    $("daw-status").textContent = "Reproduciendo";
    $("daw-status").dataset.tone = "";
  }
}

function updateEmptyState() {
  const hasTracks = state.tracks.length > 0;
  $("daw-empty").hidden = hasTracks;
  $("daw-tracks").hidden = !hasTracks;
  $("daw-ruler").hidden = !hasTracks;
  if (!hasTracks) $("daw-playhead").hidden = true;
}

function startAnimation() {
  cancelAnimationFrame(state.raf);
  const tick = () => {
    if (!state.playing) return;
    const now = currentTime();
    updatePlayhead();
    if (now >= state.duration - 0.01) {
      stopSources();
      state.playing = false;
      state.offset = state.duration;
      updateTransport();
      updatePlayhead();
      return;
    }
    state.raf = requestAnimationFrame(tick);
  };
  state.raf = requestAnimationFrame(tick);
}

async function play() {
  if (!state.tracks.length || state.duration <= 0) return;
  const ctx = ensureContext();
  if (ctx.state === "suspended") await ctx.resume();
  if (state.playing) return;
  if (state.offset >= state.duration - 0.02) state.offset = 0;
  state.startedAt = ctx.currentTime - state.offset;
  startSources(state.offset);
  state.playing = true;
  updateTransport();
  startAnimation();
}

function pause() {
  if (!state.playing) return;
  state.offset = currentTime();
  stopSources();
  state.playing = false;
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  updateTransport();
  updatePlayhead();
}

function stop() {
  stopSources();
  state.playing = false;
  state.offset = 0;
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  updateTransport();
  updatePlayhead();
}

function seek(seconds) {
  const at = Math.min(state.duration, Math.max(0, seconds));
  if (state.playing) {
    state.offset = at;
    state.startedAt = state.ctx.currentTime - at;
    startSources(at);
  } else {
    state.offset = at;
  }
  updatePlayhead();
}

function removeTrack(track) {
  const wasPlaying = state.playing;
  const at = currentTime();
  if (wasPlaying) stopSources();
  state.tracks = state.tracks.filter((item) => item !== track);
  disconnectTrack(track);
  for (const pn of track._pluginNodes || []) { try { pn.input.disconnect(); } catch {} try { pn.output.disconnect(); } catch {} }
  track.el?.remove();
  updateDuration();
  updateEmptyState();
  updateGains();
  scheduleSave();
  if (wasPlaying && state.tracks.length) {
    state.offset = Math.min(at, state.duration);
    state.startedAt = state.ctx.currentTime - state.offset;
    startSources(state.offset);
    state.playing = true;
    startAnimation();
  } else {
    state.playing = false;
    state.offset = Math.min(at, state.duration);
    updateTransport();
    updatePlayhead();
  }
}

function encodeWav(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  const length = buffer.length;
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  const data = [];
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, data[c][i] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return arrayBuffer;
}

function connectTrackOffline(offline, track, master, anySolo) {
  if (!track.buffer) return;
  const lowFilter = offline.createBiquadFilter();
  lowFilter.type = "lowshelf"; lowFilter.frequency.value = 200; lowFilter.gain.value = track.eqLow || 0;
  const midFilter = offline.createBiquadFilter();
  midFilter.type = "peaking"; midFilter.frequency.value = 1000; midFilter.Q.value = 1; midFilter.gain.value = track.eqMid || 0;
  const highFilter = offline.createBiquadFilter();
  highFilter.type = "highshelf"; highFilter.frequency.value = 5000; highFilter.gain.value = track.eqHigh || 0;
  const volumeGain = offline.createGain();
  volumeGain.gain.value = track.muted ? 0 : (anySolo && !track.solo) ? 0 : track.volume;
  const fadeGain = offline.createGain();
  fadeGain.gain.value = 1;
  let tailNode = fadeGain;
  let panner = null;
  if (typeof offline.createStereoPanner === "function") {
    panner = offline.createStereoPanner();
    panner.pan.value = track.pan || 0;
    fadeGain.connect(panner);
    tailNode = panner;
  }
  lowFilter.connect(midFilter);
  midFilter.connect(highFilter);
  highFilter.connect(volumeGain);
  volumeGain.connect(fadeGain);
  const cs = Math.max(0, Math.min(track.clipStart || 0, track.buffer.duration));
  const ce = Math.max(cs, Math.min(track.clipEnd || track.buffer.duration, track.buffer.duration));
  const dur = ce - cs;
  const fadeIn = Math.max(0, track.fadeIn || 0);
  const fadeOut = Math.max(0, track.fadeOut || 0);
  if (fadeIn > 0) {
    fadeGain.gain.setValueAtTime(0, cs);
    fadeGain.gain.linearRampToValueAtTime(1, Math.min(ce, cs + fadeIn));
  }
  const outStart = ce - fadeOut;
  if (fadeOut > 0 && outStart > cs) {
    fadeGain.gain.setValueAtTime(1, outStart);
    fadeGain.gain.linearRampToValueAtTime(0, ce);
  }
  if (track.volumeAutomation?.length) {
    const gain = volumeGain.gain;
    gain.cancelScheduledValues(0);
    gain.setValueAtTime(volumeGain.gain.value, 0);
    for (const p of [...track.volumeAutomation].sort((a, b) => a.time - b.time)) {
      if (p.time >= 0) gain.linearRampToValueAtTime(p.value, p.time);
    }
  }
  if (panner && track.panAutomation?.length) {
    const param = panner.pan;
    param.cancelScheduledValues(0);
    param.setValueAtTime(track.pan || 0, 0);
    for (const p of [...track.panAutomation].sort((a, b) => a.time - b.time)) {
      if (p.time >= 0) param.linearRampToValueAtTime(p.value, p.time);
    }
  }
  const source = offline.createBufferSource();
  source.buffer = track.buffer;
  source.connect(lowFilter);
  if (dur > 0) source.start(cs, cs, dur);
  const pluginNodes = buildPluginNodes(offline, track.plugins);
  connectNodeChain(tailNode, pluginNodes, master);
  schedulePluginAutomation(track, cs, offline, pluginNodes, true);
}

async function renderMixBlob() {
  if (!state.tracks.length) return null;
  const sampleRate = 48000;
  const length = Math.max(1, Math.ceil(state.duration * sampleRate));
  const offline = new OfflineAudioContext(2, length, sampleRate);
  const master = offline.createGain();
  master.gain.value = state.masterVolume;
  const anySolo = state.tracks.some((track) => track.solo);
  for (const track of state.tracks) connectTrackOffline(offline, track, master, anySolo);
  connectPlugins(offline, state.masterPlugins, master, offline.destination);
  const rendered = await offline.startRendering();
  let peak = 0;
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    const data = rendered.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  state.lastExportPeak = peak;
  state.lastExportClipped = peak >= 0.999;
  const wav = encodeWav(rendered);
  return new Blob([wav], { type: "audio/wav" });
}

async function exportMix() {
  if (!state.tracks.length) return;
  const button = $("daw-export");
  button.disabled = true;
  setStatus("Exportando mezcla…");
  try {
    const blob = await renderMixBlob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${projectTitle()}-mix.wav`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    const peak = state.lastExportPeak || 0;
    const clipped = !!state.lastExportClipped;
    setStatus(clipped ? `Mezcla exportada (CLIPPING: pico ${peak.toFixed(2)})` : `Mezcla exportada (pico ${peak.toFixed(2)}, sin clipping)`, clipped ? "error" : "");
  } catch (error) {
    setStatus(`No se pudo exportar: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

async function uploadMix() {
  const blob = await renderMixBlob();
  const filename = `${projectTitle()}-mix.wav`;
  const response = await fetch("/api/library/upload", {
    method: "POST",
    headers: {
      "Content-Type": "audio/wav",
      "X-Filename": encodeURIComponent(filename),
      "X-Workspace": "default",
    },
    body: blob,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Error ${response.status}`);
  }
  const data = await response.json();
  const title = data?.song?.title || data?.title || filename;
  const id = data?.id || data?.song?.id;
  return { id, title, filename };
}

async function saveToLibrary() {
  if (!state.tracks.length) return;
  const button = $("daw-save-library");
  button.disabled = true;
  setStatus("Guardando en la biblioteca…");
  try {
    const { id, title } = await uploadMix();
    setStatus(`Guardado en la biblioteca: ${title}`);
    if (id) localStorage.setItem("daw:lastSavedSong", id);
  } catch (error) {
    setStatus(`No se pudo guardar en la biblioteca: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

async function startRecording() {
  if (state.recording) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("Este navegador no permite grabar audio.", "error");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.recordStream = stream;
    const recorder = new MediaRecorder(stream);
    state.recordChunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) state.recordChunks.push(event.data);
    };
    recorder.onstop = async () => {
      const blob = new Blob(state.recordChunks, { type: recorder.mimeType || "audio/webm" });
      state.recordChunks = [];
      stream.getTracks().forEach((track) => track.stop());
      state.recordStream = null;
      try {
        const arrayBuffer = await blob.arrayBuffer();
        const buffer = await decodeArrayBuffer(arrayBuffer.slice(0));
        state.recordCount += 1;
        addTrack(buffer, {
          name: `Grabación ${state.recordCount}`,
          color: COLORS[state.colorIndex++ % COLORS.length],
          source: { type: "file", name: `grabacion-${state.recordCount}.webm`, data: arrayBuffer },
        });
        setStatus("Grabación añadida como pista");
      } catch (error) {
        setStatus(`No se pudo procesar la grabación: ${error.message}`, "error");
      }
      state.recording = false;
      updateRecordButton();
    };
    state.mediaRecorder = recorder;
    recorder.start();
    state.recording = true;
    state.recordStart = Date.now();
    updateRecordButton();
    // Play existing tracks as backing track from the beginning so the new track aligns.
    if (state.tracks.length > 0) {
      if (state.playing) stop();
      state.offset = 0;
      state.recordPlayback = true;
      play().catch((error) => setStatus(error.message, "error"));
    } else {
      state.recordPlayback = false;
    }
    setStatus("Grabando… pulsa de nuevo para detener");
    state.recordTimer = setInterval(() => {
      if (!state.recording) return;
      const elapsed = (Date.now() - state.recordStart) / 1000;
      setStatus(`Grabando… ${formatTime(elapsed)}`);
    }, 250);
  } catch (error) {
    state.recording = false;
    setStatus(`No se pudo acceder al micrófono: ${error.message}`, "error");
    updateRecordButton();
  }
}

function stopRecording() {
  if (!state.recording || !state.mediaRecorder) return;
  try { state.mediaRecorder.stop(); } catch { /* ok */ }
  clearInterval(state.recordTimer);
  state.recordTimer = 0;
  if (state.recordPlayback) {
    stop();
    state.recordPlayback = false;
  }
}

function updateRecordButton() {
  const button = $("daw-record");
  if (!button) return;
  button.textContent = state.recording ? "■ Detener grabación" : "● Grabar";
  button.classList.toggle("is-recording", state.recording);
}

async function loadFullSong(id) {
  if (!id) return;
  setStatus("Cargando canción de la galería…");
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/wav`);
    if (!response.ok) throw new Error(`Error ${response.status}`);
    const info = await fetchJson(`/api/sessions/${encodeURIComponent(id)}`);
    const buffer = await decodeArrayBuffer(await response.arrayBuffer());
    addTrack(buffer, {
      name: info?.song?.title || "Canción",
      color: COLORS[state.colorIndex++ % COLORS.length],
      source: { type: "stem", url: `/api/sessions/${encodeURIComponent(id)}/wav`, label: info?.song?.title || "Canción", key: "song" },
    });
    setStatus("Canción cargada como pista");
  } catch (error) {
    setStatus(`No se pudo cargar la canción: ${error.message}`, "error");
  }
}

async function loadFullLibrary() {
  const select = $("daw-song-full-select");
  const button = $("daw-load-song-full");
  if (!select || !button) return;
  try {
    const page = await fetchJson("/api/sessions?source=1&sort=newest&offset=0");
    const items = page.sessions || [];
    select.replaceChildren();
    if (!items.length) {
      select.append(new Option("No hay canciones en la galería", ""));
      select.disabled = true;
      button.disabled = true;
      return;
    }
    select.append(new Option("Selecciona una canción…", ""));
    for (const item of items) select.append(new Option(item.title || "Sin título", item.id));
    select.disabled = false;
    button.disabled = false;
  } catch {
    select.replaceChildren(new Option("No se pudo leer la galería", ""));
    select.disabled = true;
    button.disabled = true;
  }
}

async function generateWithAI() {
  if (!state.tracks.length) return;
  const button = $("daw-generate-ai");
  if (button) button.disabled = true;
  setStatus("Subiendo mezcla para generar con IA…");
  try {
    const { id, title } = await uploadMix();
    if (id) {
      localStorage.setItem("daw:lastSavedSong", id);
      setStatus(`Mezcla guardada: ${title}. Abre Elite Sound y úsala como referencia.`);
      window.open("/", "_blank");
    } else {
      setStatus(`Guardado en la biblioteca: ${title}`);
    }
  } catch (error) {
    setStatus(`No se pudo preparar la generación: ${error.message}`, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

async function importFiles(fileList) {
  const files = [...fileList].filter((file) => file.type.startsWith("audio/") || /\.(wav|mp3|flac|ogg|m4a|aac|opus)$/i.test(file.name));
  if (!files.length) {
    setStatus("Selecciona archivos de audio.", "error");
    return;
  }
  setStatus(`Cargando ${files.length} pista(s)…`);
  let loaded = 0;
  for (const file of files) {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const buffer = await decodeArrayBuffer(arrayBuffer.slice(0));
      addTrack(buffer, {
        name: file.name.replace(/\.[^.]+$/, ""),
        color: COLORS[state.colorIndex++ % COLORS.length],
        source: { type: "file", name: file.name, data: arrayBuffer },
      });
      loaded++;
    } catch (error) {
      console.warn("No se pudo cargar la pista", file.name, error);
    }
  }
  if (loaded) setStatus(`${loaded} pista(s) importadas`);
  else setStatus("No se pudo cargar ningún archivo de audio.", "error");
  updateEmptyState();
}

async function fetchJson(url) {
  const response = await fetch(url);
  notePageVersion(response);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Error ${response.status}`);
  }
  return response.json();
}

async function loadSeparation(jobId) {
  setStatus("Cargando pistas de Elite Sound…");
  const job = await fetchJson(`/api/separations/${encodeURIComponent(jobId)}`);
  if (job.status !== "completed") throw new Error("La separación aún no está completa.");
  const stems = job.stems || [];
  if (!stems.length) throw new Error("Esta separación no tiene pistas guardadas.");
  state.songId = job.song_id || job.sessionId || job.songId || state.songId;
  state.songTitle = job.title || job.song_title || state.songTitle;
  let loaded = 0;
  for (const stem of stems) {
    try {
      const response = await fetch(stem.url);
      if (!response.ok) throw new Error(`Error ${response.status}`);
      const buffer = await decodeArrayBuffer(await response.arrayBuffer());
      const color = STEM_COLORS[stem.key] || COLORS[state.colorIndex++ % COLORS.length];
      addTrack(buffer, {
        name: stem.label || stem.key,
        color,
        source: { type: "stem", url: stem.url, label: stem.label || stem.key, key: stem.key, jobId },
      });
      loaded++;
    } catch (error) {
      console.warn("No se pudo cargar la pista", stem, error);
    }
  }
  if (!loaded) throw new Error("No se pudo cargar ninguna pista.");
  setStatus(`${loaded} pistas cargadas desde Elite Sound`);
  updateEmptyState();
}

async function loadSong(songId) {
  const info = await fetchJson(`/api/sessions/${encodeURIComponent(songId)}/separations`);
  const jobs = (info.jobs || [])
    .filter((job) => job.status === "completed")
    .sort((a, b) => (b.created || 0) - (a.created || 0));
  if (!jobs.length) throw new Error("Esta canción aún no tiene pistas separadas. Usa Separate Audio en Elite Sound o importa archivos.");
  await loadSeparation(jobs[0].id);
}

async function loadLibrary() {
  const select = $("daw-song-select");
  const button = $("daw-load-song");
  try {
    const page = await fetchJson("/api/sessions?source=1&stems=1&sort=newest&offset=0");
    const items = (page.sessions || []).filter((item) => item.stems?.completed_count > 0);
    select.replaceChildren();
    if (!items.length) {
      select.append(new Option("No hay canciones con pistas separadas", ""));
      select.disabled = true;
      button.disabled = true;
      return;
    }
    select.append(new Option("Selecciona una canción…", ""));
    for (const item of items) select.append(new Option(item.title || "Sin título", item.id));
    select.disabled = false;
    button.disabled = false;
  } catch {
    select.replaceChildren(new Option("No se pudo leer la biblioteca", ""));
    select.disabled = true;
    button.disabled = true;
  }
}

// ===================== MASTER IA =====================

function makeCompressor(ctx) {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = -18;
  c.knee.value = 12;
  c.ratio.value = 4;
  c.attack.value = 0.003;
  c.release.value = 0.25;
  return c;
}

function makeWaveshaper(ctx) {
  const ws = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 1.2);
  }
  ws.curve = curve;
  ws.oversample = "2x";
  return ws;
}

async function renderMasteredBuffer() {
  if (!state.tracks.length) return null;
  const sampleRate = 48000;
  const length = Math.max(1, Math.ceil(state.duration * sampleRate));
  const offline = new OfflineAudioContext(2, length, sampleRate);
  const master = offline.createGain();
  master.gain.value = state.masterVolume;
  // Mastering chain.
  const comp = makeCompressor(offline);
  const shaper = makeWaveshaper(offline);
  const outGain = offline.createGain();
  outGain.gain.value = 1;
  master.connect(comp);
  comp.connect(shaper);
  shaper.connect(outGain);
  connectPlugins(offline, state.masterPlugins, outGain, offline.destination);

  const anySolo = state.tracks.some((track) => track.solo);
  for (const track of state.tracks) connectTrackOffline(offline, track, master, anySolo);
  const rendered = await offline.startRendering();
  // Normalize peak to 0.9.
  let peak = 0;
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    const data = rendered.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak > 0) {
    const gain = 0.9 / peak;
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const data = rendered.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] *= gain;
    }
  }
  return rendered;
}

async function renderMasteredBlob() {
  const buf = await renderMasteredBuffer();
  if (!buf) return null;
  const wav = encodeWav(buf);
  return new Blob([wav], { type: "audio/wav" });
}

async function runMaster() {
  const button = $("daw-master");
  if (button) button.disabled = true;
  setStatus("Masterizando mezcla…");
  try {
    const buf = await renderMasteredBuffer();
    if (!buf) throw new Error("Sin pistas");
    addTrack(buf, {
      name: "Master",
      color: "#3ef2c5",
      volume: 1,
      source: null,
    });
    setStatus("Pista Master creada");
  } catch (error) {
    setStatus(`No se pudo masterizar: ${error.message}`, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

function initMasterUI() {
  const btn = $("daw-master");
  if (btn) {
    btn.addEventListener("click", () => {
      runMaster().catch((e) => setStatus(e.message, "error"));
    });
  }
}

function updateMasterButton() {
  const btn = $("daw-master");
  if (btn) btn.disabled = state.tracks.length === 0;
}

let fxTarget = null;

function openFxDialog(target) {
  fxTarget = target;
  const dialog = $("daw-fx-dialog");
  const title = $("daw-fx-target");
  if (title) title.textContent = target.type === "master" ? "Master" : (target.track?.name || "Pista");
  renderFxList();
  if (dialog) dialog.showModal();
}

function getFxPlugins() {
  if (!fxTarget) return [];
  if (fxTarget.type === "master") return state.masterPlugins;
  return fxTarget.track.plugins;
}

function setFxPlugins(list) {
  if (!fxTarget) return;
  if (fxTarget.type === "master") state.masterPlugins = list;
  else fxTarget.track.plugins = list;
}

function rebuildFxTarget() {
  if (!fxTarget) return;
  if (fxTarget.type === "master") rebuildMasterChain();
  else rebuildTrackChain(fxTarget.track);
  updateGains();
}

function renderFxList() {
  const listEl = $("daw-fx-list");
  if (!listEl) return;
  listEl.replaceChildren();
  const plugins = getFxPlugins();
  const addSelect = $("daw-fx-add-type");
  if (addSelect && !addSelect.options.length) {
    for (const pt of PLUGIN_TYPES) addSelect.append(new Option(pt.label, pt.type));
  }
  if (!plugins.length) {
    const p = document.createElement("p");
    p.className = "daw-hint"; p.textContent = "Sin plugins. Añade uno.";
    listEl.append(p);
    return;
  }
  plugins.forEach((cfg, index) => {
    const card = document.createElement("div");
    card.className = "daw-fx-card";
    const head = document.createElement("div");
    head.className = "daw-fx-head";
    const name = document.createElement("strong");
    const pt = PLUGIN_TYPES.find((t) => t.type === cfg.type);
    name.textContent = pt ? pt.label : cfg.type;
    const bypass = document.createElement("label");
    bypass.className = "daw-fx-bypass";
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = !!cfg.bypass;
    cb.addEventListener("change", () => { cfg.bypass = cb.checked; rebuildFxTarget(); });
    bypass.append(cb, document.createTextNode("Bypass"));
    const removeBtn = document.createElement("button");
    removeBtn.type = "button"; removeBtn.className = "daw-quiet"; removeBtn.textContent = "Eliminar";
    removeBtn.addEventListener("click", () => {
      const arr = getFxPlugins();
      arr.splice(index, 1);
      setFxPlugins(arr);
      rebuildFxTarget();
      renderFxList();
    });
    head.append(name, bypass, removeBtn);
    card.append(head);
    // params
    const paramDefs = PLUGIN_PARAMS[cfg.type] || [];
    for (const def of paramDefs) {
      const row = document.createElement("label");
      row.className = "daw-fx-param";
      const span = document.createElement("span");
      span.textContent = def.label;
      const input = document.createElement("input");
      input.type = "range";
      input.min = def.min; input.max = def.max; input.step = def.step;
      input.value = cfg.params[def.key] ?? def.default;
      const val = document.createElement("span");
      val.textContent = input.value;
      input.addEventListener("input", () => {
        cfg.params[def.key] = Number(input.value);
        val.textContent = input.value;
        rebuildFxTarget();
      });
      row.append(span, input, val);
      card.append(row);
    }
    listEl.append(card);
  });
}

const PLUGIN_PARAMS = {
  eq3: [
    { key: "low", label: "Low", min: -12, max: 12, step: 1, default: 0 },
    { key: "mid", label: "Mid", min: -12, max: 12, step: 1, default: 0 },
    { key: "high", label: "High", min: -12, max: 12, step: 1, default: 0 },
  ],
  compressor: [
    { key: "threshold", label: "Threshold", min: -60, max: 0, step: 1, default: -24 },
    { key: "knee", label: "Knee", min: 0, max: 40, step: 1, default: 12 },
    { key: "ratio", label: "Ratio", min: 1, max: 20, step: 0.5, default: 4 },
    { key: "attack", label: "Attack", min: 0, max: 1, step: 0.001, default: 0.003 },
    { key: "release", label: "Release", min: 0.01, max: 1, step: 0.01, default: 0.25 },
  ],
  reverb: [
    { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, default: 0.3 },
    { key: "decay", label: "Decay", min: 0.5, max: 6, step: 0.1, default: 2.5 },
  ],
  delay: [
    { key: "time", label: "Time", min: 0, max: 2, step: 0.01, default: 0.3 },
    { key: "feedback", label: "Feedback", min: 0, max: 0.95, step: 0.01, default: 0.4 },
    { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, default: 0.3 },
  ],
  chorus: [
    { key: "rate", label: "Rate", min: 0.1, max: 8, step: 0.1, default: 1.5 },
    { key: "depth", label: "Depth", min: 0, max: 0.02, step: 0.001, default: 0.005 },
    { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, default: 0.5 },
  ],
  flanger: [
    { key: "rate", label: "Rate", min: 0.1, max: 5, step: 0.1, default: 0.5 },
    { key: "depth", label: "Depth", min: 0, max: 0.01, step: 0.001, default: 0.003 },
    { key: "feedback", label: "Feedback", min: 0, max: 0.95, step: 0.01, default: 0.5 },
    { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, default: 0.5 },
  ],
  distortion: [
    { key: "drive", label: "Drive", min: 0, max: 100, step: 1, default: 50 },
    { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, default: 1 },
  ],
  filter: [
    { key: "frequency", label: "Freq", min: 20, max: 20000, step: 1, default: 1000 },
    { key: "q", label: "Q", min: 0.1, max: 20, step: 0.1, default: 1 },
  ],
  tremolo: [
    { key: "rate", label: "Rate", min: 0.1, max: 20, step: 0.1, default: 5 },
    { key: "depth", label: "Depth", min: 0, max: 1, step: 0.01, default: 0.5 },
  ],
  limiter: [
    { key: "threshold", label: "Threshold", min: -20, max: 0, step: 1, default: -3 },
    { key: "release", label: "Release", min: 0.01, max: 1, step: 0.01, default: 0.1 },
  ],
};

// Default params when adding a plugin.
function defaultPluginParams(type) {
  const defs = PLUGIN_PARAMS[type] || [];
  const params = {};
  for (const d of defs) params[d.key] = d.default;
  return params;
}

function initFxUI() {
  const addBtn = $("daw-fx-add");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      const type = $("daw-fx-add-type")?.value;
      if (!type) return;
      const arr = getFxPlugins();
      arr.push({ type, bypass: false, params: defaultPluginParams(type) });
      setFxPlugins(arr);
      rebuildFxTarget();
      renderFxList();
    });
  }
  const closeBtn = $("daw-fx-close");
  if (closeBtn) closeBtn.addEventListener("click", () => $("daw-fx-dialog").close());
  const masterBtn = $("daw-fx-master");
  if (masterBtn) masterBtn.addEventListener("click", () => openFxDialog({ type: "master" }));
}

function cloneTrackOpts(track, overrides) {
  return {
    name: track.name,
    color: track.color,
    volume: track.volume,
    muted: track.muted,
    solo: track.solo,
    pan: track.pan,
    fadeIn: track.fadeIn,
    fadeOut: track.fadeOut,
    eqLow: track.eqLow,
    eqMid: track.eqMid,
    eqHigh: track.eqHigh,
    source: track.source,
    plugins: (track.plugins || []).map((p) => ({ ...p })),
    ...overrides,
  };
}

function splitTrackAtPlayhead(track) {
  const at = currentTime();
  const cs = track.clipStart || 0;
  const ce = track.clipEnd || track.buffer.duration;
  if (at <= cs + 0.01 || at >= ce - 0.01) {
    setStatus("Cursor fuera del clip", "error");
    return;
  }
  addTrack(track.buffer, cloneTrackOpts(track, { name: `${track.name} A`, clipStart: cs, clipEnd: at }));
  addTrack(track.buffer, cloneTrackOpts(track, { name: `${track.name} B`, clipStart: at, clipEnd: ce }));
  removeTrack(track);
  setStatus("Clip dividido");
}

function applyZoom() {
  state.pixelsPerSecond = 100 * (state.zoom || 1);
  const width = Math.max(1, (state.duration || 0) * state.pixelsPerSecond);
  const rulerInner = $("daw-ruler-inner");
  if (rulerInner) rulerInner.style.width = `${width}px`;
  for (const lane of document.querySelectorAll(".daw-track-lane")) lane.style.width = `${width}px`;
  for (const track of state.tracks) requestAnimationFrame(() => drawWaveform(track));
  const val = $("daw-zoom-value");
  if (val) val.textContent = `${state.zoom}x`;
}

const midiActiveNotes = new Map();

function midiNoteToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function playMidiNote(note, velocity) {
  const ctx = state.ctx || new (window.AudioContext || window.webkitAudioContext)();
  if (!state.ctx) state.ctx = ctx;
  if (ctx.state === "suspended") ctx.resume();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = midiNoteToFreq(note);
  gain.gain.value = (velocity / 127) * 0.3;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  midiActiveNotes.set(note, { osc, gain });
}

function stopMidiNote(note) {
  const entry = midiActiveNotes.get(note);
  if (!entry) return;
  try { entry.gain.gain.exponentialRampToValueAtTime(0.0001, entry.osc.context.currentTime + 0.1); } catch { /* ok */ }
  try { entry.osc.stop(entry.osc.context.currentTime + 0.12); } catch { /* ok */ }
  midiActiveNotes.delete(note);
}

async function initMidi() {
  if (!navigator.requestMIDIAccess) { setStatus("MIDI no soportado", "error"); return; }
  try {
    const access = await navigator.requestMIDIAccess();
    let count = 0;
    for (const input of access.inputs.values()) {
      input.onmidimessage = (e) => {
        const [status, note, velocity] = e.data;
        const cmd = status & 0xf0;
        if (cmd === 0x90 && velocity > 0) playMidiNote(note, velocity);
        else if (cmd === 0x80 || (cmd === 0x90 && velocity === 0)) stopMidiNote(note);
      };
      count++;
    }
    setStatus(count ? `MIDI listo (${count} entrada(s))` : "Sin entradas MIDI");
  } catch (error) {
    setStatus(`MIDI: ${error.message}`, "error");
  }
}

function autoParamSpec(track, key) {
  if (key === "volume") return { min: 0, max: 1 };
  if (key === "pan") return { min: -1, max: 1 };
  if (key.startsWith("plugin:")) {
    const [, idx, pname] = key.split(":");
    const cfg = track.plugins?.[Number(idx)];
    const defs = (cfg && PLUGIN_PARAMS[cfg.type]) || [];
    const def = defs.find((d) => d.key === pname) || { min: 0, max: 1 };
    return { min: def.min, max: def.max };
  }
  return { min: 0, max: 1 };
}

function getAutomationArray(track, key) {
  if (key === "volume") { track.volumeAutomation = track.volumeAutomation || []; return track.volumeAutomation; }
  if (key === "pan") { track.panAutomation = track.panAutomation || []; return track.panAutomation; }
  track.pluginAutomation = track.pluginAutomation || {};
  track.pluginAutomation[key] = track.pluginAutomation[key] || [];
  return track.pluginAutomation[key];
}

function populateAutoSelect(track) {
  const sel = track.autoSelect;
  if (!sel) return;
  const prev = sel.value;
  sel.replaceChildren();
  const optVol = document.createElement("option"); optVol.value = "volume"; optVol.textContent = "Volume"; sel.append(optVol);
  const optPan = document.createElement("option"); optPan.value = "pan"; optPan.textContent = "Pan"; sel.append(optPan);
  (track.plugins || []).forEach((cfg, idx) => {
    const defs = PLUGIN_PARAMS[cfg.type] || [];
    for (const def of defs) {
      const opt = document.createElement("option");
      opt.value = `plugin:${idx}:${def.key}`;
      opt.textContent = `${cfg.type} ${idx + 1}: ${def.label}`;
      sel.append(opt);
    }
  });
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

function drawAutomation(track) {
  const canvas = track.autoCanvas;
  if (!canvas || !track.autoLane || track.autoLane.hidden) return;
  const lane = track.lane;
  const rect = lane.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = 48;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, height);
  g.fillStyle = "rgba(0,0,0,.35)";
  g.fillRect(0, 0, width, height);
  const key = track.autoSelect?.value || "volume";
  const spec = autoParamSpec(track, key);
  const pts = [...getAutomationArray(track, key)].sort((a, b) => a.time - b.time);
  if (pts.length === 0) return;
  g.strokeStyle = track.color || "#4cc9f0";
  g.lineWidth = 2;
  g.beginPath();
  pts.forEach((p, i) => {
    const x = (p.time / Math.max(0.001, state.duration)) * width;
    const norm = (p.value - spec.min) / Math.max(0.0001, spec.max - spec.min);
    const y = height - norm * height;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  });
  g.stroke();
  g.fillStyle = track.color || "#4cc9f0";
  for (const p of pts) {
    const x = (p.time / Math.max(0.001, state.duration)) * width;
    const norm = (p.value - spec.min) / Math.max(0.0001, spec.max - spec.min);
    const y = height - norm * height;
    g.beginPath();
    g.arc(x, y, 4, 0, Math.PI * 2);
    g.fill();
  }
}

function addAutomationPoint(track, e) {
  if (!track.autoCanvas) return;
  const canvas = track.autoCanvas;
  const rect = canvas.getBoundingClientRect();
  const x = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
  const y = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
  const time = (x / Math.max(1, rect.width)) * state.duration;
  const key = track.autoSelect?.value || "volume";
  const spec = autoParamSpec(track, key);
  const norm = 1 - y / Math.max(1, rect.height);
  const value = spec.min + norm * (spec.max - spec.min);
  const pts = getAutomationArray(track, key);
  pts.push({ time, value });
  pts.sort((a, b) => a.time - b.time);
  drawAutomation(track);
  scheduleSave();
}

function removeAutomationPoint(track, e) {
  const canvas = track.autoCanvas;
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const key = track.autoSelect?.value || "volume";
  const pts = getAutomationArray(track, key);
  if (pts.length === 0) return;
  const width = rect.width;
  const height = rect.height;
  let best = -1;
  let bestDist = 1e9;
  pts.forEach((p, i) => {
    const px = (p.time / Math.max(0.001, state.duration)) * width;
    const spec = autoParamSpec(track, key);
    const norm = (p.value - spec.min) / Math.max(0.0001, spec.max - spec.min);
    const py = height - norm * height;
    const d = Math.hypot(px - x, py - y);
    if (d < bestDist) { bestDist = d; best = i; }
  });
  if (best >= 0 && bestDist < 12) {
    pts.splice(best, 1);
    drawAutomation(track);
    scheduleSave();
  }
}

function init() {

  $("daw-record").addEventListener("click", () => {
    if (state.recording) stopRecording();
    else startRecording().catch((error) => setStatus(error.message, "error"));
  });
  $("daw-import").addEventListener("click", () => $("daw-files").click());
  $("daw-empty-import").addEventListener("click", () => $("daw-files").click());
  $("daw-generate-ai")?.addEventListener("click", () => {
    generateWithAI().catch((error) => setStatus(error.message, "error"));
  });
  $("daw-load-song-full")?.addEventListener("click", async () => {
    const id = $("daw-song-full-select").value;
    if (!id) return;
    await loadFullSong(id);
  });
  $("daw-files").addEventListener("change", async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    await importFiles(files);
  });
  $("daw-play").addEventListener("click", () => {
    if (state.playing) pause();
    else play().catch((error) => setStatus(error.message, "error"));
  });
  $("daw-stop").addEventListener("click", stop);
  $("daw-rewind").addEventListener("click", () => seek(0));
  $("daw-export").addEventListener("click", exportMix);
  $("daw-save-library")?.addEventListener("click", () => {
    saveToLibrary().catch((error) => setStatus(error.message, "error"));
  });
  $("daw-master-volume").addEventListener("input", (event) => {
    state.masterVolume = Number(event.target.value) / 100;
    $("daw-master-value").textContent = `${event.target.value}%`;
    if (state.masterGain && state.ctx) {
      state.masterGain.gain.setTargetAtTime(state.masterVolume, state.ctx.currentTime, 0.01);
    }
    scheduleSave();
  });
  $("daw-zoom")?.addEventListener("input", (event) => {
    state.zoom = Number(event.target.value);
    applyZoom();
  });
  $("daw-load-song").addEventListener("click", async () => {
    const id = $("daw-song-select").value;
    if (!id) return;
    try {
      await loadSong(id);
    } catch (error) {
      setStatus(error.message, "error");
    }
  });

  const drop = $("daw-drop");
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.add("is-dragging");
    });
  }
  for (const type of ["dragleave", "drop"]) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.remove("is-dragging");
    });
  }
  drop.addEventListener("drop", async (event) => {
    const files = [...(event.dataTransfer?.files || [])];
    if (files.length) await importFiles(files);
  });

  window.addEventListener("resize", debounce(() => {
    state.tracks.forEach(drawWaveform);
    updatePlayhead();
  }, 120));

  document.addEventListener("keydown", (event) => {
    if (event.target.matches("input, textarea, select")) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (state.playing) pause();
      else play().catch((error) => setStatus(error.message, "error"));
    }
    if (event.code === "Home") {
      event.preventDefault();
      seek(0);
    }
  });

  const params = new URLSearchParams(location.search);
  const jobId = params.get("job");
  const songId = params.get("song");
  const title = params.get("title");
  state.songId = songId || null;
  state.songTitle = title || null;
  if (title) {
    $("daw-project-name").value = title;
    document.title = `${title} · Elite Sound DAW`;
  }

  $("daw-project-name").addEventListener("input", debounce(() => scheduleSave(), 600));

  $("daw-new").addEventListener("click", () => {
    if (state.tracks.length && !confirm("¿Descartar el proyecto actual y crear uno nuevo?")) return;
    newProject();
  });
  $("daw-projects").addEventListener("click", async () => {
    await refreshProjectsList();
    $("daw-projects-dialog").showModal();
  });
  $("daw-projects-close").addEventListener("click", () => $("daw-projects-dialog").close());
  $("daw-midi")?.addEventListener("click", () => initMidi());

  updateEmptyState();
  updateTransport();
  updateDuration();
  applyZoom();
  initMasterUI();
  initFxUI();
  rebuildMasterChain();

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (state.playing) stop(); else if (state.tracks.length) play().catch((e) => setStatus(e.message, "error"));
    } else if (event.code === "Home") {
      event.preventDefault();
      seek(0);
    } else if (event.code === "Delete" || event.code === "Backspace") {
      event.preventDefault();
      if (state.selectedTrack) removeTrack(state.selectedTrack);
    } else if (event.code === "Equal" || event.code === "NumpadAdd") {
      event.preventDefault();
      state.zoom = Math.min(8, state.zoom + 0.5);
      const z = $("daw-zoom"); if (z) z.value = state.zoom;
      applyZoom();
    } else if (event.code === "Minus" || event.code === "NumpadSubtract") {
      event.preventDefault();
      state.zoom = Math.max(1, state.zoom - 0.5);
      const z = $("daw-zoom"); if (z) z.value = state.zoom;
      applyZoom();
    } else if (event.code === "Escape") {
      document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    }
  });

  loadLibrary();
  loadFullLibrary();
  if (jobId) {
    loadSeparation(jobId).catch((error) => setStatus(error.message, "error"));
  } else if (songId) {
    loadSong(songId).catch((error) => setStatus(error.message, "error"));
  } else {
    const lastId = localStorage.getItem("daw:lastProject");
    if (lastId) {
      dbGet(lastId).then((project) => {
        if (project) loadProject(project).catch((e) => console.warn(e));
      }).catch(() => {});
    }
  }
}

init();

// Close the glass menu when an item is chosen or clicking outside.
const dawMenu = document.getElementById("daw-menu");
if (dawMenu) {
  const panel = dawMenu.querySelector(".daw-menu-panel");
  const placeMenuPanel = () => {
    if (!dawMenu.open || !panel) return;
    const transport = document.querySelector(".daw-transport");
    const menuRect = dawMenu.getBoundingClientRect();
    const below = transport ? transport.getBoundingClientRect().bottom + 8 : menuRect.bottom + 8;
    // Keep the panel below the transport bar so it never covers its controls.
    panel.style.top = `${Math.max(menuRect.bottom + 8, below) - menuRect.top}px`;
  };
  dawMenu.addEventListener("toggle", () => {
    if (dawMenu.open) requestAnimationFrame(placeMenuPanel);
  });
  window.addEventListener("resize", placeMenuPanel);
  dawMenu.querySelectorAll(".daw-menu-item").forEach((item) => {
    item.addEventListener("click", () => { dawMenu.open = false; });
  });
  // Use pointerdown so the underlying control can still receive the following click.
  document.addEventListener("pointerdown", (event) => {
    if (dawMenu.open && !dawMenu.contains(event.target)) dawMenu.open = false;
  });
}

// Keep the page in sync with the running service across rebuilds/restarts.
let pageVersion = null;
function notePageVersion(response) {
  const version = response?.headers?.get?.("X-Page-Version");
  if (!version) return;
  if (pageVersion === null) { pageVersion = version; return; }
  if (version === pageVersion) return;
  setStatus("Nueva versión detectada, recargando…");
  setTimeout(() => location.reload(), 800);
}
setInterval(() => {
  if (document.visibilityState === "visible") fetch("/api/info").then(notePageVersion).catch(() => {});
}, 30000);
