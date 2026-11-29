---
"@overprint/web": patch
---

Reuse validated source fabrication data and keep the panel fabrication runtime warm between settings changes instead of reloading Python and WebAssembly for each preview. Cancel obsolete native requests without discarding the runtime, recover from blocked CAM work, and release the runtime when leaving the panel builder.
