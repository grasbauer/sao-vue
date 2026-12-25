/* global process */
import { repoRootFrom, sourceState } from './source-state.mjs'

process.stdout.write(`${JSON.stringify(sourceState(repoRootFrom(import.meta.url)))}\n`)
