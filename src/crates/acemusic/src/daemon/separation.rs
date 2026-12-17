//! AI stem separation: an isolated Demucs worker, model downloads and job storage.
//!
//! The generation engine is never touched. Each separation is copied out of the
//! song's version directory, processed by a short-lived Python worker and staged
//! into a destination folder only after every output file has been validated.
use super::App;
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, Write},
    path::{Component, Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Condvar, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const WORKER_PY: &[u8] = include_bytes!("../../../../separation/worker.py");
const ENGINE_PY: &[u8] = include_bytes!("../../../../separation/demucs_engine.py");
const ENGINE_ID: &str = "demucs";
const DEFAULT_ENDPOINT: &str = "https://huggingface.co";
const MODEL_MARGIN_BYTES: u64 = 64 * 1024 * 1024;
const AUDIO_MARGIN_BYTES: u64 = 32 * 1024 * 1024;
const MAX_SAMPLES: u64 = 48_000 * 60 * 60 * 3;
const SEPARATION_PIP: &str = "AUDIO_SEPARATION";

/// All multi-stem keys in the order shown in the interface.
fn all_stem_keys() -> &'static [&'static str] {
    &[
        "vocals",
        "backing_vocals",
        "drums",
        "bass",
        "guitar",
        "piano",
        "percussion",
        "strings",
        "synth",
        "brass",
        "woodwinds",
        "fx",
        "other",
    ]
}

fn stem_label(key: &str) -> &'static str {
    match key {
        "vocals" => "Vocals",
        "backing_vocals" => "Backing Vocals",
        "instrumental" => "Instrumental",
        "drums" => "Drums",
        "bass" => "Bass",
        "guitar" => "Guitar",
        "piano" => "Keyboard / Piano",
        "percussion" => "Percussion",
        "strings" => "Strings",
        "synth" => "Synth",
        "brass" => "Brass",
        "woodwinds" => "Woodwinds",
        "fx" => "Sound Effects / FX",
        "other" => "Other / Remaining instruments",
        _ => "Stem",
    }
}

fn unsupported_reason(key: &str) -> &'static str {
    match key {
        "backing_vocals" => "Demucs does not separate backing vocals individually; they stay in Vocals / Other.",
        "percussion" | "strings" | "synth" | "brass" | "woodwinds" => {
            "Demucs does not separate this instrument individually; it stays in Other / Remaining instruments."
        }
        "fx" => "Demucs does not separate sound effects individually; they stay in Other / Remaining instruments.",
        _ => "Not supported by the selected engine.",
    }
}

fn model_supported_keys(id: &str) -> &'static [&'static str] {
    match id {
        "htdemucs" => &["vocals", "drums", "bass", "other"],
        _ => &["vocals", "drums", "bass", "guitar", "piano", "other"],
    }
}

struct ModelSpec {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    modes: &'static [&'static str],
    repo: &'static str,
    files: &'static [(&'static str, u64, &'static str, bool)],
}

const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "htdemucs",
        label: "HTDemucs",
        description: "Fast 4-stem model. Best for a clean vocal + instrumental split and for drums, bass and other instruments.",
        modes: &["vocals", "multi"],
        repo: "adefossez/HTDemucs",
        files: &[
            ("htdemucs.yaml", 21, "239c445d0b14454d541ad8bd9bb271c9e536d267e8a4625208744cbb2e7bb66c", false),
            ("955717e8.safetensors", 84_025_440, "d9fa14133cfcc034a6758923bb3a8ca9f8dfd0b582134643bbf83f72c17576dd", true),
        ],
    },
    ModelSpec {
        id: "htdemucs_6s",
        label: "HTDemucs 6-stem",
        description: "Adds guitar and keyboard / piano to the 4-stem model. Used for multi-stem separation.",
        modes: &["vocals", "multi"],
        repo: "adefossez/HTDemucs-6s",
        files: &[
            ("htdemucs_6s.yaml", 21, "207405151270af8fd81c2373c25d27950916682ac91dca7884a11ce13dad6f58", false),
            ("5c90dfd2.safetensors", 54_885_744, "d2a1745f0744721f6b8ca5bf469b67c651ea5ed1b52998cab033b2158609d411", true),
        ],
    },
];

fn model_spec(id: &str) -> Result<&'static ModelSpec> {
    MODELS
        .iter()
        .find(|model| model.id == id)
        .ok_or_else(|| anyhow!("Unknown separation model"))
}

fn total_bytes(spec: &ModelSpec) -> u64 {
    spec.files.iter().map(|(_, size, _, _)| *size).sum()
}

struct Running {
    job_id: String,
    #[cfg(unix)]
    pgid: i32,
    #[cfg(windows)]
    job: super::windows_job::JobObject,
}

struct Inner {
    jobs: Vec<Value>,
    downloads: HashMap<String, Value>,
}

pub(super) struct SeparationService {
    profile: acemusic::runtime::Profile,
    audio_root: PathBuf,
    models_root: PathBuf,
    jobs_root: PathBuf,
    metadata_path: PathBuf,
    state: Mutex<Inner>,
    queue: Condvar,
    closing: AtomicBool,
    running: Mutex<Option<Running>>,
    engine: Mutex<Option<Value>>,
    verified: Mutex<HashMap<String, bool>>,
}

fn epoch_now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn is_active(job: &Value) -> bool {
    matches!(
        job["status"].as_str().unwrap_or(""),
        "queued" | "preparing_audio" | "loading_model" | "separating" | "processing_output" | "saving"
    )
}

fn job_status(job: &Value) -> &str {
    job["status"].as_str().unwrap_or("")
}

/// Strip path separators, control characters and Windows-reserved names.
fn sanitize_filename(name: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut last_space = false;
    for ch in name.chars() {
        let mapped = if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            ' '
        } else {
            ch
        };
        if mapped.is_whitespace() {
            if !last_space && !out.is_empty() {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(mapped);
            last_space = false;
        }
        if out.chars().count() >= 80 {
            break;
        }
    }
    let trimmed = out.trim().trim_end_matches(['.', ' ']).trim();
    let mut clean = if trimmed.is_empty() { fallback.to_string() } else { trimmed.to_string() };
    let stem = clean.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        clean.insert(0, '_');
    }
    clean
}

fn absolute_clean(path: &str, base: &Path) -> Result<PathBuf> {
    let raw = path.trim();
    if raw.is_empty() || raw.contains('\0') {
        bail!("Enter an output folder");
    }
    let given = Path::new(raw);
    let joined = if given.is_absolute() {
        given.to_path_buf()
    } else {
        for component in given.components() {
            match component {
                Component::Normal(_) | Component::CurDir => {}
                _ => bail!("Path traversal is not allowed in the output folder"),
            }
        }
        base.join(given)
    };
    if !joined.is_absolute() {
        bail!("The output folder must be an absolute path or a relative folder name");
    }
    let mut clean = PathBuf::new();
    let mut normal_count = 0usize;
    for component in joined.components() {
        match component {
            Component::Prefix(prefix) => clean.push(prefix.as_os_str()),
            Component::RootDir => clean.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => bail!("Path traversal is not allowed in the output folder"),
            Component::Normal(part) => {
                normal_count += 1;
                clean.push(part);
            }
        }
    }
    if normal_count == 0 {
        bail!("Choose a subfolder for the separated stems");
    }
    // Resolve the closest existing ancestor so junctions/symlinks and short names
    // are normalized before the destination is recorded.
    let mut existing = clean.clone();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name().map(|n| n.to_os_string()) else {
            bail!("The output folder is not valid");
        };
        tail.push(name);
        if !existing.pop() {
            bail!("The output folder is not valid");
        }
    }
    if !existing.is_dir() {
        bail!("The output destination is a file, not a folder");
    }
    let mut resolved = crate::service::canonical(&existing)?;
    for part in tail.iter().rev() {
        resolved.push(part);
    }
    Ok(resolved)
}

fn available_space(path: &Path) -> Result<u64> {
    let mut probe = path.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            bail!("Could not find an existing disk for the output folder");
        }
    }
    fs2::available_space(&probe).map_err(|error| anyhow!("Could not read free disk space: {error}"))
}

fn free_space_text(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / 1_073_741_824.0)
}

fn remove_dir(path: &Path) {
    if path.exists()
        && let Err(error) = fs::remove_dir_all(path)
    {
        eprintln!("Separation cleanup {}: {error}", path.display());
    }
}

