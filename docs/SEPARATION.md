# AI Stem Separator

The integrated AI Stem Separator extracts vocals, the instrumental or individual
instruments from any finished song in the Elite Sound V1 library. Everything runs on
this computer: no upload, no external API and no subscription. The generation
engine and the installed generation model are never changed.

Before the first separation, open **Settings → Audio Separation Models** and install
**HTDemucs 6-stem** (about 52 MB); the download asks for confirmation. **HTDemucs**
(about 80 MB) is the optional 4-stem fallback.

## Using it

- Open a song from the library and press **Separate Audio** in the song actions,
  or use the compact **Separate Audio** button on a library row. After a song has
  been separated the buttons read **View Stems**.
- **Mode A — Vocal Separation** produces `vocals` and `instrumental` files. This
  is the default and recommended option.
- **Mode B — Multi-Stem Separation** lets you choose several stems at once:
  Vocals, Drums, Bass, Guitar, Keyboard / Piano and Other / Remaining instruments.
  Select all, Deselect all and Separate selected tracks are included.
- Stems that the engine cannot separate individually are shown disabled with the
  reason: Backing Vocals, Percussion, Strings, Synth, Brass, Woodwinds and
  Sound Effects / FX stay inside Vocals or Other / Remaining instruments.
- Options: WAV (24-bit or 16-bit), FLAC (24-bit or 16-bit), MP3 (320 or 192 kbps),
  processing device (Automatic, GPU or CPU), output destination, auto-save in the
  song folder and preserve original (always on).
- The default destination is `OriginalSongName/stems/` inside the Elite Sound V1 output
  folder. Files are never overwritten without a confirmation, and the original
  generated song is never modified.
- The separation panel is a non-modal side panel. Minimize it to keep working in
  Elite Sound V1; a background chip shows progress and reopens the panel. The job also
  keeps running on the service if the page is reloaded.
- Results show each stem with a player (play/pause, seek, time and individual
  volume), format, size, file location and download button. Vocals and Instrumental
  are displayed prominently in separate players. **Download All Stems (ZIP)** builds
  a ZIP on demand, **Open Output Folder** opens the destination in the operating
  system's file manager, and the original audio is available for playback.
- A song remembers its separations. Open **View Stems** to see the saved results
  and previous separations, or choose **New Separation** to extract different stems.

## Engine choice and trade-offs

### ACE-Step 1.5 Extract

The primary candidate was the `extract` task of ACE-Step 1.5, but its documentation
requires a **Base** model (`acestep-v15-base` / `acestep-v15-xl-base`). Turbo and SFT
checkpoints cannot run Extract. Elite Sound V1 installs only Flash / Turbo-style
models in `step_dit/` (no Base model), and the XL Base model asks for at least 12 GB
VRAM (20 GB recommended), more than this computer's RTX 3050 6 GB has. The
separator therefore does not switch, download or replace the user's generation
model. Settings > Audio Separation Models explains this requirement and keeps the
installed generation configuration untouched. If a Base model is installed later,
another engine adapter can use it; the engine interface is independent.

### Installed engine: Demucs 4.1.0

Demucs is a dedicated open-source music source separation model set with local
weights, GPU acceleration and CPU fallback. It is integrated as an isolated worker
(`src/separation/worker.py` + `demucs_engine.py`); the Rust service owns validation,
progress, cancellation, persistence, staging and file delivery.

| Model | Size | Stems | Used for |
| --- | --- | --- | --- |
| `htdemucs` (HTDemucs) | 84,025,440 B weights (about 80 MB) | vocals, drums, bass, other | Fallback for Multi-Stem when the 6-stem model is not installed and guitar/piano are not selected |
| `htdemucs_6s` (HTDemucs 6s) | 54,885,744 B weights (about 52 MB) | vocals, drums, bass, guitar, piano, other | Vocal Separation (vocals + instrumental) and Multi-Stem |

