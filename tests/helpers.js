// Needs a MongoDB replica set: TEST_MONGO_URL="mongodb://127.0.0.1:27017/?replicaSet=rs0" npm test
const { before, after } = require("node:test")
const assert = require("node:assert/strict")
const mongoose = require("mongoose")

process.env.JWT_SECRET = "test-secret"
process.env.LEDGER_SECRET = "test-ledger-secret"
process.env.AUTH_RATE_LIMIT ||= "1000"
process.env.API_RATE_LIMIT ||= "1000"

// stand in for Gmail with a mailer that always fails
const mail = { sent: 0 }
const fail = async () => { mail.sent++; throw new Error("smtp down") }
const emailPath = require.resolve("../src/services/email.services.js")
require.cache[emailPath] = {
    id: emailPath, filename: emailPath, loaded: true,
    exports: { sendRegistrationEmail: fail, sendTransacionEmail: fail, sendFailedTransacionEmail: fail },
}

const app = require("../src/app.js")
const userModel = require("../src/models/user.Model.js")
const accountModel = require("../src/models/account.Model.js")
const ledgerModel = require("../src/models/ledger.model.js")
const transactionModel = require("../src/models/transaction.Model.js")

let server, base, system, n = 0

async function request(method, path, { token, body, headers } = {}) {
    const res = await fetch(base + path, {
        method,
        headers: {
            "content-type": "application/json",
            ...(token && { authorization: `Bearer ${token}` }),
            ...headers,
        },
        body: typeof body === "string" ? body : body && JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
}

const call = (path, token, body = {}) => request("POST", path, { token, body })
const get = (path, token) => request("GET", path, { token })

async function makeUser(extra) {
    const user = await userModel.create({ email: `u${++n}@test.com`, name: "T", password: "secret123", ...extra })
    const login = await call("/api/auth/login", "", { email: user.email, password: "secret123" })
    const account = await accountModel.create({ user: user._id })
    return { user, token: login.body.token, account, id: account.id }
}

async function funded(amount) {
    const u = await makeUser()
    const res = await call("/api/transactions/system/initial-funds", system.token,
        { toAccount: u.id, amount, idempotencyKey: `fund-${u.id}` })
    assert.equal(res.status, 201, res.body.message)
    return u
}

const send = (from, to, amount, idempotencyKey) =>
    call("/api/transactions", from.token, { fromAccount: from.id, toAccount: to.id, amount, idempotencyKey })

// each test file gets its own throwaway database
function useServer() {
    before(async () => {
        assert.ok(process.env.TEST_MONGO_URL, "set TEST_MONGO_URL to a replica set")
        await mongoose.connect(process.env.TEST_MONGO_URL, { dbName: `bank_test_${process.pid}_${Date.now()}` })
        await Promise.all(Object.values(mongoose.models).map(m => m.init()))
        server = app.listen(0)
        base = `http://127.0.0.1:${server.address().port}`
        system = await makeUser({ systemUser: true })
    })

    after(async () => {
        server.close()
        await mongoose.connection.dropDatabase()
        await mongoose.disconnect()
    })
}

module.exports = {
    useServer, request, call, get, makeUser, funded, send, mail,
    getSystem: () => system,
    userModel, accountModel, ledgerModel, transactionModel,
}