fn sha256_file(path: &Path) -> Result<(u64, String)> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut total = 0u64;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
    Ok((total, hex(&hasher.finalize())))
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn verify_file(path: &Path, size: u64, expected: &str) -> bool {
    path.is_file()
        && fs::metadata(path).map(|m| m.len() == size).unwrap_or(false)
        && sha256_file(path).map(|(_, hash)| hash == expected).unwrap_or(false)
}

fn files_ready(models_root: &Path, spec: &ModelSpec) -> bool {
    let dir = models_root.join(spec.id);
    for &(name, size, hash, _) in spec.files {
        if !verify_file(&dir.join(name), size, hash) {
            return false;
        }
    }
    true
}

fn endpoint() -> String {
    std::env::var("HF_ENDPOINT")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_ENDPOINT.to_string())
        .trim_end_matches('/')
        .to_string()
}

fn move_into_place(from: &Path, to: &Path, overwrite: bool) -> Result<()> {
    if to.exists() && !overwrite {
        bail!("FILES_EXIST:{}", to.display());
    }
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(rename_error) => {
            // Cross-volume moves: copy beside the target, then rename atomically.
            if !overwrite && to.exists() {
                bail!("FILES_EXIST:{}", to.display());
            }
            let tmp = to.with_file_name(format!(
                ".{}.part-{}",
                to.file_name().and_then(|n| n.to_str()).unwrap_or("stem"),
                std::process::id()
            ));
            let copied = fs::copy(from, &tmp).and_then(|_| {
                if to.exists() {
                    let _ = fs::remove_file(to);
                }
                fs::rename(&tmp, to)
            });
            if let Err(error) = copied {
                let _ = fs::remove_file(&tmp);
                return Err(anyhow!(
                    "Could not move a stem to {}: {error} (rename: {rename_error})",
                    to.display()
                ));
            }
            let _ = fs::remove_file(from);
            Ok(())
        }
    }
}

fn crc_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    for (index, slot) in table.iter_mut().enumerate() {
        let mut value = index as u32;
        for _ in 0..8 {
            value = if value & 1 != 0 { 0xEDB8_8320 ^ (value >> 1) } else { value >> 1 };
        }
        *slot = value;
    }
    table
}

fn crc32_file(path: &Path) -> Result<u32> {
    let table = crc_table();
    let mut file = File::open(path)?;
    let mut buffer = vec![0u8; 256 * 1024];
    let mut crc = 0xFFFF_FFFFu32;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        for byte in &buffer[..read] {
            crc = table[((crc ^ *byte as u32) & 0xFF) as usize] ^ (crc >> 8);
        }
    }
    Ok(!crc)
}

/// Write a standard ZIP archive (stored entries, UTF-8 names) without extra crates.
fn write_zip(entries: &[(String, PathBuf)], out: &Path) -> Result<()> {
    let tmp = out.with_extension("zip.part");
    let mut file = File::create(&tmp)?;
    let mut central: Vec<u8> = Vec::new();
    let mut offset: u64 = 0;
    let count = entries.len();
    if count > u16::MAX as usize {
        bail!("Too many files for a ZIP archive");
    }
    for (name, path) in entries {
        let size = fs::metadata(path)
            .with_context(|| format!("Stem file missing: {}", path.display()))?
            .len();
        if size > u32::MAX as u64 || offset > u32::MAX as u64 {
            bail!("The stems are too large for a ZIP archive (limit 4 GB)");
        }
        let name_bytes = name.as_bytes();
        if name_bytes.len() > u16::MAX as usize {
            bail!("Stem filename is too long");
        }
        let crc = crc32_file(path)?;
        let mut local = Vec::with_capacity(30 + name_bytes.len());
        local.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        local.extend_from_slice(&20u16.to_le_bytes());
        local.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 names
        local.extend_from_slice(&0u16.to_le_bytes()); // stored
        local.extend_from_slice(&0u16.to_le_bytes()); // time
        local.extend_from_slice(&0u16.to_le_bytes()); // date
        local.extend_from_slice(&crc.to_le_bytes());
        local.extend_from_slice(&(size as u32).to_le_bytes());
        local.extend_from_slice(&(size as u32).to_le_bytes());
        local.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        local.extend_from_slice(&0u16.to_le_bytes());
        local.extend_from_slice(name_bytes);
        file.write_all(&local)?;
        let mut source = File::open(path)?;
        let copied = std::io::copy(&mut source, &mut file)?;
        if copied != size {
            bail!("A stem changed while the ZIP was being written");
        }
        let mut entry = Vec::with_capacity(46 + name_bytes.len());
        entry.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        entry.extend_from_slice(&0x031Eu16.to_le_bytes()); // made by: Unix, 3.0
        entry.extend_from_slice(&20u16.to_le_bytes());
        entry.extend_from_slice(&0x0800u16.to_le_bytes());
        entry.extend_from_slice(&0u16.to_le_bytes());
        entry.extend_from_slice(&0u16.to_le_bytes());
        entry.extend_from_slice(&0u16.to_le_bytes());
        entry.extend_from_slice(&crc.to_le_bytes());
        entry.extend_from_slice(&(size as u32).to_le_bytes());
        entry.extend_from_slice(&(size as u32).to_le_bytes());
        entry.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        entry.extend_from_slice(&0u16.to_le_bytes()); // extra
        entry.extend_from_slice(&0u16.to_le_bytes()); // comment
        entry.extend_from_slice(&0u16.to_le_bytes()); // disk
        entry.extend_from_slice(&0u16.to_le_bytes()); // internal attributes
        entry.extend_from_slice(&(0o100644u32 << 16).to_le_bytes()); // external attributes
        entry.extend_from_slice(&(offset as u32).to_le_bytes());
        entry.extend_from_slice(name_bytes);
        central.extend_from_slice(&entry);
        offset += 30 + name_bytes.len() as u64 + size;
    }
    let central_offset = file.stream_position()?;
    file.write_all(&central)?;
    let mut end = Vec::with_capacity(22);
    end.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    end.extend_from_slice(&(count as u16).to_le_bytes());
    end.extend_from_slice(&(count as u16).to_le_bytes());
    end.extend_from_slice(&(central.len() as u32).to_le_bytes());
    end.extend_from_slice(&(central_offset as u32).to_le_bytes());
    end.extend_from_slice(&0u16.to_le_bytes());
    file.write_all(&end)?;
    file.sync_all()?;
    drop(file);
    if out.exists() {
        fs::remove_file(out)?;
    }
    fs::rename(&tmp, out)?;
    Ok(())
}

impl SeparationService {
    pub(super) fn new(
        profile: acemusic::runtime::Profile,
        audio_root: &Path,
        models_root: &Path,
        songs_root: &Path,
    ) -> Result<Self> {
        let audio_root = crate::service::canonical(audio_root).unwrap_or_else(|_| audio_root.to_path_buf());
        let jobs_root = audio_root.join("separations");
        fs::create_dir_all(&jobs_root)?;
        let metadata_path = songs_root.join("separations.json");
        let jobs = match fs::read(&metadata_path) {
            Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(doc) => doc["jobs"].as_array().cloned().unwrap_or_default(),
                Err(error) => {
                    eprintln!("Ignoring unreadable separations metadata: {error}");
                    let backup = metadata_path.with_extension("json.bad");
                    let _ = fs::copy(&metadata_path, backup);
                    Vec::new()
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.into()),
        };
        let mut jobs = jobs;
        let mut changed = false;
        for job in jobs.iter_mut() {
            if is_active(job) {
                job["status"] = json!("failed");
                job["stage"] = json!("interrupted");
                job["error"] = json!("Separation was interrupted because Elite Sound V1 stopped.");
                job["finished"] = json!(epoch_now());
                job["progress"] = Value::Null;
                changed = true;
                if let Some(id) = job["id"].as_str() {
                    remove_dir(&jobs_root.join(id));
                }
            }
        }
        let service = Self {
            profile,
            audio_root,
            models_root: models_root.join("audio-separation"),
            jobs_root,
            metadata_path,
            state: Mutex::new(Inner { jobs, downloads: HashMap::new() }),
            queue: Condvar::new(),
            closing: AtomicBool::new(false),
            running: Mutex::new(None),
            engine: Mutex::new(None),
            verified: Mutex::new(HashMap::new()),
        };
        if changed {
            let inner = service.state.lock().unwrap();
            service.persist_locked(&inner);
        }
        Ok(service)
    }

