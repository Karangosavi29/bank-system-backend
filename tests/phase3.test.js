const { test } = require("node:test")
const assert = require("node:assert/strict")
const {
    useServer, call, get, makeUser, funded, send, getSystem, ledgerModel, transactionModel,
} = require("./helpers.js")

useServer()

const admin = () => getSystem().token
const act = (id, action, body) => call(`/api/transactions/${id}/${action}`, admin(), body)
const report = async () => (await get("/api/ledger/reconciliation", admin())).body
const balance = async u => (await get(`/api/accounts/${u.id}/balance`, u.token)).body
const LAKH = 1_00_000_00

test("a reversal adds entries, leaves the old ones alone and happens once", async () => {
    const a = await funded(1000), b = await makeUser()
    const sent = (await send(a, b, 400, "rev-1")).body.transaction
    const before = await ledgerModel.find({ transaction: sent._id }).lean()

    const results = await Promise.all([1, 2, 3].map(() => act(sent._id, "reverse", { reason: "wrong payee" })))
    assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 201])
    assert.equal((await balance(a)).balance, 1000)
    assert.equal((await balance(b)).balance, 0)
    assert.deepEqual(await ledgerModel.find({ transaction: sent._id }).lean(), before)
    assert.equal((await transactionModel.findById(sent._id)).status, "REVERSED")
    assert.equal((await act(results[0].body.transaction._id, "reverse", { reason: "undo" })).status, 409)
    assert.equal((await report()).ok, true)
})

test("reversal needs a system user, a reason and money at the receiver", async () => {
    const a = await funded(500), b = await makeUser(), c = await makeUser()
    const sent = (await send(a, b, 500, "rev-2")).body.transaction
    assert.equal((await call(`/api/transactions/${sent._id}/reverse`, a.token, { reason: "x" })).status, 403)
    assert.equal((await act(sent._id, "reverse")).status, 400)
    await send(b, c, 500, "rev-3")
    assert.equal((await act(sent._id, "reverse", { reason: "x" })).status, 422)
    assert.equal((await send(a, b, 1, "reversal:abc")).status, 400)
})

test("a large transfer is held, reserved, and moves once when approved", async () => {
    const a = await funded(2 * LAKH), b = await makeUser()
    const res = await send(a, b, LAKH, "hold-1")
    assert.equal(res.status, 202)
    assert.equal(res.body.transaction.status, "HELD")
    assert.equal(res.body.transaction.holdReasons, undefined)
    assert.equal((await send(a, b, LAKH, "hold-1")).status, 202)
    assert.deepEqual(await balance(a).then(x => [x.balance, x.held, x.available]), [2 * LAKH, LAKH, LAKH])
    assert.equal((await send(a, b, LAKH + 1, "hold-2")).status, 422)
    assert.equal((await get(`/api/accounts/${b.id}/transactions`, b.token)).body.total, 0)

    const id = res.body.transaction._id
    assert.ok((await get("/api/transactions/held", admin())).body.transactions.some(t => t._id === id))
    assert.equal((await call(`/api/transactions/${id}/approve`, a.token)).status, 403)
    const results = await Promise.all([1, 2, 3].map(() => act(id, "approve")))
    assert.deepEqual(results.map(r => r.status), [200, 200, 200])
    assert.equal((await balance(b)).balance, LAKH)
    assert.equal(await ledgerModel.countDocuments({ transaction: id }), 2)
    assert.equal((await act(id, "reject")).status, 409)
})

test("a rejected transfer moves nothing and releases the money", async () => {
    const a = await funded(LAKH), b = await makeUser()
    const id = (await send(a, b, LAKH, "rej-1")).body.transaction._id
    assert.equal((await act(id, "reject")).status, 200)
    assert.equal((await balance(a)).available, LAKH)
    assert.equal(await ledgerModel.countDocuments({ transaction: id }), 0)
    assert.equal((await act(id, "approve")).status, 409)
})

test("approve and reject at the same time: only one wins", async () => {
    const a = await funded(LAKH), b = await makeUser()
    const id = (await send(a, b, LAKH, "both-1")).body.transaction._id
    const results = await Promise.all([act(id, "approve"), act(id, "reject")])
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    assert.equal((await report()).ok, true)
})

test("large first payments and rapid transfers are held", async () => {
    const a = await funded(LAKH), b = await makeUser()
    assert.equal((await send(a, b, 20_000_00, "new-1")).status, 202)
    const c = await funded(1000)
    for (let i = 0; i < 10; i++) assert.equal((await send(c, b, 1, `fast-${i}`)).status, 201)
    assert.equal((await send(c, b, 1, "fast-10")).status, 202)
    assert.deepEqual((await transactionModel.findOne({ idempotencyKey: "fast-10" })).holdReasons.toObject(),
        ["TOO_MANY_TRANSFERS"])
})

test("many payments into one account keep its chain intact", async () => {
    const receiver = await makeUser()
    const senders = await Promise.all(Array.from({ length: 8 }, () => funded(100)))
    const results = await Promise.all(senders.map((s, i) => send(s, receiver, 100, `many-${i}`)))
    assert.deepEqual(results.map(r => r.status), Array(8).fill(201))
    const result = await report()
    assert.equal(result.ok, true, String(result.problems))
    assert.equal(result.totalDebits, result.totalCredits)
})

test("reconciliation detects edits, deletions and insertions made directly in the database", async () => {
    await funded(300)
    assert.equal((await report()).ok, true)
    const raw = ledgerModel.collection
    const newest = () => raw.find().sort({ _id: -1 }).limit(2).toArray()
    const [credit, debit] = await newest()

    await raw.updateOne({ _id: credit._id }, { $set: { amount: 999999 } })
    let result = await report()
    assert.equal(result.ok, false)
    assert.equal(result.balanced, false)
    await raw.replaceOne({ _id: credit._id }, credit)
    assert.equal((await report()).ok, true)

    // removing both sides keeps the totals equal, the chain heads still give it away
    await raw.deleteMany({ _id: { $in: [credit._id, debit._id] } })
    result = await report()
    assert.equal(result.balanced, true)
    assert.equal(result.ok, false)
    await raw.insertMany([credit, debit])
    assert.equal((await report()).ok, true)

    await raw.insertOne({ account: credit.account, transaction: credit.transaction, type: "CREDIT", amount: 1 })
    assert.equal((await report()).ok, false)
})