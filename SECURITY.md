# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories if they are enabled for the repository. If advisories are not enabled yet, contact the maintainer privately before opening a public issue.

Useful details include:

- Operating system and chip.
- Python version.
- Exact command used to start the app.
- Whether the app was bound to `127.0.0.1` or another host.
- Any relevant browser console or server logs.

## Local Server Notes

The default CLI binds to `127.0.0.1`, which is intended for local use. Be careful when using `--host 0.0.0.0`; the app does not include authentication, rate limiting, or multi-user isolation.

Generated audio files are served from the configured output directory through `/outputs`. Do not point `--output-dir` at a sensitive directory.