Only one model is loaded per job, in a short-lived process that exits when the job
ends, so memory is released and the generation service is not blocked. Model files
are downloaded from `adefossez/HTDemucs` and `adefossez/HTDemucs-6s` on Hugging Face
(not GitHub), checked against pinned SHA-256 hashes, and stored under
`<acemusic models>/audio-separation/<model>/`.

Trade-offs versus ACE-Step Extract: Demucs 4.1 is limited to the 4/6-stem taxonomy
above (no separate backing vocals, strings, brass, woodwinds or FX), and its
quality on those 6 stems is lower than specialized RoFormer models. In exchange it
runs on 6 GB VRAM or CPU, downloads only about 132 MB of weights, needs no extra
runtime, and gives real progress and fast processing on this hardware. Other
engines (for example BS-RoFormer) can be added later behind the same worker/event
protocol.

### Dependencies already added to the managed Python environment

These packages were installed without replacing PyTorch or the generation packages:

```sh
uv pip install --python "<ELITE_SOUND_VENV>/Scripts/python.exe" --no-deps \
  demucs==4.1.0 julius==0.2.8 lameenc==1.9.0 sphn==0.2.1
```

(`--no-deps` keeps the existing Torch 2.14.0+cu130 stack untouched; the four
packages cover Demucs' remaining imports. On other platforms use the equivalent
`bin/python` path and confirm with `python -c "import demucs, soundfile"`.)
If the Demucs package is missing, Settings > Audio Separation Models reports the
engine as unavailable with the error from the Python environment.

## Hardware and performance

- Device priority: Automatic chooses CUDA when `torch.cuda.mem_get_info()` reports
  at least 1.8 GB free VRAM, otherwise CPU. The user can force CUDA or CPU.
- On CUDA out-of-memory during automatic mode, the worker emits a warning and
  retries the same job on CPU; forced GPU mode reports a clear message suggesting
  CPU instead. If the GPU has too little memory, the generation service is not
  affected and keeps running in its own process.
- The managed engine's worker runs as a separate Python process with a Windows Job
  Object (killed on close) or a Unix process group, so cancellation stops the
  worker and its children without touching the generation executor.
- The worker emits progress fractions only while `apply_model` reports real
  segment progress. Other stages (preparing, loading, output, saving) use an
  indeterminate indicator; no percentage is fabricated.
- Tested on the target PC (Intel Core i9-14900KF, 64 GB RAM, NVIDIA RTX 3050 6 GB):
  a 20 s clip with `htdemucs_6s` on CUDA took about 5.5 s including model loading.

## Storage layout

| Item | Location |
| --- | --- |
| Separation metadata | `<audio root>/versions/separations.json` (song ID, job ID, engine, model, selected stems, output paths, status, dates, formats) |
| Job records | `<audio root>/separations/<job_id>/` (`original.wav`, `worker.log`, `stems.zip`) |
| Stems | `<audio root>/<Sanitized Song Title>/stems/<stem>.<format>` by default, or the chosen output folder |
| Models | `<models root>/audio-separation/<model>/` |

The service exports a private `input.wav` from the song through the existing
engine `export` operation while the song's own version directory is never moved or
edited; that copy stays in the job folder as `original.wav` for original playback
and download. Job state left active after a crash or shutdown is marked
interrupted on the next start.

## API

All routes use the existing loopback-only API guard and JSON conventions.

