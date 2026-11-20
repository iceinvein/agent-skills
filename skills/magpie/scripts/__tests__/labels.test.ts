import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { foldLabels, foldSelection, readDismissed } from '../labels.ts'

test('a posted id is labelled posted with the via from its post log entry', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [],
    log: [
      { stage: 'post', status: 'start', count: 1 },
      { stage: 'post', status: 'ok', id: 'a', via: 'recommended' },
    ],
  })
  expect(labels).toEqual([{ id: 'a', label: 'posted', via: 'recommended' }])
})

test('dismiss followed by undismiss leaves the id ignored', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: {},
    events: [
      { type: 'dismiss', findingId: 'a', reason: 'wrong', timestamp: 1 },
      { type: 'undismiss', findingId: 'a', timestamp: 2 },
    ],
    log: [],
  })
  expect(labels).toEqual([{ id: 'a', label: 'ignored' }])
})

test('undismiss followed by dismiss style leaves the id dismissed as style', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: {},
    events: [
      { type: 'undismiss', findingId: 'a', timestamp: 1 },
      { type: 'dismiss', findingId: 'a', reason: 'style', timestamp: 2 },
    ],
    log: [],
  })
  expect(labels).toEqual([{ id: 'a', label: 'dismissed', reason: 'style' }])
})

test('a dismissed id that was later posted is labelled posted', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [{ type: 'dismiss', findingId: 'a', reason: 'not-worth-it', timestamp: 1 }],
    log: [{ stage: 'post', status: 'ok', id: 'a', via: 'one' }],
  })
  expect(labels).toEqual([{ id: 'a', label: 'posted', via: 'one' }])
})

test('an id with no events and no post is labelled ignored', () => {
  const labels = foldLabels({ findingIds: ['a'], postStatus: {}, events: [], log: [] })
  expect(labels).toEqual([{ id: 'a', label: 'ignored' }])
})

test('a failed post status does not count as posted', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: { status: 'failed', message: 'gh exited 1' } },
    events: [],
    log: [{ stage: 'post', status: 'failed', id: 'a', error: 'gh exited 1' }],
  })
  expect(labels).toEqual([{ id: 'a', label: 'ignored' }])
})

test('a posted id whose only post log entries are dry-run is labelled ignored', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [],
    log: [{ stage: 'post', status: 'dry-run', id: 'a', via: 'selected' }],
  })
  expect(labels).toEqual([{ id: 'a', label: 'ignored' }])
})

test('a posted id with no post log entries for it is labelled posted', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [],
    log: [{ stage: 'post', status: 'start', count: 1 }],
  })
  expect(labels).toEqual([{ id: 'a', label: 'posted' }])
})

test('a posted id with a dry-run then an ok post log entry is labelled posted', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [],
    log: [
      { stage: 'post', status: 'dry-run', id: 'a', via: 'selected' },
      { stage: 'post', status: 'ok', id: 'a', via: 'one' },
    ],
  })
  expect(labels).toEqual([{ id: 'a', label: 'posted', via: 'one' }])
})

test('a posted id from a run that logged no via is labelled without via', () => {
  const labels = foldLabels({
    findingIds: ['a'],
    postStatus: { a: 'posted' },
    events: [],
    log: [{ stage: 'post', status: 'ok', id: 'a' }],
  })
  expect(labels).toEqual([{ id: 'a', label: 'posted' }])
})

test('a dismiss event with an unknown reason is rejected', () => {
  expect(() =>
    foldLabels({
      findingIds: ['a'],
      postStatus: {},
      events: [{ type: 'dismiss', findingId: 'a', reason: 'meh', timestamp: 1 }],
      log: [],
    }),
  ).toThrow(/meh/)
})

let runDir: string
beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), 'magpie-labels-'))
})
afterEach(async () => {
  await rm(runDir, { recursive: true, force: true })
})

test('readDismissed returns the folded reason per id from state/events', async () => {
  await mkdir(join(runDir, 'state'), { recursive: true })
  const lines = [
    { type: 'select', findingId: 'a', timestamp: 1 },
    { type: 'dismiss', findingId: 'a', reason: 'duplicate', timestamp: 2 },
    { type: 'dismiss', findingId: 'b', reason: 'wrong', timestamp: 3 },
    { type: 'undismiss', findingId: 'b', timestamp: 4 },
  ]
  await writeFile(
    join(runDir, 'state', 'events'),
    `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`,
  )
  const dismissed = await readDismissed(runDir)
  expect([...dismissed.entries()]).toEqual([['a', 'duplicate']])
})

test('readDismissed returns an empty map when state/events does not exist', async () => {
  const dismissed = await readDismissed(runDir)
  expect(dismissed.size).toBe(0)
})

test('an id selected and then deselected is not selected', () => {
  const selected = foldSelection([
    { type: 'select', findingId: 'a', timestamp: 1 },
    { type: 'deselect', findingId: 'a', timestamp: 2 },
  ])
  expect([...selected]).toEqual([])
})

test('an id selected again after a deselect is selected', () => {
  const selected = foldSelection([
    { type: 'select', findingId: 'a', timestamp: 1 },
    { type: 'deselect', findingId: 'a', timestamp: 2 },
    { type: 'select', findingId: 'a', timestamp: 3 },
  ])
  expect([...selected]).toEqual(['a'])
})

test('a dismiss after a select unselects the id', () => {
  const selected = foldSelection([
    { type: 'select', findingId: 'a', timestamp: 1 },
    { type: 'dismiss', findingId: 'a', reason: 'wrong', timestamp: 2 },
  ])
  expect([...selected]).toEqual([])
})

test('undismiss leaves the selection alone and a later select still selects', () => {
  const selected = foldSelection([
    { type: 'dismiss', findingId: 'a', reason: 'style', timestamp: 1 },
    { type: 'undismiss', findingId: 'a', timestamp: 2 },
    { type: 'select', findingId: 'a', timestamp: 3 },
    { type: 'select', findingId: 'b', timestamp: 4 },
    { type: 'undismiss', findingId: 'b', timestamp: 5 },
  ])
  expect([...selected].sort()).toEqual(['a', 'b'])
})

test('events without a string findingId are skipped', () => {
  const selected = foldSelection([
    { type: 'select', findingId: 'a', timestamp: 1 },
    { type: 'deselect', findingId: 7, timestamp: 2 },
    { type: 'select', timestamp: 3 },
  ])
  expect([...selected]).toEqual(['a'])
})
