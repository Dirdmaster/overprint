# Native export resources

`exporter.py`, `fabrication.py` and `models.py` originate from Overprint's
`packages/kicad/overprint_export/`, under the included MIT license. The remaining
Python files implement Backplane's guarded private-copy export and model lookup.
They were extracted from the tested Backplane Silk integration.

The producer packages these resources with the editor and Rust implementation.
Consumers install their own supported KiCad/Python runtime. No executable,
operator configuration, font file or credential is included here.
