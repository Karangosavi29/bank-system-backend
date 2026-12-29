const { test } = require("node:test")
const assert = require("node:assert/strict")
const mongoose = require("mongoose")
const {
    useServer, request, call, get, makeUser, funded, send, userModel, ledgerModel,
} = require("./helpers.js")

useServer()

test("logout revokes the token, as a header and as a cookie", async () => {
    const u = await makeUser()
    assert.equal((await get("/api/accounts", u.token)).status, 200)
    assert.equal((await call("/api/auth/logout", u.token)).status, 200)
    assert.equal((await get("/api/accounts", u.token)).status, 401)
    const byCookie = await request("GET", "/api/accounts", { headers: { cookie: `token=${u.token}` } })
    assert.equal(byCookie.status, 401)
})

test("bad requests get JSON errors with the right status", async () => {
    const login = body => call("/api/auth/login", "", body)
    assert.equal((await login({ email: { $ne: null }, password: "secret123" })).status, 400)
    assert.equal((await login({ email: "a@test.com" })).status, 400)
    assert.equal((await login({ email: "none@test.com", password: "secret123" })).status, 401)

    const register = body => call("/api/auth/register", "", body)
    assert.equal((await register({ email: "p@test.com", name: "P" })).status, 400)
    assert.equal((await register({ email: "bad", name: "P", password: "secret123" })).status, 400)
    assert.equal((await register({ email: "p@test.com", name: "P", password: "123" })).status, 400)
    await assert.rejects(userModel.create({ email: "q@test.com", name: "Q" }), /password is required/)

    assert.equal((await request("POST", "/api/auth/login", { body: "{oops" })).status, 400)
    assert.equal((await get("/api/nothing")).status, 404)
})

test("balance is only visible to the owner", async () => {
    const a = await funded(700), b = await makeUser()
    const res = await get(`/api/accounts/${a.id}/balance`, a.token)
    assert.equal(res.body.balance, 700)
    for (const [id, token] of [[a.id, b.token], ["abc", a.token], ["a".repeat(24), a.token]]) {
        for (const view of ["balance", "transactions", "statement?month=2026-01"]) {
            assert.equal((await get(`/api/accounts/${id}/${view}`, token)).status, 404, view)
        }
    }
})

test("history is paginated, newest first, without idempotency keys", async () => {
    const a = await funded(1000), b = await makeUser()
    for (const amount of [10, 20, 30]) await send(a, b, amount, `h-${amount}`)
    const page = n => get(`/api/accounts/${a.id}/transactions?limit=2&page=${n}`, a.token)
    const first = (await page(1)).body, second = (await page(2)).body
    assert.equal(first.total, 4)
    assert.equal(first.totalPages, 2)
    assert.deepEqual(first.transactions.map(t => [t.amount, t.direction]), [[30, "DEBIT"], [20, "DEBIT"]])
    assert.deepEqual(second.transactions.map(t => [t.amount, t.direction]), [[10, "DEBIT"], [1000, "CREDIT"]])
    assert.ok(!JSON.stringify(first).includes("idempotencyKey"))
    for (const query of ["page=0", "limit=101", "page=abc"]) {
        assert.equal((await get(`/api/accounts/${a.id}/transactions?${query}`, a.token)).status, 400, query)
    }
})

test("statement splits months at midnight IST and carries the balance", async () => {
    const a = await makeUser(), b = await makeUser()
    let seq = 0
    const entry = (when, type, amount) => ledgerModel.create({
        _id: mongoose.Types.ObjectId.createFromTime(Date.parse(when) / 1000),
        account: a.account._id, transaction: new mongoose.Types.ObjectId(), type, amount,
        seq: ++seq, prevHash: "-", hash: "-",
    })
    await entry("2026-01-31T23:59:59+05:30", "CREDIT", 500)
    await entry("2026-02-01T00:00:00+05:30", "DEBIT", 200)
    await entry("2026-02-28T23:59:59+05:30", "CREDIT", 50)
    await entry("2026-03-01T00:00:00+05:30", "CREDIT", 9)

    const { body } = await get(`/api/accounts/${a.id}/statement?month=2026-02`, a.token)
    assert.equal(body.openingBalance, 500)
    assert.equal(body.totalDebits, 200)
    assert.equal(body.totalCredits, 50)
    assert.equal(body.closingBalance, 350)
    assert.deepEqual(body.entries.map(e => e.balanceAfter), [300, 350])
    assert.equal((await get(`/api/accounts/${b.id}/statement?month=2026-02`, b.token)).body.closingBalance, 0)
    for (const query of ["", "?month=2026-13", "?month=feb"]) {
        assert.equal((await get(`/api/accounts/${a.id}/statement${query}`, a.token)).status, 400, query)
    }
})

test("opposite transfers at the same time neither deadlock nor lose money", async () => {
    const a = await funded(1000), b = await funded(1000)
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
        i % 2 ? send(a, b, 100, `x-${i}`) : send(b, a, 100, `x-${i}`)))
    assert.deepEqual(results.map(r => r.status), Array(10).fill(201))
    assert.equal(await a.account.getBalance(), 1000)
    assert.equal(await b.account.getBalance(), 1000)
})