"""Demucs separation engine for the ACE Music stem separator.

This module is an independent engine adapter. It reads local model files downloaded
by the service, runs Demucs in its own process, emits JSON progress events on stdout
and writes the selected stems as WAV, FLAC or MP3 files.

It never touches the original song. The service gives it a temporary WAV export and
a staging directory; the service then moves the finished stems to their destination.
"""

from __future__ import annotations

import gc
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import soundfile

MODEL_SAMPLE_RATE = 44100
# Real free-memory threshold for automatic GPU use. The service keeps the generation
# models loaded, so the separator only takes the GPU when there is room for its model.
AUTO_GPU_MIN_FREE_MIB = 1800

MODEL_SPECS = {
    "htdemucs": {
        "label": "HTDemucs",
        "yaml": "htdemucs.yaml",
        "files": [("htdemucs.yaml", None), ("955717e8.safetensors", "955717e8")],
        "sources": ["drums", "bass", "other", "vocals"],
    },
    "htdemucs_6s": {
        "label": "HTDemucs 6s",
        "yaml": "htdemucs_6s.yaml",
        "files": [("htdemucs_6s.yaml", None), ("5c90dfd2.safetensors", "5c90dfd2")],
        "sources": ["drums", "bass", "other", "vocals", "guitar", "piano"],
    },
}

STEM_LABELS = {
    "vocals": "Vocals",
    "instrumental": "Instrumental",
    "drums": "Drums",
    "bass": "Bass",
    "guitar": "Guitar",
    "piano": "Keyboard / Piano",
    "other": "Other / Remaining instruments",
}

FORMATS = {
    "wav": ("WAV", "audio/wav"),
    "flac": ("FLAC", "audio/flac"),
    "mp3": ("MP3", "audio/mpeg"),
}


def quality_settings(fmt: str, quality: str) -> dict:
    """libsndfile settings for the requested output format and quality."""
    if fmt == "wav":
        if quality in ("24", "high"):
            return {"format": "WAV", "subtype": "PCM_24"}
        if quality in ("16", "standard"):
            return {"format": "WAV", "subtype": "PCM_16"}
        raise ValueError(f"Unsupported WAV quality: {quality}")
    if fmt == "flac":
        if quality in ("24", "high"):
            return {"format": "FLAC", "subtype": "PCM_24"}
        if quality in ("16", "standard"):
            return {"format": "FLAC", "subtype": "PCM_16"}
        raise ValueError(f"Unsupported FLAC quality: {quality}")
    if fmt == "mp3":
        if quality in ("320", "high"):
            level = 0.0
        elif quality in ("192", "standard"):
            level = 0.5
        else:
            raise ValueError(f"Unsupported MP3 quality: {quality}")
        # libsndfile maps compression_level 0.0 to 320 kbps CBR and 0.5 to 192 kbps CBR.
        return {
            "format": "MP3",
            "subtype": "MPEG_LAYER_III",
            "bitrate_mode": "CONSTANT",
            "compression_level": level,
        }
    raise ValueError(f"Unsupported output format: {fmt}")


def emit(event: dict) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(message: str) -> None:
    sys.stderr.write(f"[separation] {message}\n")
    sys.stderr.flush()


def is_out_of_memory(error: BaseException) -> bool:
    name = type(error).__name__
    text = str(error).lower()
    return "outofmemory" in name.lower() or "out of memory" in text or "cuda error" in text and "memory" in text


