import { importBoardFile } from './importBoardFile'
import { retainPcbSource } from './pcbSource'

export const readBoardFile = async (file: File, signal?: AbortSignal, onModels?: () => void) =>
  retainPcbSource(await importBoardFile(file, signal, () => new Worker(new URL('../workers/kicadImport.ts', import.meta.url), { type: 'module' }), onModels), file, signal)
