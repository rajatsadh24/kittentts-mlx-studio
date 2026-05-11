from pathlib import Path

from kittentts_mlx_studio.runtime import EspeakConfig, configure_espeak_environment


def test_configure_espeak_environment_uses_existing_value(monkeypatch):
    monkeypatch.setenv("PHONEMIZER_ESPEAK_LIBRARY", "/custom/libespeak-ng.dylib")
    monkeypatch.delenv("PHONEMIZER_ESPEAK_DATA_PATH", raising=False)

    config = configure_espeak_environment()

    assert config == EspeakConfig(
        library="/custom/libespeak-ng.dylib",
        data_path=None,
        source="environment",
    )


def test_configure_espeak_environment_discovers_homebrew_paths(tmp_path, monkeypatch):
    fake_prefix = tmp_path / "homebrew"
    fake_library = fake_prefix / "lib" / "libespeak-ng.dylib"
    fake_data = fake_prefix / "share" / "espeak-ng-data"
    fake_library.parent.mkdir(parents=True)
    fake_data.mkdir(parents=True)
    fake_library.write_text("fake dylib")
    monkeypatch.delenv("PHONEMIZER_ESPEAK_LIBRARY", raising=False)
    monkeypatch.delenv("PHONEMIZER_ESPEAK_DATA_PATH", raising=False)

    config = configure_espeak_environment(prefixes=(fake_prefix,))

    assert config == EspeakConfig(
        library=str(fake_library),
        data_path=str(fake_data),
        source="homebrew",
    )
    assert config.library == str(fake_library)
    assert config.data_path == str(fake_data)


def test_configure_espeak_environment_reports_missing_paths(monkeypatch):
    monkeypatch.delenv("PHONEMIZER_ESPEAK_LIBRARY", raising=False)
    monkeypatch.delenv("PHONEMIZER_ESPEAK_DATA_PATH", raising=False)

    config = configure_espeak_environment(prefixes=(Path("/definitely/missing"),))

    assert config.library is None
    assert config.data_path is None
    assert config.source == "missing"
