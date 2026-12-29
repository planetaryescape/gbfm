import { expect, it } from 'vitest'

import { scheduledJobs } from './dev-storage'

const crons = ['* * * * *']

it('keeps scheduled jobs off when local dev uses production storage', () => {
  expect(scheduledJobs('prod', true, crons)).toEqual([])
})

it('keeps scheduled jobs for ordinary local dev and deployments', () => {
  expect(scheduledJobs(undefined, true, crons)).toEqual(crons)
  expect(scheduledJobs(undefined, false, crons)).toEqual(crons)
})
