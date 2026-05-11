"""Runtime detection and environment setup for local KittenTTS generation."""

from __future__ import annotations

import importlib.util
import os
import platform
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable


@dataclass(frozen=True)
class EspeakConfig:
    library: str | None
    data_path: str | None
    source: str


DEFAULT_HOMEBREW_PREFIXES = (Path("/opt/homebrew"), Path("/usr/local"))


def configure_espeak_environment(
    prefixes: Iterable[Path] = DEFAULT_HOMEBREW_PREFIXES,
) -> EspeakConfig:
    """Set phonemizer env vars for common macOS Homebrew espeak-ng installs."""
    env_library = os.environ.get("PHONEMIZER_ESPEAK_LIBRARY")
    env_data_path = os.environ.get("PHONEMIZER_ESPEAK_DATA_PATH")
    if env_library:
        return EspeakConfig(
            library=env_library,
            data_path=env_data_path,
            source="environment",
        )

    for prefix in prefixes:
        library = prefix / "lib" / "libespeak-ng.dylib"
        data_path = prefix / "share" / "espeak-ng-data"
        if library.exists():
            os.environ["PHONEMIZER_ESPEAK_LIBRARY"] = str(library)
            if data_path.exists():
                os.environ["PHONEMIZER_ESPEAK_DATA_PATH"] = str(data_path)
                return EspeakConfig(str(library), str(data_path), "homebrew")
            return EspeakConfig(str(library), None, "homebrew")

    return EspeakConfig(library=None, data_path=None, source="missing")


def runtime_status() -> dict[str, object]:
    """Return setup diagnostics for the web UI."""
    espeak = configure_espeak_environment()
    return {
        "ok": True,
        "platform": platform.platform(),
        "machine": platform.machine(),
        "python": platform.python_version(),
        "mlx_audio_available": importlib.util.find_spec("mlx_audio") is not None,
        "phonemizer_available": importlib.util.find_spec("phonemizer") is not None,
        "espeak": asdict(espeak),
    }
