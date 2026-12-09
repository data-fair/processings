// the health checks of the processings API's own dependencies
import type { HealthCheck } from '@data-fair/lib-express'
import fs from 'node:fs/promises'
import mongo from '#mongo'
import config from '#config'

const mongoCheck: HealthCheck = {
  name: 'mongodb',
  fn: async () => { await mongo.db.command({ ping: 1 }) }
}

// dataDir is optional once plugins live in the registry: checked only when configured
const dataDirCheck: HealthCheck = {
  name: 'data-dir',
  fn: async () => { await fs.writeFile(`${config.dataDir}/check-access.txt`, 'ok') }
}

export const ownChecks = (): HealthCheck[] => config.dataDir ? [mongoCheck, dataDirCheck] : [mongoCheck]
