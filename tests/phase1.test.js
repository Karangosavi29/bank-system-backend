const { test } = require("node:test")
const assert = require("node:assert/strict")
const {
    useServer, call, makeUser, funded, send, mail, getSystem,
    userModel, accountModel, ledgerModel, transactionModel,
} = require("./helpers.js")

useServer()

const counts = async () => [await transactionModel.countDocuments(), await ledgerModel.countDocuments()]

test("registration succeeds when the email fails", async () => {
    const res = await call("/api/auth/register", "", { email: "new@test.com", name: "N", password: "secret123" })
    assert.equal(res.status, 201)
})

test("a deleted user's token is rejected", async () => {
    const u = await makeUser()
    await userModel.deleteOne({ _id: u.user._id })
    assert.equal((await call("/api/transactions", u.token)).status, 401)
    assert.equal((await call("/api/transactions/system/initial-funds", u.token)).status, 401)
})

test("bad input, foreign accounts and normal users are rejected", async () => {
    const a = await funded(1000), b = await makeUser()
    const start = await counts()
    for (const amount of [0, -5, 10.5, "100", null]) {
        assert.equal((await send(a, b, amount, "bad")).status, 400, `amount ${amount}`)
    }
    assert.equal((await send(a, b, 10, { $ne: null })).status, 400)
    assert.equal((await send(a, a, 10, "self")).status, 400)
    assert.equal((await send({ token: b.token, id: a.id }, b, 10, "steal")).status, 404)
    assert.equal((await send(a, { id: "a".repeat(24) }, 10, "nobody")).status, 404)
    assert.equal((await call("/api/transactions/system/initial-funds", a.token)).status, 403)
    assert.deepEqual(await counts(), start)
})

test("a transfer writes one DEBIT and one CREDIT even though the email fails", async () => {
    const a = await funded(1000), b = await makeUser()
    mail.sent = 0
    const res = await send(a, b, 400, "ok-1")
    assert.equal(res.status, 201)
    assert.equal(res.body.transaction.status, "COMPLETED")
    assert.equal(await a.account.getBalance(), 600)
    assert.equal(await b.account.getBalance(), 400)
    const entries = await ledgerModel.find({ transaction: res.body.transaction._id })
    assert.deepEqual(entries.map(e => e.type).sort(), ["CREDIT", "DEBIT"])
    assert.equal(mail.sent, 1)
    assert.equal((await send(a, b, 401, "ok-1")).status, 409)
})

test("insufficient balance and inactive accounts write nothing", async () => {
    const a = await funded(100), b = await makeUser()
    const start = await counts()
    assert.equal((await send(a, b, 101, "poor")).status, 422)
    await accountModel.updateOne({ _id: b.account._id }, { status: "Frozen" })
    assert.equal((await send(a, b, 50, "frozen")).status, 422)
    assert.deepEqual(await counts(), start)
})

test("simultaneous transfers cannot overspend", async () => {
    const a = await funded(1000), b = await makeUser()
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => send(a, b, 300, `race-${i}`)))
    const statuses = results.map(r => r.status)
    assert.equal(statuses.filter(s => s === 201).length, 3, String(statuses))
    assert.equal(statuses.filter(s => s === 422).length, 7, String(statuses))
    assert.equal(await a.account.getBalance(), 100)
    assert.equal(await b.account.getBalance(), 900)
})

test("simultaneous duplicates move money once", async () => {
    const a = await funded(500), b = await makeUser()
    // the full balance, so a replay must not be mistaken for insufficient funds
    const results = await Promise.all(Array.from({ length: 10 }, () => send(a, b, 500, "dup")))
    const statuses = results.map(r => r.status).sort()
    assert.deepEqual(statuses, [...Array(9).fill(200), 201])
    assert.equal(new Set(results.map(r => r.body.transaction._id)).size, 1)
    assert.equal(await b.account.getBalance(), 500)
})

test("one key used from two accounts at once succeeds only once", async () => {
    const a = await funded(500), b = await funded(500), c = await makeUser()
    const results = await Promise.all([send(a, c, 100, "shared"), send(b, c, 100, "shared")])
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
    assert.equal(await c.account.getBalance(), 100)
})

test("a failure between the ledger entries rolls everything back", async (t) => {
    const a = await funded(500), b = await makeUser()
    const start = await counts()
    const create = ledgerModel.create
    t.mock.method(ledgerModel, "create", async function (docs, options) {
        await create.call(ledgerModel, [docs[0]], options)
        throw new Error("boom")
    })
    t.mock.method(console, "error", () => {})
    assert.equal((await send(a, b, 100, "roll-1")).status, 500)
    const fund = await call("/api/transactions/system/initial-funds", getSystem().token,
        { toAccount: b.id, amount: 100, idempotencyKey: "roll-2" })
    assert.equal(fund.status, 500)
    assert.deepEqual(await counts(), start)
})

test("ledger entries cannot be changed or deleted", async () => {
    await funded(100)
    const entry = await ledgerModel.findOne()
    const immutable = /immutable/
    await assert.rejects(entry.save(), immutable)
    await assert.rejects(entry.deleteOne(), immutable)
    await assert.rejects(entry.updateOne({ amount: 1 }), immutable)
    await assert.rejects(ledgerModel.updateMany({}, { amount: 1 }), immutable)
    await assert.rejects(ledgerModel.deleteMany({}), immutable)
    await assert.rejects(ledgerModel.replaceOne({ _id: entry._id }, {}), immutable)
    await assert.rejects(ledgerModel.bulkWrite([{ deleteMany: { filter: {} } }]), immutable)
})