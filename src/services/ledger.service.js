const crypto = require("crypto")
const mongoose = require("mongoose")
const accountModel = require("../models/account.Model.js")
const ledgerModel = require("../models/ledger.model.js")
const transactionModel = require("../models/transaction.Model.js")

const GENESIS = "GENESIS"

// HMAC rather than a plain hash: database access alone is not enough to forge a chain
function entryHash({ _id, account, seq, type, amount, transaction, prevHash }) {
    if (!process.env.LEDGER_SECRET) throw new Error("LEDGER_SECRET is not set")
    return crypto.createHmac("sha256", process.env.LEDGER_SECRET)
        .update(JSON.stringify([String(_id), String(account), seq, type, amount, String(transaction), prevHash]))
        .digest("hex")
}

// The only way money moves. Each account has its own chain, with the head kept on the account.
// Must run inside a transaction: two writers on one head conflict and one of them retries.
async function appendEntries(transaction, session) {
    const { fromAccount, toAccount, amount } = transaction
    for (const [account, type] of [[fromAccount, "DEBIT"], [toAccount, "CREDIT"]]) {
        const head = await accountModel.findById(account).select("+ledgerSeq +ledgerHash").session(session)
        const entry = {
            _id: new mongoose.Types.ObjectId(),
            account, amount, type,
            transaction: transaction._id,
            seq: head.ledgerSeq + 1,
            prevHash: head.ledgerHash || GENESIS,
        }
        entry.hash = entryHash(entry)
        await ledgerModel.create([entry], { session })
        await accountModel.updateOne({ _id: account }, { ledgerSeq: entry.seq, ledgerHash: entry.hash }, { session })
    }
}

// Checks totals, every hash chain, and that entries agree with their transactions.
// shortcut: one snapshot transaction over the whole ledger (MongoDB stops it after 60s),
// run it as a background job with checkpoints once the ledger is large
async function reconcile(session) {
    const problems = []
    const totals = { DEBIT: 0, CREDIT: 0 }
    const chains = new Map()
    const legs = new Map()
    let entriesChecked = 0

    const entries = ledgerModel.find().sort({ account: 1, seq: 1 }).session(session).lean().cursor()
    for await (const entry of entries) {
        entriesChecked++
        totals[entry.type] += entry.amount

        const account = String(entry.account)
        const previous = chains.get(account) ?? { seq: 0, hash: GENESIS }
        if (entry.seq !== previous.seq + 1 || entry.prevHash !== previous.hash) {
            problems.push(`entry ${entry._id}: does not follow the previous entry`)
        }
        if (entry.hash !== entryHash(entry)) {
            problems.push(`entry ${entry._id}: contents do not match its hash`)
        }
        chains.set(account, { seq: entry.seq, hash: entry.hash })

        const id = String(entry.transaction)
        legs.set(id, [...(legs.get(id) ?? []), `${entry.type}:${account}:${entry.amount}`])
    }

    const accounts = accountModel.find().select("+ledgerSeq +ledgerHash").session(session).lean().cursor()
    for await (const account of accounts) {
        const id = String(account._id)
        const last = chains.get(id) ?? { seq: 0, hash: GENESIS }
        if ((account.ledgerSeq ?? 0) !== last.seq || (account.ledgerHash || GENESIS) !== last.hash) {
            problems.push(`account ${id}: newest entry does not match the chain head`)
        }
        chains.delete(id)
    }
    for (const id of chains.keys()) problems.push(`account ${id}: has entries but does not exist`)

    for await (const t of transactionModel.find().session(session).lean().cursor()) {
        const id = String(t._id)
        const moved = t.status === "COMPLETED" || t.status === "REVERSED"
        const expected = moved ? [`CREDIT:${t.toAccount}:${t.amount}`, `DEBIT:${t.fromAccount}:${t.amount}`] : []
        if (String((legs.get(id) ?? []).sort()) !== String(expected)) {
            problems.push(`transaction ${id}: ledger entries do not match it`)
        }
        legs.delete(id)
    }
    for (const id of legs.keys()) problems.push(`transaction ${id}: has entries but does not exist`)

    const balanced = totals.DEBIT === totals.CREDIT
    return {
        ok: balanced && problems.length === 0,
        balanced,
        totalDebits: totals.DEBIT,
        totalCredits: totals.CREDIT,
        entriesChecked,
        problemCount: problems.length,
        problems: problems.slice(0, 100),
    }
}

module.exports = { appendEntries, reconcile }