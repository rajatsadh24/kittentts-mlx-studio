import pytest

from kittentts_mlx_studio.catalog import (
    DEFAULT_MODEL_ID,
    VOICES,
    model_options,
    validate_model,
    validate_voice,
    voice_options,
)


def test_catalog_exposes_expected_default_model_and_voices():
    assert DEFAULT_MODEL_ID == "mlx-community/kitten-tts-nano-0.8"
    assert "Jasper" in VOICES
    assert "Bella" in VOICES


def test_model_options_are_serializable_for_the_web_ui():
    options = model_options()

    assert options[0]["id"] == DEFAULT_MODEL_ID
    assert options[0]["label"] == "Nano FP32"
    assert {option["size"] for option in options} >= {"Nano", "Micro", "Mini"}
    assert all({"id", "label", "size", "precision", "description"} <= option.keys() for option in options)


def test_voice_options_are_serializable_for_the_web_ui():
    options = voice_options()

    assert options[0] == {"id": "Bella", "label": "Bella"}
    assert {"id": "Jasper", "label": "Jasper"} in options


def test_validate_model_rejects_unknown_model():
    with pytest.raises(ValueError, match="Unsupported model"):
        validate_model("mlx-community/not-a-kitten")


def test_validate_voice_rejects_unknown_voice():
    with pytest.raises(ValueError, match="Unsupported voice"):
        validate_voice("NotARealVoice")
