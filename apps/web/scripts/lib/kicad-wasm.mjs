import { createHash } from 'node:crypto'

export const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex')

// PCBJam's headless binary uses standard Emscripten filesystem imports. Keep
// its native Node adapter intact, but use the existing MEMFS in a browser.
// These exact substitutions are tied to the checked, immutable upstream glue.
export const browserGlue = source => {
  const replace = (before, after) => {
    if (source.split(before).length !== 2) throw new Error('Unexpected pinned KiCad WASM loader. Review its filesystem adapter before updating.')
    source = source.replace(before, after)
  }
  replace('if(!ENVIRONMENT_IS_NODE){throw new Error("NODERAWFS is currently only supported on Node.js environment.")}', '')
  replace('var nodeTTY=require("node:tty");', 'var nodeTTY=ENVIRONMENT_IS_NODE?require("node:tty"):{isatty:()=>false};')
  replace('var nodePath=require("node:path");', 'var nodePath=ENVIRONMENT_IS_NODE?require("node:path"):globalThis.OverprintPath;')
  const native = 'var VFS={...FS};for(const[key,value]of Object.entries(NODERAWFS)){FS[key]=_wrapNodeError(value)}for(const[key,value]of Object.entries(NODERAWFS_stream_funcs)){FS[key]=_wrapNodeStreamFunc(value,FS[key])}'
  replace(native, `if(ENVIRONMENT_IS_NODE){${native}}`)
  return source
}
