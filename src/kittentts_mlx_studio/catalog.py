"""Model and voice catalog for KittenTTS MLX models."""

from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class ModelOption:
    id: str
    label: str
    size: str
    precision: str
    description: str


VOICES: tuple[str, ...] = (
    "Bella",
    "Jasper",
    "Luna",
    "Bruno",
    "Rosie",
    "Hugo",
    "Kiki",
    "Leo",
)

MODELS: tuple[ModelOption, ...] = (
    ModelOption(
        id="mlx-community/kitten-tts-nano-0.8",
        label="Nano FP32",
        size="Nano",
        precision="FP32",
        description="Smallest full-precision KittenTTS model. Best first-run baseline.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-nano-0.8-8bit",
        label="Nano 8-bit",
        size="Nano",
        precision="8-bit",
        description="Compact Nano model for faster local generation.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-nano-0.8-4bit",
        label="Nano 4-bit",
        size="Nano",
        precision="4-bit",
        description="Smallest Nano variant for low-memory experiments.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-micro-0.8",
        label="Micro FP32",
        size="Micro",
        precision="FP32",
        description="Mid-size full-precision model.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-micro-0.8-8bit",
        label="Micro 8-bit",
        size="Micro",
        precision="8-bit",
        description="Balanced Micro quantized model.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-micro-0.8-4bit",
        label="Micro 4-bit",
        size="Micro",
        precision="4-bit",
        description="Lower-memory Micro quantized model.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-mini-0.8",
        label="Mini FP32",
        size="Mini",
        precision="FP32",
        description="Largest full-precision model in the KittenTTS 0.8 set.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-mini-0.8-8bit",
        label="Mini 8-bit",
        size="Mini",
        precision="8-bit",
        description="Largest model with 8-bit weights.",
    ),
    ModelOption(
        id="mlx-community/kitten-tts-mini-0.8-4bit",
        label="Mini 4-bit",
        size="Mini",
        precision="4-bit",
        description="Largest model with aggressive quantization.",
    ),
)

DEFAULT_MODEL_ID = MODELS[0].id
DEFAULT_VOICE = "Jasper"


def model_options() -> list[dict[str, str]]:
    """Return model options serialized for the web UI."""
    return [asdict(model) for model in MODELS]


def voice_options() -> list[dict[str, str]]:
    """Return voice options serialized for the web UI."""
    return [{"id": voice, "label": voice} for voice in VOICES]


def validate_model(model_id: str) -> str:
    """Return a known model id or raise a human-readable validation error."""
    model_ids = {model.id for model in MODELS}
    if model_id not in model_ids:
        raise ValueError(f"Unsupported model: {model_id}")
    return model_id


def validate_voice(voice: str) -> str:
    """Return a known voice name or raise a human-readable validation error."""
    if voice not in VOICES:
        raise ValueError(f"Unsupported voice: {voice}")
    return voice
