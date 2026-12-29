process.env.AUTH_RATE_LIMIT = "3"

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { useServer, call } = require("./helpers.js")

useServer()

test("repeated login attempts are blocked with 429", async () => {
    const attempt = () => call("/api/auth/login", "", { email: "x@test.com", password: "wrong-password" })
    const statuses = []
    // the helper's system user already used one of the three
    for (let i = 0; i < 3; i++) statuses.push((await attempt()).status)
    assert.deepEqual(statuses, [401, 401, 429])
})