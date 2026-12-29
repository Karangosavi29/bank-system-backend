const { test } = require("node:test")
const assert = require("node:assert/strict")
const {
    useServer, request, call, get, makeUser, funded, send, getSystem, userModel,
} = require("./helpers.js")

useServer()

const LAKH = 1_00_000_00
const setRole = (by, u, role) => request("PATCH", `/api/users/${u.user._id}/role`, { token: by.token, body: { role } })
const withRole = async role => {
    const u = await makeUser()
    assert.equal((await setRole(getSystem(), u, role)).status, 200)
    return u
}

test("only the system user assigns roles, and registering cannot pick one", async () => {
    const admin = await withRole("admin"), other = await makeUser()
    assert.equal((await setRole(admin, other, "admin")).status, 403)
    assert.equal((await setRole(other, other, "admin")).status, 403)
    assert.equal((await setRole(getSystem(), other, "owner")).status, 400)
    await call("/api/auth/register", "", { email: "r@test.com", name: "R", password: "secret123", role: "admin" })
    assert.equal((await userModel.findOne({ email: "r@test.com" })).role, "customer")
})

test("auditors can look, admins can act, customers can do neither", async () => {
    const admin = await withRole("admin"), auditor = await withRole("auditor"), customer = await makeUser()
    const a = await funded(LAKH), b = await makeUser()
    const id = (await send(a, b, LAKH, "role-1")).body.transaction._id
    for (const path of ["/api/transactions/held", "/api/ledger/reconciliation"]) {
        assert.equal((await get(path, auditor.token)).status, 200, path)
        assert.equal((await get(path, admin.token)).status, 200, path)
        assert.equal((await get(path, customer.token)).status, 403, path)
    }
    for (const action of ["approve", "reject", "reverse"]) {
        assert.equal((await call(`/api/transactions/${id}/${action}`, auditor.token, { reason: "x" })).status, 403, action)
    }
    assert.equal((await call(`/api/transactions/${id}/approve`, admin.token)).status, 200)
})

test("an admin cannot review a transaction on their own account", async () => {
    const admin = await withRole("admin"), b = await makeUser()
    await call("/api/transactions/system/initial-funds", getSystem().token,
        { toAccount: admin.id, amount: LAKH, idempotencyKey: "own-fund" })
    const id = (await send(admin, b, LAKH, "own-1")).body.transaction._id
    for (const action of ["approve", "reject"]) {
        assert.equal((await call(`/api/transactions/${id}/${action}`, admin.token)).status, 403, action)
    }
})

test("beneficiaries are private, unique and usable for transfers", async () => {
    const a = await funded(1000), b = await makeUser(), c = await makeUser()
    const add = (who, accountId, nickname = "Ravi") => call("/api/beneficiaries", who.token, { accountId, nickname })
    const list = async who => (await get("/api/beneficiaries", who.token)).body.beneficiaries

    const saved = (await add(a, b.id)).body.beneficiary
    assert.equal(saved.accountId, b.id)
    assert.equal((await add(a, b.id)).status, 409)
    assert.equal((await add(a, a.id)).status, 400)
    assert.equal((await add(a, "a".repeat(24))).status, 404)
    assert.equal((await add(a, c.id, { $ne: null })).status, 400)
    assert.equal((await add(a, c.id, "x".repeat(51))).status, 400)
    assert.equal((await list(a)).length, 1)
    assert.equal((await list(c)).length, 0)

    const pay = (who, extra, key) => call("/api/transactions", who.token,
        { fromAccount: who.id, amount: 100, idempotencyKey: key, ...extra })
    assert.equal((await pay(a, { beneficiaryId: saved._id }, "ben-1")).status, 201)
    assert.equal((await pay(a, { beneficiaryId: saved._id }, "ben-1")).status, 200)
    assert.equal((await pay(a, { beneficiaryId: saved._id, toAccount: b.id }, "ben-2")).status, 400)
    assert.equal((await pay(c, { beneficiaryId: saved._id }, "ben-3")).status, 404)

    const remove = who => request("DELETE", `/api/beneficiaries/${saved._id}`, { token: who.token })
    assert.equal((await remove(c)).status, 404)
    assert.equal((await remove(a)).status, 200)
    assert.equal((await list(a)).length, 0)
})