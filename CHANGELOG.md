# Changelog

## 0.4.0

### Breaking

- Default SVG weights are now geometry 0.6, text 0.2, style 0.2, and `svg-frame` is gone. Overrides must still sum to 1.
- Unknown `plotcat` options and unknown Divs inside `.plotcat` fail the render.
- License is now GPL-3.0-or-later.

### Added

- `.setup` chunk shared by the target and student code.
- Optional feedback (`plotcat-feedback="true"` or `plotcat.feedback: true`).

### Changed

- Requires Quarto Live 0.2.0.

### Fixed

- `{webr}` and `{pyodide}` chunks work with `engine: markdown`.
- Non-HTML output no longer prints the target, setup, or starter code.
- SVG scoring now sees CSS colors, matplotlib markers, and matplotlib text.
