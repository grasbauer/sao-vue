/* global process */
import { parseArgs } from './matrix-utils.mjs'
import { stampReport } from './stamp-report.mjs'

const args = parseArgs(process.argv.slice(2))
if (!args.report || !args['source-json']) throw new Error('Usage: annotate-report.mjs --report FILE --source-json JSON')
stampReport(args.report, JSON.parse(args['source-json']))
