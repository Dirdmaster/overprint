import { importBoardFile } from './importBoardFile'
import { attachNativeFabrication } from './nativeFabrication'

export const readBoardFile = async (file: File, signal?: AbortSignal, onModels?: () => void, onGenerating?: () => void) =>
  attachNativeFabrication(await importBoardFile(file, signal, () => new Worker(new URL('../workers/kicadImport.ts', import.meta.url), { type: 'module' }), onModels), file, signal, onGenerating)
