# Changelog

## [0.3.0]

- Ceilings by model family (Anthropic 400k, Gemini 500k, OpenAI 300k) and a default for all unlisted models (500k), with optional exact model overrides.
- Model context windows come from the live model catalog (held model providers) instead of a hand-kept `windows` map keyed by provider ids; a re-added provider or refreshed catalog no longer silently stops matching.
- The obsolete `windows` config key is reported and ignored instead of doing nothing silently.
- Folds the effective compaction cap into the existing context window indicator: its meter and popover measure against the plugin ceiling and the Context popover notes the plugin override, the model window, the rule and the reserve tokens.

## [0.2.0]

- Replaced hardcoded provider IDs and model context windows with a live-reloaded `rock3r.compaction-limit.json` config file.

## [0.1.0]

- Initial compaction limit plugin.
