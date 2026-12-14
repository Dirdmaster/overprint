# Browser KiCad plotter

This directory pins PCBJam's headless KiCad `kicad_tools` WebAssembly build
v0.3.0. It contains the actual KiCad Gerber and Excellon writers. The executable
runs in an isolated browser worker with an in-memory filesystem. No PCB data is
sent to PCBJam or to an Overprint generation server.

The original JavaScript loader and decompressed WASM hashes are in
`manifest.json`. `copy-kicad-wasm.mjs` checks both before preparing browser assets.
The gzip wrapper has a fixed timestamp. It keeps each deployed asset below the
host's individual-file limit without modifying the WASM executable.

The original loader selects Node's real filesystem. The checked substitutions
in `scripts/lib/kicad-wasm.mjs` retain Emscripten MEMFS when running in a browser
and provide `path-browserify` for the POSIX path operations. These changes do
not change KiCad's C++ plotting routines or give the worker disk/network access.

## License and corresponding source

KiCad and the PCBJam port are GPL-3.0-or-later. See `LICENSE-GPL-3.0.txt`.
This separately executed worker and its upstream loader are distributed under
that license; Overprint's own browser adapters communicate with it by messages.

Pinned corresponding source and build instructions:

- Port: https://github.com/PCBJam/pcbjam/tree/9a0824841628329e152f59d9d27d95ccc0dfb53c
- KiCad source submodule: https://github.com/PCBJam/kicad-source-mirror/tree/9257c4b29fdd655bb72575b8ef08c1d5594bd45d
- The port's `wxwidgets` and other submodule revisions are recorded in that
  source tree. Its `docker/build.sh kicad_tools` builds the headless executable.
- Original immutable artifact metadata:
  https://cdn.pcbjam.com/wasm/kicad_tools/v0.3.0/meta.json
- Overprint's browser-loader modifications are provided in the distributed
  source archive at `apps/web/scripts/lib/kicad-wasm.mjs`.

`path-browserify` is MIT licensed. Its license accompanies the prepared assets.
The upstream build uses pthreads and therefore requires a secure, cross-origin
isolated browser context. Plotting uses saved zone fills, matching the source
file; this runtime does not silently refill or repair the circuit.