    fn file_ok_cached(&self, model: &str, name: &str, path: &Path, size: u64, hash: &str) -> bool {
        let key = format!("{model}:{name}");
        if self.verified.lock().unwrap().get(&key).copied() == Some(true) {
            return true;
        }
        let ok = verify_file(path, size, hash);
        if ok {
            self.verified.lock().unwrap().insert(key, true);
        }
        ok
    }

    fn model_ready(&self, spec: &ModelSpec) -> bool {
        let dir = self.models_root.join(spec.id);
        for &(name, size, hash, _) in spec.files {
            if !self.file_ok_cached(spec.id, name, &dir.join(name), size, hash) {
                return false;
            }
        }
        true
    }

    fn forget_verified(&self, model: &str) {
        let prefix = format!("{model}:");
        self.verified.lock().unwrap().retain(|key, _| !key.starts_with(&prefix));
    }

    fn persist_locked(&self, inner: &Inner) {
        let doc = json!({"version": 1, "jobs": inner.jobs});
        if let Err(error) = super::store::write_json(&self.metadata_path, &doc) {
            eprintln!("Saving separations metadata: {error}");
        }
    }

    fn update_job<F: FnOnce(&mut Value)>(&self, id: &str, persist: bool, change: F) -> Option<Value> {
        let mut inner = self.state.lock().unwrap();
        let job = inner.jobs.iter_mut().find(|job| job["id"] == id)?;
        change(job);
        let updated = job.clone();
        if persist {
            self.persist_locked(&inner);
        }
        Some(updated)
    }

    fn job(&self, id: &str) -> Result<Value> {
        self.state
            .lock()
            .unwrap()
            .jobs
            .iter()
            .find(|job| job["id"] == id)
            .cloned()
            .ok_or_else(|| anyhow!("No separation {id}"))
    }

    pub(super) fn job_for_api(&self, id: &str) -> Result<Value> {
        Ok(self.job(id)?)
    }

    fn set_status(&self, id: &str, status: &str, stage: &str) {
        self.update_job(id, true, |job| {
            job["status"] = json!(status);
            job["stage"] = json!(stage);
        });
    }

    // ------------------------------------------------------------------ status

    fn probe_engine(&self) -> Value {
        {
            let cache = self.engine.lock().unwrap();
            if let Some(value) = cache.as_ref() {
                if value["installed"].as_bool() == Some(true) {
                    return value.clone();
                }
                if let Some(at) = value["_at"].as_f64()
                    && epoch_now() - at < 5.0
                {
                    return value.clone();
                }
            }
        }
        let mut command = self.profile.command();
        command
            .args(["-c", "import importlib.metadata as m; print(m.version('demucs'))"])
            .env("PYTHONUTF8", "1")
            .stdin(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let value = match command.output() {
            Ok(output) if output.status.success() => {
                let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
                json!({"id": ENGINE_ID, "name": "Demucs", "installed": true, "version": if version.is_empty() { "unknown".to_string() } else { version }, "error": null})
            }
            Ok(output) => {
                let detail = String::from_utf8_lossy(&output.stderr).trim().chars().rev().take(400).collect::<String>().chars().rev().collect::<String>();
                json!({"id": ENGINE_ID, "name": "Demucs", "installed": false, "version": null, "error": format!("The audio separation engine is not available in the Elite Sound V1 Python environment. {detail}")})
            }
            Err(error) => json!({"id": ENGINE_ID, "name": "Demucs", "installed": false, "version": null, "error": format!("Could not start the separation environment: {error}")}),
        };
        let mut cached = value.clone();
        cached["_at"] = json!(epoch_now());
        *self.engine.lock().unwrap() = Some(cached);
        value
    }

    fn primary_engine(&self) -> Value {
        // ACE-Step 1.5 Extract needs a Base DiT; Turbo/SFT checkpoints are never used
        // for extraction and no Base model is installed by this build.
        let step = self.models_root.parent().unwrap_or(&self.models_root).join("step15");
        let mut base_files = Vec::new();
        if step.is_dir()
            && let Ok(entries) = fs::read_dir(&step)
        {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.contains("base") {
                    base_files.push(name);
                }
            }
        }
        let base_installed = !base_files.is_empty();
        json!({
            "name": "ACE-Step 1.5 Extract",
            "available": false,
            "base_installed": base_installed,
            "requirement": "ACE-Step 1.5 Extract requires a Base model (for example acestep-v15-base or acestep-v15-xl-base). Turbo and SFT models cannot run Extract.",
            "reason": if base_installed {
                "A Base-looking folder exists, but ACE-Step Extract is not configured in this build; Demucs is used instead. Your generation model is not changed."
            } else {
                "No ACE-Step 1.5 Base model is installed. Your installed Flash / Turbo generation model is not changed and cannot run Extract. Install a separate Base model for ACE-Step Extract, or use the included local Demucs engine."
            }
        })
    }

    fn models_json(&self) -> Vec<Value> {
        let engine = self.probe_engine();
        MODELS
            .iter()
            .map(|spec| {
                let dir = self.models_root.join(spec.id);
                let files: Vec<Value> = spec
                    .files
                    .iter()
                    .map(|&(name, size, hash, _)| {
                        json!({"name": name, "size": size, "sha256": hash, "installed": self.file_ok_cached(spec.id, name, &dir.join(name), size, hash)})
                    })
                    .collect();
                let installed = files.iter().all(|file| file["installed"] == true);
                json!({
                    "id": spec.id,
                    "label": spec.label,
                    "description": spec.description,
                    "size": total_bytes(spec),
                    "installed": installed,
                    "files": files,
                    "modes": if spec.id == "htdemucs" { vec!["multi"] } else { vec!["vocals", "multi"] },
                    "available": engine["installed"] == true,
                    "repo": format!("adefossez/{}", spec.repo.trim_start_matches("adefossez/")),
                })
            })
            .collect()
    }

    fn stem_options(&self) -> Vec<Value> {
        all_stem_keys()
            .iter()
            .map(|key| {
                let supported = *key == "vocals" || *key == "drums" || *key == "bass" || *key == "guitar" || *key == "piano" || *key == "other";
                let note = if *key == "other" {
                    "Includes percussion, strings, synths, brass, woodwinds, backing vocals and FX when present."
                } else if !supported {
                    unsupported_reason(key)
                } else {
                    ""
                };
                json!({"key": key, "label": stem_label(key), "supported": supported, "reason": if supported { Value::Null } else { json!(note) }, "note": note})
            })
            .collect()
    }

    pub(super) fn status(&self) -> Result<Value> {
        let engine = self.probe_engine();
        let models = self.models_json();
        let downloads: serde_json::Map<String, Value> = self.state.lock().unwrap().downloads.clone().into_iter().collect();
        let active = self
            .state
            .lock()
            .unwrap()
            .jobs
            .iter()
            .find(|job| is_active(job))
            .cloned()
            .unwrap_or(Value::Null);
        let models_installed = models.iter().any(|model| model["installed"] == true);
        let hardware = self.hardware_json();
        Ok(json!({
            "engine": engine,
            "models": models,
            "downloads": downloads,
            "hardware": hardware,
            "primary_engine": self.primary_engine(),
            "stem_options": self.stem_options(),
            "active_job": active,
            "models_installed": models_installed,
            "models_root": self.models_root.to_string_lossy(),
            "output_root": self.audio_root.to_string_lossy(),
            "pip": SEPARATION_PIP,
        }))
    }

    fn hardware_json(&self) -> Value {
        let path = self.audio_root.join("versions").join("last_hardware.json");
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .unwrap_or_else(|| json!({"gpu": null, "cuda_available": null, "devices": [], "note": "GPU details are detected by Elite Sound V1."}))
    }

    // ------------------------------------------------------------------ models

    fn set_download(&self, id: &str, value: Value) {
        self.state.lock().unwrap().downloads.insert(id.to_string(), value);
    }

    fn download_active(&self, id: &str) -> bool {
        self.state
            .lock()
            .unwrap()
            .downloads
            .get(id)
            .and_then(|d| d["status"].as_str())
            == Some("downloading")
    }