class DemucsEngine:
    """Load one local Demucs model and separate a waveform into stems."""

    def __init__(self, model_id: str, model_dir: Path, requested_device: str = "auto"):
        if model_id not in MODEL_SPECS:
            raise ValueError(f"Unknown separation model: {model_id}")
        if requested_device not in ("auto", "cuda", "cpu"):
            raise ValueError(f"Unknown device choice: {requested_device}")
        self.model_id = model_id
        self.spec = MODEL_SPECS[model_id]
        self.model_dir = model_dir
        self.requested_device = requested_device
        self.model = None
        self.torch = None
        self.device = "cpu"
        self.device_name = "CPU"

    # ------------------------------------------------------------------ device / model
    def _torch(self):
        if self.torch is None:
            import torch

            self.torch = torch
        return self.torch

    def choose_device(self) -> str:
        torch = self._torch()
        cuda = torch.cuda.is_available()
        if self.requested_device == "cpu":
            self.device = "cpu"
            self.device_name = "CPU"
            return self.device
        if not cuda:
            if self.requested_device == "cuda":
                raise RuntimeError("CUDA is not available on this computer. Choose CPU processing.")
            self.device = "cpu"
            self.device_name = "CPU"
            return self.device
        try:
            free_bytes, total_bytes = torch.cuda.mem_get_info()
            free_mib = free_bytes / (1024 * 1024)
            name = torch.cuda.get_device_name(0)
        except Exception as error:  # noqa: BLE001 - report a usable device state
            log(f"Could not read CUDA memory: {error}")
            free_mib, total_bytes, name = 0.0, 0, "CUDA GPU"
        log(f"CUDA free {free_mib:.0f} MiB of {total_bytes / (1024 ** 3):.1f} GiB on {name}")
        if self.requested_device == "auto" and free_mib < AUTO_GPU_MIN_FREE_MIB:
            self.device = "cpu"
            self.device_name = f"CPU (GPU has only {free_mib:.0f} MiB free)"
            emit(
                {
                    "type": "warning",
                    "message": "Not enough free GPU memory for the separator. Using CPU processing.",
                }
            )
            return self.device
        self.device = "cuda"
        self.device_name = name
        return self.device

    def load_model(self) -> None:
        torch = self._torch()
        import yaml
        from demucs.apply import BagOfModels
        from demucs.hf import load_safetensors_model

        yaml_path = self.model_dir / self.spec["yaml"]
        if not yaml_path.is_file():
            raise RuntimeError(
                f"The {self.spec['label']} model is not installed. Install it from Settings > Audio Separation Models."
            )
        bag = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
        models = []
        for filename, _ in self.spec["files"]:
            if not filename.endswith(".safetensors"):
                continue
            path = self.model_dir / filename
            if not path.is_file():
                raise RuntimeError(
                    f"The {self.spec['label']} model is not installed. Install it from Settings > Audio Separation Models."
                )
            models.append(load_safetensors_model(path))
        if not models:
            raise RuntimeError(f"The {self.spec['label']} model files are incomplete.")
        self.model = BagOfModels(models, bag.get("weights"), bag.get("segment"))
        self.model.eval()
        log(f"Loaded {self.spec['label']} on {self.device}")

    # ------------------------------------------------------------------ audio helpers
    @staticmethod
    def read_audio(path: Path):
        audio, samplerate = soundfile.read(str(path), dtype="float32", always_2d=True)
        if audio.size == 0:
            raise RuntimeError("The input audio is empty.")
        if not np.isfinite(audio).all():
            raise RuntimeError("The input audio is corrupted (non-finite samples).")
        if audio.shape[1] == 1:
            audio = np.repeat(audio, 2, axis=1)
        elif audio.shape[1] > 2:
            audio = audio[:, :2]
        return audio.astype(np.float32), int(samplerate)

    @staticmethod
    def resample(audio: np.ndarray, samplerate: int, target: int = MODEL_SAMPLE_RATE) -> np.ndarray:
        if samplerate == target:
            return audio
        from scipy.signal import resample_poly

        divisor = math.gcd(samplerate, target)
        return resample_poly(audio, target // divisor, samplerate // divisor, axis=0).astype(np.float32)

    @staticmethod
    def _progress_fraction(info: dict, segment_seconds: float) -> float:
        models = max(1, int(info.get("models", 1)))
        model_idx = max(0, int(info.get("model_idx_in_bag", 0)))
        length = max(1, int(info.get("audio_length", 1)))
        offset = max(0, int(info.get("segment_offset", 0)))
        done = min(length, offset + int(segment_seconds * MODEL_SAMPLE_RATE))
        if info.get("state") == "start":
            done = offset
        return max(0.0, min(1.0, (model_idx + done / length) / models))

    # ------------------------------------------------------------------ engine
    def _run(self, waveform: np.ndarray, on_progress) -> dict:
        torch = self._torch()
        from demucs.apply import apply_model

        wav = torch.from_numpy(waveform.T.copy()).float()
        ref = wav.mean(0)
        mean = ref.mean()
        std = ref.std() + 1e-8
        normalized = ((wav - mean) / std)[None]
        segment_seconds = 7.8
        try:
            submodels = self.model.models
            first = submodels[0]
            if getattr(first, "segment", None):
                segment_seconds = float(first.segment)
        except Exception:  # noqa: BLE001 - progress only uses the default segment
            pass
        last_fraction = [0.0]

        def callback(info: dict) -> None:
            fraction = self._progress_fraction(info, segment_seconds)
            if fraction < last_fraction[0]:
                return
            if fraction - last_fraction[0] < 0.004 and info.get("state") != "end":
                return
            last_fraction[0] = max(last_fraction[0], fraction)
            on_progress(self.device, min(0.99, fraction))

        self.model.to(self.device)
        with torch.no_grad():
            estimates = apply_model(
                self.model,
                normalized,
                shifts=1,
                split=True,
                overlap=0.25,
                device=self.device,
                progress=False,
                callback=callback,
                callback_arg={"audio_length": int(wav.shape[-1])},
            )
        estimates = estimates * std + mean
        result = {}
        sources = list(self.model.sources)
        for index, name in enumerate(sources):
            result[name] = estimates[0, index].detach().cpu().numpy().astype(np.float32)
        return result

    def separate(self, input_path: Path, output_dir: Path, mode: str, stems: list[str], fmt: str, quality: str) -> list[dict]:
        if fmt not in FORMATS:
            raise ValueError(f"Unsupported output format: {fmt}")
        if mode not in ("vocals", "multi"):
            raise ValueError(f"Unsupported separation mode: {mode}")
        if mode == "multi" and not stems:
            raise ValueError("Select at least one stem to separate.")
        available = set(self.spec["sources"])
        if mode == "multi":
            unknown = [stem for stem in stems if stem not in available]
            if unknown:
                raise ValueError(
                    "The installed model cannot separate: " + ", ".join(unknown) +
                    ". Install HTDemucs 6s for guitar and keyboard/piano."
                )
        self.choose_device()

        # Decode and prepare the waveform before loading tensors into the model.
        audio, samplerate = self.read_audio(input_path)
        emit(
            {
                "type": "stage",
                "stage": "preparing",
                "duration": float(len(audio) / samplerate),
                "sample_rate": samplerate,
                "device": self.device,
                "device_name": self.device_name,
            }
        )
        waveform = self.resample(audio, samplerate)
        del audio
        emit({"type": "stage", "stage": "loading_model", "device": self.device, "device_name": self.device_name})
        self.load_model()

        attempts = [self.device]
        if self.device == "cuda" and self.requested_device == "auto":
            attempts.append("cpu")
        last_error: BaseException | None = None
        separated = None
        for index, device in enumerate(attempts):
            if index:
                emit(
                    {
                        "type": "warning",
                        "message": "The GPU ran out of memory. Retrying with CPU processing.",
                    }
                )
                log("CUDA out of memory; retrying on CPU")
                torch = self._torch()
                gc.collect()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                self.device = "cpu"
                self.device_name = "CPU"
            try:
                emit({"type": "stage", "stage": "separating", "device": self.device, "device_name": self.device_name})
                separated = self._run(
                    waveform,
                    lambda used, fraction: emit(
                        {"type": "progress", "stage": "separating", "fraction": round(fraction, 4), "device": used}
                    ),
                )
                break
            except BaseException as error:  # noqa: BLE001 - OOM is retried or reported clearly
                if isinstance(error, (KeyboardInterrupt, SystemExit)):
                    raise
                last_error = error
                if is_out_of_memory(error):
                    log(f"Out of memory on {device}: {error}")
                    if device == "cuda":
                        if self.requested_device == "auto" and index + 1 < len(attempts):
                            continue
                        raise RuntimeError(
                            "Not enough GPU memory to separate this song. Choose CPU processing and try again."
                        ) from error
                raise
        if separated is None:
            raise last_error or RuntimeError("Separation failed.")

        emit({"type": "stage", "stage": "processing_output"})
        outputs: dict[str, np.ndarray] = {}
        if mode == "vocals":
            if "vocals" not in separated:
                raise RuntimeError("The installed model has no vocal stem.")
            outputs["vocals"] = separated["vocals"]
            non_vocal = [wave for name, wave in separated.items() if name != "vocals"]
            instrumental = np.zeros_like(non_vocal[0], dtype=np.float32)
            for wave in non_vocal:
                instrumental += wave
            outputs["instrumental"] = instrumental
        else:
            for stem in stems:
                if stem not in separated:
                    raise RuntimeError(f"The model did not produce the requested stem: {stem}")
                outputs[stem] = separated[stem]
        del separated

        emit({"type": "stage", "stage": "saving"})
        output_dir.mkdir(parents=True, exist_ok=True)
        extension = fmt
        settings = quality_settings(fmt, quality)
        result = []
        for key, wave in outputs.items():
            wave = np.asarray(wave, dtype=np.float32).T  # [samples, channels]
            if wave.ndim == 1:
                wave = np.repeat(wave[:, None], 2, axis=1)
            peak = float(np.max(np.abs(wave))) if wave.size else 0.0
            if not np.isfinite(peak):
                raise RuntimeError(f"The separated stem {key} contains invalid samples.")
            if peak > 0.99:
                wave = wave * (0.99 / peak)
            wave = np.ascontiguousarray(wave, dtype=np.float32)
            filename = f"{key}.{extension}"
            final_path = output_dir / filename
            temporary = output_dir / f".{key}.part.{extension}"
            try:
                with soundfile.SoundFile(
                    str(temporary),
                    "w",
                    samplerate=MODEL_SAMPLE_RATE,
                    channels=2,
                    **settings,
                ) as destination:
                    destination.write(wave)
                os.replace(temporary, final_path)
            finally:
                try:
                    temporary.unlink()
                except FileNotFoundError:
                    pass
            size = final_path.stat().st_size
            if size <= 0:
                raise RuntimeError(f"The stem file {filename} was written empty.")
            result.append(
                {
                    "key": key,
                    "label": STEM_LABELS.get(key, key.title()),
                    "file": filename,
                    "format": fmt,
                    "bytes": size,
                    "sample_rate": MODEL_SAMPLE_RATE,
                    "channels": 2,
                    "duration": round(len(wave) / MODEL_SAMPLE_RATE, 3),
                }
            )
            log(f"Wrote {filename} ({size} bytes)")
        return result
