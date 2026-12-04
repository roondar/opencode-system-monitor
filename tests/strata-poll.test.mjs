import { test } from "node:test"
import assert from "node:assert/strict"
import { startStrataPolling } from "../src/strata-poll.ts"
const options = { endpoint: "http://127.0.0.1:18080/metrics", keyEnv: "TEST_KEY", refreshMs: 1 }
const result = { status: "Online", snapshot: null }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

test("polling is single-flight and disposal aborts in-flight work", async () => {
  let calls = 0, release, signal
  const updates = []
  const stop = startStrataPolling(options, value => updates.push(value), async (_options, s) => {
    calls++; signal = s
    return new Promise(resolve => { release = resolve })
  })
  try {
    await wait(15)
    assert.equal(calls, 1)
    release(result)
    for (let i=0; i<100 && calls<2; i++) await wait(2)
    assert.equal(calls, 2)
    assert.deepEqual(updates, [result])
    stop()
    assert.equal(signal.aborted, true)
    release(result)
    await wait(10)
    assert.equal(updates.length, 1)
    assert.equal(calls, 2)
  } finally { stop(); release?.(result) }
})
test("collector rejection publishes unavailable instead of stale data", async () => {
  let stop
  try {
    const next = await new Promise(resolve => {
      stop = startStrataPolling(options, resolve, async () => { throw Error("not for UI") })
    })
    assert.deepEqual(next, { status: "Offline / invalid data", snapshot: null })
  } finally { stop?.() }
})