    pub(super) fn models_action(self: &Arc<Self>, data: &Value) -> Result<Value> {
        let action = data["action"].as_str().unwrap_or("");
        match action {
            "install" | "update" => {
                let requested = data["model"].as_str().unwrap_or("all");
                let targets: Vec<&'static ModelSpec> = if requested == "all" || requested.is_empty() {
                    MODELS.iter().collect()
                } else {
                    vec![model_spec(requested)?]
                };
                if self.probe_engine()["installed"] != true {
                    bail!("MODEL_MISSING:{}", self.probe_engine()["error"].as_str().unwrap_or("The audio separation engine is not installed."));
                }
                let mut pending = Vec::new();
                for spec in &targets {
                    if self.download_active(spec.id) {
                        bail!("{} is already downloading", spec.label);
                    }
                    if !self.model_ready(spec) {
                        pending.push(*spec);
                    }
                }
                if pending.is_empty() {
                    return Ok(json!({"ok": true, "up_to_date": true, "downloads": self.status()?["downloads"]}));
                }
                if data["confirm"].as_bool() != Some(true) {
                    let bytes: u64 = pending.iter().map(|spec| total_bytes(spec)).sum();
                    bail!(
                        "MODEL_CONFIRM_REQUIRED:Download {} ({}) to install or repair the audio separation model files.",
                        pending.iter().map(|spec| spec.label).collect::<Vec<_>>().join(" + "),
                        free_space_text(bytes)
                    );
                }
                let bytes: u64 = pending.iter().map(|spec| total_bytes(spec)).sum();
                let free = available_space(&self.models_root)?;
                if free < bytes + MODEL_MARGIN_BYTES {
                    bail!(
                        "Not enough free disk space for the separation models: need {} plus 64 MB of margin, but only {} is free.",
                        free_space_text(bytes),
                        free_space_text(free)
                    );
                }
                for spec in &pending {
                    self.forget_verified(spec.id);
                    self.set_download(
                        spec.id,
                        json!({"status": "downloading", "bytes": 0, "total": total_bytes(spec), "fraction": 0.0, "error": null}),
                    );
                }
                let service = self.clone();
                let queue: Vec<ModelSpec> = pending
                    .iter()
                    .map(|s| ModelSpec {
                        id: s.id,
                        label: s.label,
                        description: s.description,
                        modes: s.modes,
                        repo: s.repo,
                        files: s.files,
                    })
                    .collect();
                thread::spawn(move || {
                    for spec in queue {
                        match service.download_model(&spec) {
                            Ok(()) => service.set_download(
                                spec.id,
                                json!({"status": "done", "bytes": total_bytes(&spec), "total": total_bytes(&spec), "fraction": 1.0, "error": null}),
                            ),
                            Err(error) => {
                                let message = error.to_string();
                                eprintln!("Separation model {}: {message}", spec.id);
                                service.set_download(
                                    spec.id,
                                    json!({"status": "failed", "bytes": 0, "total": total_bytes(&spec), "fraction": 0.0, "error": message}),
                                );
                            }
                        }
                    }
                });
                Ok(json!({"ok": true, "started": true, "downloads": self.status()?["downloads"]}))
            }
            "remove" => {
                let spec = model_spec(data["model"].as_str().unwrap_or(""))?;
                if data["confirm"].as_bool() != Some(true) {
                    bail!(
                        "MODEL_CONFIRM_REQUIRED:Confirm removing {} ({}). This deletes its downloaded model files; stems already extracted stay untouched.",
                        spec.label,
                        free_space_text(total_bytes(spec))
                    );
                }
                if self.download_active(spec.id) {
                    bail!("Wait for the download to finish before removing this model");
                }
                {
                    let inner = self.state.lock().unwrap();
                    if inner.jobs.iter().any(|job| is_active(job) && job["model"] == spec.id) {
                        bail!("A separation is using {} right now. Wait for it to finish or cancel it.", spec.label);
                    }
                }
                let dir = self.models_root.join(spec.id);
                if dir.exists() {
                    fs::remove_dir_all(&dir).with_context(|| format!("Could not remove {}", dir.display()))?;
                }
                self.forget_verified(spec.id);
                self.state.lock().unwrap().downloads.remove(spec.id);
                Ok(json!({"ok": true, "removed": spec.id, "status": self.status()?}))
            }
            _ => bail!("Unknown model action"),
        }
    }

    fn download_model(&self, spec: &ModelSpec) -> Result<()> {
        let dir = self.models_root.join(spec.id);
        fs::create_dir_all(&dir)?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_recv_response(Some(Duration::from_secs(45)))
            .http_status_as_error(false)
            .proxy(acemusic::fetch::proxy())
            .build()
            .into();
        let base = endpoint();
        let mut completed: u64 = 0;
        let total = total_bytes(spec);
        for &(name, expected_size, expected_hash, _) in spec.files {
            let final_path = dir.join(name);
            if verify_file(&final_path, expected_size, expected_hash) {
                completed += expected_size;
                continue;
            }
            if final_path.exists() {
                let _ = fs::remove_file(&final_path);
            }
            let part = dir.join(format!("{name}.part"));
            let url = format!("{base}/adefossez/{}/resolve/main/{name}", spec.repo.trim_start_matches("adefossez/"));
            let mut response = agent
                .get(&url)
                .call()
                .map_err(|error| anyhow!("Could not reach Hugging Face for {name}: {error}"))?;
            let code = response.status().as_u16();
            if code != 200 {
                let _ = fs::remove_file(&part);
                bail!("Hugging Face answered HTTP {code} for {name}");
            }
            let mut file = File::create(&part)?;
            let mut hasher = Sha256::new();
            let mut received: u64 = 0;
            let mut reader = response.body_mut().as_reader();
            let mut buffer = vec![0u8; 256 * 1024];
            let mut last_update = Instant::now() - Duration::from_secs(1);
            loop {
                if self.closing.load(Ordering::Acquire) {
                    drop(file);
                    let _ = fs::remove_file(&part);
                    bail!("The service is stopping");
                }
                let read = reader.read(&mut buffer).with_context(|| format!("Download of {name} was interrupted"))?;
                if read == 0 {
                    break;
                }
                file.write_all(&buffer[..read])?;
                hasher.update(&buffer[..read]);
                received += read as u64;
                if last_update.elapsed() >= Duration::from_millis(200) {
                    last_update = Instant::now();
                    let done = completed + received.min(expected_size);
                    let fraction = (done as f64 / total as f64).clamp(0.0, 1.0);
                    self.set_download(spec.id, json!({"status": "downloading", "bytes": done, "total": total, "fraction": fraction, "error": null, "file": name}));
                }
            }
            file.sync_all()?;
            drop(file);
            let hash = hex(&hasher.finalize());
            if received != expected_size || hash != expected_hash {
                let _ = fs::remove_file(&part);
                bail!("Downloaded file {name} failed verification (size or SHA-256 mismatch)");
            }
            if final_path.exists() {
                fs::remove_file(&final_path)?;
            }
            fs::rename(&part, &final_path)?;
            completed += expected_size;
        }
        self.forget_verified(spec.id);
        if !self.model_ready(spec) {
            bail!("The model files did not pass verification after download");
        }
        Ok(())
    }

    // ------------------------------------------------------------------ jobs

    pub(super) fn summary_for(&self, song_id: &str) -> Option<Value> {
        let inner = self.state.lock().unwrap();
        let jobs: Vec<&Value> = inner.jobs.iter().filter(|job| job["song_id"] == song_id).collect();
        if jobs.is_empty() {
            return None;
        }
        let completed: Vec<&Value> = jobs.iter().filter(|job| job_status(job) == "completed").copied().collect();
        let latest = completed
            .iter()
            .max_by(|a, b| a["created"].as_f64().unwrap_or(0.0).total_cmp(&b["created"].as_f64().unwrap_or(0.0)))
            .map(|job| (**job).clone())
            .or_else(|| jobs.iter().rev().find(|job| is_active(job)).map(|job| (**job).clone()));
        let pick = latest?;
        let active = jobs.iter().any(|job| is_active(job));
        Some(json!({
            "job_id": pick["id"],
            "status": pick["status"],
            "mode": pick["mode"],
            "stems": pick["stems"],
            "engine": pick["engine"],
            "model": pick["model"],
            "format": pick["format"],
            "created": pick["created"],
            "active": active,
            "completed_count": completed.len(),
        }))
    }

    pub(super) fn forget_song(&self, song_id: &str) {
        let mut inner = self.state.lock().unwrap();
        let removed: Vec<String> = inner
            .jobs
            .iter()
            .filter(|job| job["song_id"] == song_id && !is_active(job))
            .filter_map(|job| job["id"].as_str().map(String::from))
            .collect();
        inner.jobs.retain(|job| job["song_id"] != song_id || is_active(job));
        for id in removed {
            remove_dir(&self.jobs_root.join(id));
        }
        self.persist_locked(&inner);
    }

    pub(super) fn song_details(&self, app: &App, song_id: &str) -> Result<(String, u64)> {
        let _ = self;
        let job = app
            .store
            .lock()
            .unwrap()
            .jobs()?
            .into_iter()
            .find(|job| job.id == song_id)
            .ok_or_else(|| anyhow!("No song {song_id}"))?;
        if job.samples == 0 || job.saved_samples == 0 {
            bail!("This song has no audio to separate");
        }
        if job.status != "complete" {
            bail!("Wait until the song has finished generating");
        }
        let title = job.song["title"].as_str().unwrap_or("").trim().to_string();
        let title = if title.is_empty() {
            format!("song-{}", &song_id[..song_id.len().min(8)])
        } else {
            title
        };
        Ok((title, job.samples))
    }

    pub(super) fn info_for_song(&self, app: &App, song_id: &str) -> Result<Value> {
        let (title, samples) = self.song_details(app, song_id)?;
        let safe_title = sanitize_filename(&title, &format!("song-{}", &song_id[..song_id.len().min(8)]));
        let default_dir = self.audio_root.join(&safe_title).join("stems");
        let jobs: Vec<Value> = self
            .state
            .lock()
            .unwrap()
            .jobs
            .iter()
            .filter(|job| job["song_id"] == song_id)
            .cloned()
            .collect();
        let models = self.models_json();
        let installed = self.probe_engine()["installed"] == true;
        let minutes = samples as f64 / 48_000.0 / 60.0;
        Ok(json!({
            "song": {"id": song_id, "title": title, "samples": samples, "seconds": samples as f64 / 48000.0},
            "jobs": jobs,
            "default_output_dir": default_dir.to_string_lossy(),
            "default_relative_dir": format!("{safe_title}/stems"),
            "output_root": self.audio_root.to_string_lossy(),
            "models": models,
            "engine": self.probe_engine(),
            "estimated_seconds": if installed { Some((minutes * 26.0 + 5.0).max(8.0)) } else { None },
        }))
    }

    fn pick_model(&self, mode: &str, stems: &[String], _device: &str) -> Result<&'static ModelSpec> {
        let six = model_spec("htdemucs_6s")?;
        let four = model_spec("htdemucs")?;
        let needs_6s = mode == "vocals" || stems.iter().any(|s| s == "guitar" || s == "piano");
        if self.model_ready(six) {
            return Ok(six);
        }
        if !needs_6s && self.model_ready(four) {
            return Ok(four);
        }
        if needs_6s {
            bail!(
                "MODEL_MISSING:The HTDemucs 6-stem model is not installed. Install it from Settings > Audio Separation Models. Vocal Separation and guitar / piano extraction need this model."
            )
        }
        bail!(
            "MODEL_MISSING:No audio separation model is installed. Install HTDemucs or HTDemucs 6-stem from Settings > Audio Separation Models."
        )
    }

    pub(super) fn create_job(self: &Arc<Self>, app: &App, song_id: &str, data: Value) -> Result<Value> {
        if app.closing.load(Ordering::Acquire) {
            bail!("Elite Sound V1 is shutting down");
        }
        let (title, samples) = self.song_details(app, song_id)?;
        if samples > MAX_SAMPLES {
            bail!("This song is too long to separate");
        }
        let mode = data["mode"].as_str().unwrap_or("");
        if !matches!(mode, "vocals" | "multi") {
            bail!("Choose Vocal Separation or Multi-Stem Separation");
        }
        let mut stems: Vec<String> = Vec::new();
        if mode == "vocals" {
            stems = vec!["vocals".into(), "instrumental".into()];
        } else {
            let given = data["stems"].as_array().context("Select at least one stem")?;
            let mut chosen: Vec<String> = Vec::new();
            for key in all_stem_keys() {
                if given.iter().any(|v| v.as_str() == Some(*key)) {
                    chosen.push((*key).to_string());
                }
            }
            if chosen.len() != given.len() {
                bail!("One of the selected stems is not valid");
            }
            if chosen.is_empty() {
                bail!("Select at least one stem");
            }
            for key in &chosen {
                let supported = matches!(key.as_str(), "vocals" | "drums" | "bass" | "guitar" | "piano" | "other");
                if !supported {
                    bail!("{} is not supported yet. {}", stem_label(key), unsupported_reason(key));
                }
            }
            stems = chosen;
        }
        let format = data["format"].as_str().unwrap_or("wav").to_ascii_lowercase();
        if !matches!(format.as_str(), "wav" | "flac" | "mp3") {
            bail!("Choose WAV, FLAC or MP3 output");
        }
        let default_quality = match format.as_str() {
            "wav" => "24",
            "flac" => "16",
            _ => "320",
        };
        let quality = data["quality"].as_str().unwrap_or(default_quality).to_string();
        let valid_quality = match format.as_str() {
            "wav" => matches!(quality.as_str(), "24" | "16"),
            "flac" => matches!(quality.as_str(), "24" | "16"),
            _ => matches!(quality.as_str(), "320" | "192"),
        };
        if !valid_quality {
            bail!("This quality setting is not supported for {format}");
        }
        let device = data["device"].as_str().unwrap_or("auto");
        if !matches!(device, "auto" | "cuda" | "cpu") {
            bail!("Choose automatic, GPU or CPU processing");
        }
        let engine = self.probe_engine();
        if engine["installed"] != true {
            bail!("MODEL_MISSING:{}", engine["error"].as_str().unwrap_or("The audio separation engine is not installed."));
        }
        let model = self.pick_model(mode, &stems, &device)?;
        let overwrite = data["overwrite"].as_bool() == Some(true);
        let preserve_original = data["preserve_original"].as_bool().unwrap_or(true);
        if !preserve_original {
            bail!("The original song is always preserved; the separate copy of the audio is removed after processing");
        }
        let safe_title = sanitize_filename(&title, &format!("song-{}", &song_id[..song_id.len().min(8)]));
        let default_dir = self.audio_root.join(&safe_title).join("stems");
        let destination = match data["output_dir"].as_str() {
            Some(text) if !text.trim().is_empty() => absolute_clean(text, &self.audio_root)?,
            _ => absolute_clean(&default_dir.to_string_lossy(), &self.audio_root)?,
        };
        if destination.exists() && !destination.is_dir() {
            bail!("The output destination is a file, not a folder");
        }
        let duration = samples as f64 / 48_000.0;
        let bytes_per_frame = match (format.as_str(), quality.as_str()) {
            ("wav", "24") => 6.0,
            ("wav", _) => 4.0,
            ("flac", "24") => 5.0,
            ("flac", _) => 4.0,
            _ => 1.0,
        };
        let stem_bytes = (duration * 44_100.0 * bytes_per_frame) as u64 * stems.len() as u64;
        let input_bytes = samples.saturating_mul(6);
        let mut conflicts = Vec::new();
        for stem in &stems {
            let file = destination.join(format!("{stem}.{format}"));
            if file.exists() {
                conflicts.push(file.to_string_lossy().to_string());
            }
        }
        if !conflicts.is_empty() && !overwrite {
            bail!("FILES_EXIST:{}", conflicts.join("\n"));
        }
        if !conflicts.is_empty() && !destination.is_dir() {
            bail!("The output destination is a file, not a folder");
        }
        let free_dest = available_space(&destination)?;
        if free_dest < stem_bytes + AUDIO_MARGIN_BYTES {
            bail!(
                "Not enough free disk space in the output folder: about {} is needed, but only {} is free. Choose another output folder or a lower quality.",
                free_space_text(stem_bytes + AUDIO_MARGIN_BYTES),
                free_space_text(free_dest)
            );
        }
        let free_root = available_space(&self.jobs_root)?;
        if free_root < input_bytes + stem_bytes + AUDIO_MARGIN_BYTES {
            bail!(
                "Not enough free disk space for processing: about {} is needed, but only {} is free.",
                free_space_text(input_bytes + stem_bytes + AUDIO_MARGIN_BYTES),
                free_space_text(free_root)
            );
        }
        // Do not queue the same song twice at the same time.
        {
            let inner = self.state.lock().unwrap();
            if inner.jobs.iter().any(|job| job["song_id"] == song_id && is_active(job)) {
                bail!("This song is already being separated. Wait for it to finish or cancel that job.");
            }
        }
        let id = super::new_id();
        let now = epoch_now();
        let job_dir = self.jobs_root.join(&id);
        fs::create_dir_all(&job_dir)?;
        let job = json!({
            "id": id,
            "song_id": song_id,
            "song_title": title,
            "mode": mode,
            "requested_stems": stems,
            "format": format,
            "quality": quality,
            "device_requested": device,
            "preserve_original": true,
            "auto_save": data["auto_save"].as_bool().unwrap_or(true),
            "overwrite_confirmed": overwrite,
            "output_dir": destination.to_string_lossy(),
            "engine": ENGINE_ID,
            "engine_version": engine["version"],
            "model": model.id,
            "model_label": model.label,
            "status": "queued",
            "stage": "queued",
            "progress": null,
            "cancel_requested": false,
            "warnings": [],
            "stems": [],
            "error": null,
            "created": now,
            "started": null,
            "finished": null,
            "elapsed": null,
            "samples": samples,
            "duration": duration,
            "device_used": null,
            "device_name": null,
            "original": null,
            "zip": null,
            "worker_log": job_dir.join("worker.log").to_string_lossy(),
        });
        {
            let mut inner = self.state.lock().unwrap();
            inner.jobs.push(job.clone());
            self.persist_locked(&inner);
        }
        self.queue.notify_all();
        Ok(job)
    }

    pub(super) fn cancel(self: &Arc<Self>, id: &str) -> Result<Value> {
        let job = self.job(id)?;
        if !is_active(&job) {
            bail!("This separation has already finished");
        }
        self.update_job(id, true, |job| job["cancel_requested"] = json!(true));
        let mut inner = self.state.lock().unwrap();
        let job = inner.jobs.iter_mut().find(|job| job["id"] == id).context("Unknown separation")?;
        if job_status(job) == "queued" {
            job["status"] = json!("cancelled");
            job["stage"] = json!("cancelled");
            job["error"] = Value::Null;
            job["finished"] = json!(epoch_now());
            job["progress"] = Value::Null;
            let dropped = job.clone();
            drop(inner);
            self.persist_locked(&self.state.lock().unwrap());
            remove_dir(&self.jobs_root.join(id));
            return Ok(dropped);
        }
        drop(inner);
        let running = self.running.lock().unwrap();
        if let Some(running) = running.as_ref()
            && running.job_id == id
        {
            kill_running(running);
        }
        drop(running);
        self.job(id)
    }

    pub(super) fn summary(&self) -> Value {
        let active = self
            .state
            .lock()
            .unwrap()
            .jobs
            .iter()
            .find(|job| is_active(job))
            .cloned()
            .unwrap_or(Value::Null);
        json!({"active_job": active})
    }

    // ------------------------------------------------------------------ queue

    pub(super) fn start(self: &Arc<Self>, app: &Weak<App>) {
        let service = self.clone();
        let app = app.clone();
        thread::spawn(move || {
            loop {
                let job = {
                    let mut inner = service.state.lock().unwrap();
                    loop {
                        if service.closing.load(Ordering::Acquire) {
                            return;
                        }
                        if let Some(index) = inner.jobs.iter().position(|job| job["status"] == "queued") {
                            let id = inner.jobs[index]["id"].as_str().unwrap_or("").to_string();
                            break Some(id);
                        }
                        let waited = service.queue.wait_timeout(inner, Duration::from_millis(250)).unwrap();
                        inner = waited.0;
                    }
                };
                let Some(id) = job else { continue };
                let Some(app) = app.upgrade() else {
                    // Shutdown while queued.
                    let _ = service.update_job(&id, true, |job| {
                        job["status"] = json!("failed");
                        job["stage"] = json!("interrupted");
                        job["error"] = json!("Separation was interrupted because Elite Sound V1 stopped.");
                        job["finished"] = json!(epoch_now());
                    });
                    continue;
                };
                service.run_job(&app, &id);
            }
        });
    }

    pub(super) fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        self.queue.notify_all();
        let running = self.running.lock().unwrap();
        if let Some(running) = running.as_ref() {
            kill_running(running);
        }
        // Unblock the queue thread if it is waiting for a job.
        let _inner = self.state.lock().unwrap();
        self.queue.notify_all();
    }

    fn run_job(self: &Arc<Self>, app: &App, id: &str) {
        let job = match self.job(id) {
            Ok(job) => job,
            Err(_) => return,
        };
        if job["cancel_requested"] == true {
            self.update_job(id, true, |job| {
                job["status"] = json!("cancelled");
                job["stage"] = json!("cancelled");
                job["finished"] = json!(epoch_now());
            });
            return;
        }
        let started = epoch_now();
        self.update_job(id, true, |job| {
            job["status"] = json!("preparing_audio");
            job["stage"] = json!("preparing_audio");
            job["started"] = json!(started);
            job["progress"] = Value::Null;
            job["error"] = Value::Null;
        });
        let result = self.execute(app, &job);
        if let Err(error) = result {
            let message = error.to_string();
            eprintln!("Separation {id} failed: {message}");
            let job_dir = self.jobs_root.join(id);
            let cancelled = self
                .job(id)
                .map(|job| job["cancel_requested"] == true || job_status(&job) == "cancelled")
                .unwrap_or(false);
            self.update_job(id, true, |job| {
                if cancelled {
                    job["status"] = json!("cancelled");
                    job["stage"] = json!("cancelled");
                    job["error"] = Value::Null;
                } else {
                    job["status"] = json!("failed");
                    job["error"] = json!(clean_error(&message));
                }
                job["finished"] = json!(epoch_now());
                job["elapsed"] = json!((epoch_now() - started).max(0.0));
                job["progress"] = Value::Null;
            });
            if let Some(job) = self.update_job(id, false, |_| {}) {
                cleanup_work(&job_dir, job["status"] == "completed");
            }
        }
    }

    fn execute(self: &Arc<Self>, app: &App, job: &Value) -> Result<()> {
        let id = job["id"].as_str().unwrap_or("").to_string();
        let song_id = job["song_id"].as_str().unwrap_or("").to_string();
        let job_dir = self.jobs_root.join(&id);
        fs::create_dir_all(&job_dir)?;
        let input_path = job_dir.join("input.wav");
        // Ask the existing engine for a private WAV copy. The source audio is never moved
        // or overwritten, and this runs in the engine's media pool, not the LM queue.
        let temp_name = format!("sep-{id}.wav");
        let temp_path = self.audio_root.join("versions").join(&song_id).join(&temp_name);
        if temp_path.exists() {
            let _ = fs::remove_file(&temp_path);
        }
        let exported = app.engine().call(
            "export",
            json!({"id": song_id, "samples": job["samples"], "format": "wav", "file": temp_name}),
        );
        if let Err(error) = exported {
            let _ = fs::remove_file(&temp_path);
            return Err(anyhow!("Could not prepare the song audio: {error}"));
        }
        if temp_path.exists() {
            if let Err(error) = fs::rename(&temp_path, &input_path) {
                let copied = fs::copy(&temp_path, &input_path);
                let _ = fs::remove_file(&temp_path);
                copied.with_context(|| format!("Could not stage the song audio: {error}"))?;
            }
        }
        if !input_path.is_file() || fs::metadata(&input_path)?.len() < 44 {
            bail!("The prepared audio file is empty or missing");
        }
        self.check_cancel(&id)?;
        let runtime_dir = job_dir.join("runtime");
        fs::create_dir_all(&runtime_dir)?;
        fs::write(runtime_dir.join("worker.py"), WORKER_PY)?;
        fs::write(runtime_dir.join("demucs_engine.py"), ENGINE_PY)?;
        let log_path = job_dir.join("worker.log");
        let log = OpenOptions::new().create(true).truncate(true).write(true).open(&log_path)?;
        let log_err = log.try_clone()?;
        let mut command: Command = self.profile.command();
        command
            .arg(runtime_dir.join("worker.py"))
            .arg("--input")
            .arg(&input_path)
            .arg("--output-dir")
            .arg(job_dir.join("work"))
            .arg("--mode")
            .arg(job["mode"].as_str().unwrap_or("vocals"))
            .arg("--stems")
            .arg(job["requested_stems"].as_array().map(|list| list.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join(",")).unwrap_or_default())
            .arg("--model-dir")
            .arg(self.models_root.join(job["model"].as_str().unwrap_or("htdemucs_6s")))
            .arg("--model")
            .arg(job["model"].as_str().unwrap_or("htdemucs_6s"))
            .arg("--format")
            .arg(job["format"].as_str().unwrap_or("wav"))
            .arg("--quality")
            .arg(job["quality"].as_str().unwrap_or("24"))
            .arg("--device")
            .arg(job["device_requested"].as_str().unwrap_or("auto"))
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::from(log_err));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child: Child = command.spawn().context("Could not start the separation worker")?;
        #[cfg(windows)]
        let job_object = match super::windows_job::JobObject::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        #[cfg(unix)]
        let pid = child.id();
        {
            let mut running = self.running.lock().unwrap();
            *running = Some(Running {
                job_id: id.clone(),
                #[cfg(unix)]
                pgid: pid as i32,
                #[cfg(windows)]
                job: job_object,
            });
        }
        let stdout = child.stdout.take().context("Missing worker output pipe")?;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let mut result_event: Option<Value> = None;
        let mut error_event: Option<String> = None;
        loop {
            line.clear();
            let read = reader.read_line(&mut line).with_context(|| "Could not read the separation worker output")?;
            if read == 0 {
                break;
            }
            let Ok(event) = serde_json::from_str::<Value>(line.trim()) else {
                continue;
            };
            match event["type"].as_str().unwrap_or("") {
                "stage" => {
                    let stage = event["stage"].as_str().unwrap_or("");
                    if !matches!(stage, "preparing" | "loading_model" | "separating" | "processing_output" | "saving") {
                        continue;
                    }
                    if stage == "preparing" {
                        self.update_job(&id, true, |job| {
                            job["status"] = json!("preparing_audio");
                            job["stage"] = json!("preparing_audio");
                            job["progress"] = Value::Null;
                            if let Some(device) = event["device"].as_str() {
                                job["device_used"] = json!(device);
                            }
                            if let Some(name) = event["device_name"].as_str() {
                                job["device_name"] = json!(name);
                            }
                        });
                    } else if stage == "loading_model" {
                        self.update_job(&id, true, |job| {
                            job["status"] = json!("loading_model");
                            job["stage"] = json!("loading_model");
                            job["progress"] = Value::Null;
                            if let Some(device) = event["device"].as_str() {
                                job["device_used"] = json!(device);
                            }
                            if let Some(name) = event["device_name"].as_str() {
                                job["device_name"] = json!(name);
                            }
                        });
                    } else {
                        let status = match stage {
                            "separating" => "separating",
                            "processing_output" => "processing_output",
                            "saving" => "saving",
                            _ => continue,
                        };
                        self.update_job(&id, true, |job| {
                            job["status"] = json!(status);
                            job["stage"] = json!(stage);
                            if status != "separating" {
                                job["progress"] = if status == "processing_output" { json!(1.0) } else { Value::Null };
                            }
                            if let Some(device) = event["device"].as_str() {
                                job["device_used"] = json!(device);
                            }
                            if let Some(name) = event["device_name"].as_str() {
                                job["device_name"] = json!(name);
                            }
                        });
                    }
                }
                "progress" => {
                    if let Some(fraction) = event["fraction"].as_f64() {
                        let fraction = fraction.clamp(0.0, 1.0);
                        self.update_job(&id, false, |job| {
                            job["progress"] = json!(fraction);
                            job["stage"] = json!("separating");
                        });
                    }
                }
                "warning" => {
                    if let Some(message) = event["message"].as_str() {
                        self.update_job(&id, false, |job| {
                            if let Some(list) = job["warnings"].as_array_mut() {
                                let value = json!(message);
                                if !list.contains(&value) {
                                    list.push(value);
                                }
                            }
                        });
                    }
                }
                "result" => result_event = Some(event),
                "error" => error_event = Some(event["message"].as_str().unwrap_or("Separation failed").to_string()),
                _ => {}
            }
        }
        let status = child.wait().context("Could not wait for the separation worker")?;
        {
            let mut running = self.running.lock().unwrap();
            if running.as_ref().is_some_and(|running| running.job_id == id) {
                *running = None;
            }
        }
        let _ = fs::remove_dir_all(&runtime_dir);
        if self.check_cancel(&id).is_err() {
            bail!("cancelled");
        }
        if let Some(message) = error_event {
            bail!("{}", clean_error(&message));
        }
        if !status.success() {
            let tail = fs::read_to_string(&log_path)
                .unwrap_or_default()
                .lines()
                .rev()
                .take(6)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join("\n");
            if status.code() == Some(15) {
                bail!("cancelled");
            }
            bail!("The separation worker stopped unexpectedly (exit {}). {}", status.code().map(|c| c.to_string()).unwrap_or_else(|| "unknown".into()), tail);
        }
        let result = result_event.context("The separation worker finished without a result")?;
        self.finalize(job, &job_dir, &input_path, &result)
    }

    fn check_cancel(&self, id: &str) -> Result<()> {
        let job = self.job(id)?;
        if job["cancel_requested"] == true || job_status(&job) == "cancelled" {
            bail!("cancelled");
        }
        Ok(())
    }

    fn finalize(self: &Arc<Self>, job: &Value, job_dir: &Path, input_path: &Path, result: &Value) -> Result<()> {
        let id = job["id"].as_str().unwrap_or("");
        self.check_cancel(id)?;
        self.set_status(id, "saving", "saving");
        let format = job["format"].as_str().unwrap_or("wav");
        let requested: Vec<String> = job["requested_stems"]
            .as_array()
            .map(|list| list.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let work_dir = job_dir.join("work");
        let work_canon = crate::service::canonical(&work_dir)?;
        let result_stems = result["stems"].as_array().context("The separation result has no stems")?;
        let mut staged: Vec<(String, String, PathBuf, Value)> = Vec::new();
        for key in &requested {
            let expected_name = format!("{key}.{format}");
            let entry = result_stems
                .iter()
                .find(|stem| stem["key"].as_str() == Some(key.as_str()))
                .with_context(|| format!("The separation worker did not return the {key} stem"))?;
            let file_name = entry["file"].as_str().unwrap_or("");
            if file_name != expected_name {
                bail!("Unexpected output filename for the {key} stem");
            }
            let source = work_dir.join(file_name);
            let canon = crate::service::canonical(&source).with_context(|| format!("Missing {key} stem file"))?;
            if !canon.starts_with(&work_canon) || !canon.is_file() {
                bail!("The {key} stem output is outside the staging folder");
            }
            let size = fs::metadata(&canon)?.len();
            if size == 0 || Some(size) != entry["bytes"].as_u64() {
                bail!("The {key} stem file is empty or incomplete");
            }
            staged.push((key.clone(), file_name.to_string(), canon, entry.clone()));
        }
        let destination = PathBuf::from(job["output_dir"].as_str().unwrap_or(""));
        if destination.as_os_str().is_empty() {
            bail!("The output folder is missing");
        }
        fs::create_dir_all(&destination).with_context(|| format!("Could not create {}", destination.display()))?;
        let dest_canon = crate::service::canonical(&destination)?;
        let overwrite = job["overwrite_confirmed"].as_bool() == Some(true);
        // Check every target before moving anything so a conflict never leaves a half result.
        for (_, file_name, _, _) in &staged {
            let target = dest_canon.join(file_name);
            if target.exists() && !overwrite {
                bail!("FILES_EXIST:{}", target.display());
            }
        }
        let mut stems_json = Vec::new();
        let mut moved: Vec<PathBuf> = Vec::new();
        for (key, file_name, source, entry) in &staged {
            let target = dest_canon.join(file_name);
            if let Err(error) = move_into_place(source, &target, overwrite) {
                for path in &moved {
                    let _ = fs::remove_file(path);
                }
                return Err(error);
            }
            moved.push(target.clone());
            let bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
            stems_json.push(json!({
                "key": key,
                "label": stem_label(key),
                "file": file_name,
                "format": format,
                "bytes": bytes,
                "sample_rate": entry["sample_rate"],
                "channels": entry["channels"],
                "duration": entry["duration"],
                "path": target.to_string_lossy(),
                "url": format!("/api/separations/{id}/stems/{key}"),
                "download": format!("/api/separations/{id}/stems/{key}?download=1"),
            }));
        }
        // Keep the private copy of the original for A/B playback. The song's own files
        // are never touched and the copy is kept inside the separation job folder.
        let original_path = job_dir.join("original.wav");
        if input_path.exists() && input_path != original_path {
            if original_path.exists() {
                let _ = fs::remove_file(&original_path);
            }
            if fs::rename(input_path, &original_path).is_err() {
                let _ = fs::copy(input_path, &original_path);
                let _ = fs::remove_file(input_path);
            }
        }
        let original_bytes = fs::metadata(&original_path).map(|m| m.len()).unwrap_or(0);
        let original = if original_bytes > 0 {
            json!({
                "file": "original.wav",
                "format": "wav",
                "bytes": original_bytes,
                "path": original_path.to_string_lossy(),
                "url": format!("/api/separations/{id}/original"),
                "download": format!("/api/separations/{id}/original?download=1"),
            })
        } else {
            Value::Null
        };
        remove_dir(&work_dir);
        let finished = epoch_now();
        let created = job["created"].as_f64().unwrap_or(finished);
        let started = job["started"].as_f64().unwrap_or(created);
        self.update_job(id, true, |job| {
            job["status"] = json!("completed");
            job["stage"] = json!("completed");
            job["progress"] = json!(1.0);
            job["stems"] = json!(stems_json);
            job["original"] = original;
            job["output_dir"] = json!(dest_canon.to_string_lossy());
            job["finished"] = json!(finished);
            job["elapsed"] = json!((finished - started).max(0.0));
            job["error"] = Value::Null;
            job["engine"] = result["engine"].clone();
            job["engine_version"] = result["engine_version"].clone();
            job["model"] = result["model"].clone();
            job["model_label"] = result["model_label"].clone();
            job["device_used"] = result["device"].clone();
            job["device_name"] = result["device_name"].clone();
            job["cancel_requested"] = json!(false);
        });
        Ok(())
    }

    // ------------------------------------------------------------------ files & actions

    fn stem_file(&self, job: &Value, key: &str) -> Result<(PathBuf, String, String)> {
        if job_status(job) != "completed" {
            bail!("The stems are not ready yet");
        }
        if !all_stem_keys().contains(&key) && key != "vocals" && key != "instrumental" {
            bail!("Unknown stem");
        }
        let stems = job["stems"].as_array().context("No stems")?;
        let stem = stems
            .iter()
            .find(|stem| stem["key"].as_str() == Some(key))
            .context("That stem was not extracted for this job")?;
        let file_name = stem["file"].as_str().context("Missing stem filename")?;
        let recorded = PathBuf::from(stem["path"].as_str().context("Missing stem path")?);
        let output = PathBuf::from(job["output_dir"].as_str().context("Missing output folder")?);
        let canon = crate::service::canonical(&recorded).with_context(|| format!("Stem file missing on disk: {}", recorded.display()))?;
        let out_canon = crate::service::canonical(&output)?;
        if canon.parent() != Some(out_canon.as_path()) || canon.file_name().and_then(|n| n.to_str()) != Some(file_name) {
            bail!("Stem file is outside the recorded output folder");
        }
        let media = match stem["format"].as_str().unwrap_or("wav") {
            "flac" => "audio/flac",
            "mp3" => "audio/mpeg",
            _ => "audio/wav",
        };
        Ok((canon, file_name.to_string(), media.to_string()))
    }

    pub(super) fn stem_reply(&self, id: &str, key: &str, download: bool) -> Result<(PathBuf, String, String, bool)> {
        let job = self.job(id)?;
        let (path, file_name, media) = self.stem_file(&job, key)?;
        let title = sanitize_filename(job["song_title"].as_str().unwrap_or("song"), "song");
        let download_name = format!("{title} - {}.{}", stem_label(key), job["format"].as_str().unwrap_or("wav"));
        Ok((path, media, if download { download_name } else { file_name }, download))
    }

    pub(super) fn original_reply(&self, id: &str, download: bool) -> Result<(PathBuf, String, String, bool)> {
        let job = self.job(id)?;
        if job_status(&job) != "completed" {
            bail!("The original copy is not ready yet");
        }
        let original = &job["original"];
        let file = original["file"].as_str().unwrap_or("original.wav");
        let path = self.jobs_root.join(id).join(
            Path::new(file)
                .file_name()
                .context("Invalid original filename")?,
        );
        let canon = crate::service::canonical(&path).context("The original copy is missing")?;
        let job_canon = crate::service::canonical(&self.jobs_root.join(id))?;
        if !canon.starts_with(&job_canon) {
            bail!("Original copy is outside the job folder");
        }
        let title = sanitize_filename(job["song_title"].as_str().unwrap_or("song"), "song");
        let name = format!("{title} - Original.wav");
        Ok((canon, "audio/wav".into(), name, download))
    }

    pub(super) fn zip_reply(&self, id: &str) -> Result<(PathBuf, String)> {
        let job = self.job(id)?;
        if job_status(&job) != "completed" {
            bail!("The stems are not ready yet");
        }
        let title = sanitize_filename(job["song_title"].as_str().unwrap_or("song"), "song");
        let stems = job["stems"].as_array().context("No stems")?;
        let mut entries = Vec::new();
        for stem in stems {
            let key = stem["key"].as_str().unwrap_or("");
            let (path, file_name, _) = self.stem_file(&job, key)?;
            entries.push((format!("{title} - stems/{file_name}"), path));
        }
        if entries.is_empty() {
            bail!("This separation has no stem files");
        }
        let zip_path = self.jobs_root.join(id).join("stems.zip");
        write_zip(&entries, &zip_path)?;
        Ok((zip_path, format!("{title} - stems.zip")))
    }

    pub(super) fn open_folder(&self, id: &str) -> Result<Value> {
        let job = self.job(id)?;
        if job_status(&job) != "completed" {
            bail!("The output folder is ready after the separation completes");
        }
        let dir = PathBuf::from(job["output_dir"].as_str().context("Missing output folder")?);
        let canon = crate::service::canonical(&dir).context("The output folder no longer exists")?;
        if !canon.is_dir() {
            bail!("The output folder no longer exists");
        }
        let mut command = if cfg!(windows) {
            let mut cmd = Command::new("explorer");
            cmd.arg(&canon);
            cmd
        } else if cfg!(target_os = "macos") {
            let mut cmd = Command::new("open");
            cmd.arg(&canon);
            cmd
        } else {
            let mut cmd = Command::new("xdg-open");
            cmd.arg(&canon);
            cmd
        };
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        command.spawn().context("Could not open the file manager")?;
        Ok(json!({"opened": true, "path": canon.to_string_lossy()}))
    }
}

