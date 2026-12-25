/* global process */
/* eslint-disable @typescript-eslint/no-require-imports */
const { writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

module.exports = function (grunt) {
  require(resolve('Gruntfile.js'))(grunt)
  grunt.loadNpmTasks('grunt-contrib-qunit')

  const cases = []
  grunt.event.on('qunit.on.testEnd', (result) => cases.push(result))
  grunt.event.on('qunit.on.runEnd', (summary) => {
    const report = { revision: process.env.TRYTON_REVISION, summary, cases }
    writeFileSync(process.env.SAO_ORACLE_REPORT, JSON.stringify(report, null, 2) + '\n')
  })
}