| Request | Result |
| --- | --- |
| `GET /api/separation/status` | Engine availability/version, models with size/status/modes, download progress, hardware, ACE-Step Extract requirement note and supported stem options |
| `POST /api/separation/models` | `{"action":"install"\|"update","model":"htdemucs"\|"htdemucs_6s"\|"all","confirm":true}` starts a verified background download (202). Without `confirm:true` returns 409 `MODEL_CONFIRM_REQUIRED:...`. `{"action":"remove","model":ID}` removes a model after checking no job uses it |
| `GET /api/sessions/{id}/separations` | Song summary, default destination, jobs for the song, model status |
| `POST /api/sessions/{id}/separations` | Starts a job (202). Body: `mode` (`vocals`\|`multi`), `stems` (multi), `format` (`wav`\|`flac`\|`mp3`), `quality` (`24`\|`16`\|`320`\|`192`), `device` (`auto`\|`cuda`\|`cpu`), `output_dir`, `auto_save`, `preserve_original` (must be true), `overwrite` (only after confirming an existing-file conflict) |
| `GET /api/separations/{job_id}` | Current job state, progress, warnings, stems, original and error |
| `POST /api/separations/{job_id}/cancel` | Cancels a queued or running job |
| `GET /api/separations/{job_id}/stems/{key}` | Streams one stem; `?download=1` adds an attachment filename |
| `GET /api/separations/{job_id}/original` | Streams the preserved original copy; `?download=1` downloads it |
| `GET /api/separations/{job_id}/zip` | Builds and returns a valid ZIP (stored entries, UTF-8 names) with all stems |
| `POST /api/separations/{job_id}/open-folder` | Opens the actual output folder in the OS file manager (Explorer, Finder, xdg-open) |
| `GET /api/sessions?...&stems=1` | Adds a `stems` summary to history rows so the library can show View Stems |

Job statuses: `queued`, `preparing_audio`, `loading_model`, `separating`,
`processing_output`, `saving`, `completed`, `failed`, `cancelled`. Existing history
and session responses without `stems=1` are unchanged.

Errors use clear prefixes the panel handles:

- `FILES_EXIST:<paths>` (409) — shown as a confirmation before retrying with
  `overwrite: true`; the original song is never touched.
- `MODEL_MISSING:<message>` (409) — missing model or engine; the panel links to
  Audio Separation Models.
- `MODEL_CONFIRM_REQUIRED:<message>` (409) — a download needs explicit confirmation.

## Security and file safety

- Song IDs are validated as 32 hex characters; job and stem keys are validated
  against the model's fixed set. Output paths are cleaned: relative traversals
  (`..`), NUL bytes and file destinations are rejected; the closest existing
  ancestor is canonicalized so junctions and symlinks cannot be used to escape.
- Downloaded files use `.part` temporary names, pinned sizes and SHA-256 checks,
  and are renamed only after verification. Free disk space is checked before a
  model download (size + 64 MB margin) and before a job (input + estimated stems +
  margin at destination and staging root).
- Stems are written to a private staging directory first, validated (expected
  name, size, regular file, inside the staging folder), then moved to the output
  folder. Conflict checks happen before any move. A failed or cancelled job deletes
  its staging files; existing user files are never deleted except an explicitly
  confirmed overwrite of a target stem file.
- Filenames and download headers sanitize the song title; ZIP entry names use the
  sanitized title and fixed stem filenames. Dynamic UI text uses `textContent`
  (no `innerHTML` with song or model data).
- Unsupported formats/qualities, corrupt/empty input, missing models, low disk
  space, worker crashes, cancellation and service interruption all produce a
  clear job error or status instead of a crash of the daemon or generation engine.

## Tests

`src/separation/worker.py` can be run directly for engine checks:

```sh
python src/separation/worker.py --input song.wav --output-dir out --model-dir models/htdemucs_6s \
  --model htdemucs_6s --mode vocals --stems vocals,instrumental --format wav --quality 24 --device auto
```

It emits JSON lines (`stage`, `progress`, `warning`, `result`, `error`) and exits
non-zero on failure. The Rust module includes unit tests for filename
sanitization, path-traversal rejection and ZIP writing. End-to-end verification on
the installed app uses a real library song: start both a Vocal Separation and a
Multi-Stem job, press buttons in the browser, play each stem, download individual
files and the ZIP, open the output folder, confirm the original song's files are
unchanged, confirm error handling and confirm normal song generation still works.