#[cfg(unix)]
fn kill_running(running: &Running) {
    let _ = Command::new("kill")
        .arg("-TERM")
        .arg("--")
        .arg(format!("-{}", running.pgid))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(windows)]
fn kill_running(running: &Running) {
    running.job.terminate();
}

fn cleanup_work(job_dir: &Path, _completed: bool) {
    for name in ["work", "runtime"] {
        remove_dir(&job_dir.join(name));
    }
    for name in ["input.wav"] {
        let _ = fs::remove_file(job_dir.join(name));
    }
}

fn clean_error(message: &str) -> String {
    let message = message.trim();
    if message.starts_with("cancelled") {
        return "Separation cancelled.".into();
    }
    let mut lines: Vec<&str> = message.lines().filter(|line| !line.trim().is_empty()).collect();
    let mut cleaned = String::new();
    for line in lines.drain(..).rev().take(8).collect::<Vec<_>>().into_iter().rev() {
        if !cleaned.is_empty() {
            cleaned.push('\n');
        }
        cleaned.push_str(line.trim());
    }
    if cleaned.is_empty() {
        "Separation failed.".into()
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filenames_are_sanitized_and_traversal_is_removed() {
        assert_eq!(sanitize_filename("../../My: Song?.wav", "song"), "My Song .wav");
        assert_eq!(sanitize_filename("..", "song"), "song");
        assert_eq!(sanitize_filename("CON", "song"), "_CON");
        assert_eq!(sanitize_filename("A/B\\C", "song"), "A B C");
        assert_eq!(sanitize_filename("  hola   mundo  ", "song"), "hola mundo");
    }

    #[test]
    fn destination_rejects_parent_segments() {
        let base = std::env::temp_dir();
        assert!(absolute_clean("../escape", &base).is_err());
        assert!(absolute_clean("/tmp/../escape", &base).is_err());
        assert!(absolute_clean("", &base).is_err());
    }

    #[test]
    fn zip_archive_contains_stored_entries() {
        let dir = std::env::temp_dir().join(format!("acemusic-zip-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let a = dir.join("vocals.wav");
        fs::write(&a, b"RIFFxxxxWAVEfmt ").unwrap();
        let zip = dir.join("out.zip");
        write_zip(&[("song/vocals.wav".into(), a.clone())], &zip).unwrap();
        let bytes = fs::read(&zip).unwrap();
        assert_eq!(&bytes[..4], &[0x50, 0x4b, 0x03, 0x04]);
        assert!(bytes.windows(8).any(|w| w == b"song/voc"));
        assert!(bytes.ends_with(&[0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        let _ = fs::remove_dir_all(&dir);
    }
}
