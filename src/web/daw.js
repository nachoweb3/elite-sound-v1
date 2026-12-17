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
  raf: 0,
  colorIndex: 0,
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
    if (ctx && track.gain) track.gain.gain.setTargetAtTime(value, ctx.currentTime, 0.01);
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
  name.addEventListener("input", () => { track.name = name.value; });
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
  const solo = document.createElement("button");
  solo.type = "button";
  solo.className = "daw-track-btn";
  solo.textContent = "S";
  solo.title = "Solo";
  solo.setAttribute("aria-label", `Solo ${track.name}`);
  solo.setAttribute("aria-pressed", "false");
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "daw-track-btn daw-remove";
  remove.textContent = "×";
  remove.title = "Eliminar pista";
  remove.setAttribute("aria-label", `Eliminar ${track.name}`);
  mute.addEventListener("click", () => { track.muted = !track.muted; updateGains(); });
  solo.addEventListener("click", () => { track.solo = !track.solo; updateGains(); });
  remove.addEventListener("click", () => removeTrack(track));
  controls.append(mute, solo, remove);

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
  });
  volume.append(volumeLabel, volumeInput, volumeValue);

  head.append(title, controls, volume);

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

  el.append(head, lane);
  track.el = el;
  track.canvas = canvas;
  track.lane = lane;
  track.muteBtn = mute;
  track.soloBtn = solo;
  track.volumeInput = volumeInput;
  track.volumeValue = volumeValue;
  $("daw-tracks").append(el);
  drawWaveform(track);
  requestAnimationFrame(() => drawWaveform(track));
}

function addTrack(buffer, name, color) {
  const ctx = ensureContext();
  const track = {
    id: `t${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || "Pista",
    color: color || COLORS[state.colorIndex++ % COLORS.length],
    buffer,
    volume: 1,
    muted: false,
    solo: false,
    gain: ctx.createGain(),
  };
  track.gain.gain.value = 1;
  track.gain.connect(state.masterGain);
  state.tracks.push(track);
  // Show the track area before measuring the lane, or the waveform canvas is 1×1.
  updateEmptyState();
  renderTrack(track);
  updateDuration();
  updateGains();
  return track;
}

function stopSources() {
  for (const source of state.sources) {
    try { source.stop(); } catch { /* already stopped */ }
    try { source.disconnect(); } catch { /* already disconnected */ }
  }
  state.sources = [];
}

function startSources(offset) {
  const ctx = state.ctx;
  stopSources();
  if (!ctx) return;
  for (const track of state.tracks) {
    if (!track.buffer || offset >= track.buffer.duration) continue;
    const source = ctx.createBufferSource();
    source.buffer = track.buffer;
    source.connect(track.gain);
    source.start(0, offset);
    state.sources.push(source);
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
    tick.style.left = `${(t / state.duration) * 100}%`;
    tick.textContent = formatTime(t);
    inner.append(tick);
  }
}

function updateDuration() {
  state.duration = state.tracks.reduce((max, track) => Math.max(max, track.buffer?.duration || 0), 0);
  if (state.offset > state.duration) state.offset = state.duration;
  renderRuler();
  updatePlayhead();
  const hasTracks = state.tracks.length > 0;
  $("daw-export").disabled = !hasTracks;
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
  try { track.gain?.disconnect(); } catch { /* already disconnected */ }
  track.el?.remove();
  updateDuration();
  updateEmptyState();
  updateGains();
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

async function exportMix() {
  if (!state.tracks.length) return;
  const button = $("daw-export");
  button.disabled = true;
  setStatus("Exportando mezcla…");
  try {
    const sampleRate = 48000;
    const length = Math.max(1, Math.ceil(state.duration * sampleRate));
    const offline = new OfflineAudioContext(2, length, sampleRate);
    const master = offline.createGain();
    master.gain.value = state.masterVolume;
    master.connect(offline.destination);
    const anySolo = state.tracks.some((track) => track.solo);
    for (const track of state.tracks) {
      if (!track.buffer) continue;
      const gain = offline.createGain();
      gain.gain.value = track.muted ? 0 : (anySolo && !track.solo) ? 0 : track.volume;
      gain.connect(master);
      const source = offline.createBufferSource();
      source.buffer = track.buffer;
      source.connect(gain);
      source.start(0);
    }
    const rendered = await offline.startRendering();
    const wav = encodeWav(rendered);
    const blob = new Blob([wav], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${projectTitle()}-mix.wav`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setStatus("Mezcla exportada");
  } catch (error) {
    setStatus(`No se pudo exportar: ${error.message}`, "error");
  } finally {
    button.disabled = false;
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
      const buffer = await decodeArrayBuffer(await file.arrayBuffer());
      addTrack(buffer, file.name.replace(/\.[^.]+$/, ""), COLORS[state.colorIndex++ % COLORS.length]);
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
  let loaded = 0;
  for (const stem of stems) {
    try {
      const response = await fetch(stem.url);
      if (!response.ok) throw new Error(`Error ${response.status}`);
      const buffer = await decodeArrayBuffer(await response.arrayBuffer());
      const color = STEM_COLORS[stem.key] || COLORS[state.colorIndex++ % COLORS.length];
      addTrack(buffer, stem.label || stem.key, color);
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

function init() {
  $("daw-import").addEventListener("click", () => $("daw-files").click());
  $("daw-empty-import").addEventListener("click", () => $("daw-files").click());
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
  $("daw-master-volume").addEventListener("input", (event) => {
    state.masterVolume = Number(event.target.value) / 100;
    $("daw-master-value").textContent = `${event.target.value}%`;
    if (state.masterGain && state.ctx) {
      state.masterGain.gain.setTargetAtTime(state.masterVolume, state.ctx.currentTime, 0.01);
    }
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
  if (title) document.title = `${title} · Elite Sound DAW`;

  updateEmptyState();
  updateTransport();
  updateDuration();

  if (jobId) {
    loadSeparation(jobId).catch((error) => setStatus(error.message, "error"));
    loadLibrary();
  } else if (songId) {
    loadSong(songId).catch((error) => setStatus(error.message, "error"));
    loadLibrary();
  } else {
    loadLibrary();
  }
}

init();
