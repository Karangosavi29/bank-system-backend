const mongoose = require("mongoose")
const accountModel= require("../models/account.Model.js");
const ledgerModel= require("../models/ledger.model.js");
const transactionModel= require("../models/transaction.Model.js");
const { HttpError, isId } = require("../utils/http.js")


async function createAccountController(req,res){
    const account =await accountModel.create({
        user:req.user._id
    })

    res.status(201).json({
        account
    })
}

async function getUserAccountController(req,res) {
    const accounts =await accountModel.find ({user: req.user._id});

    res.status(200).json({
        accounts
    })
}

// someone else's account looks the same as a missing one
async function findOwnAccount(req) {
    const { accountId } = req.params
    const account = isId(accountId)
        && await accountModel.findOne({ _id: accountId, user: req.user._id })
    if (!account) {
        throw new HttpError(404, "Account not found")
    }
    return account
}

async function balances(account) {
    const [balance, held] = await Promise.all([account.getBalance(), account.getHeld()])
    return { balance, held, available: balance - held }
}

async function getBalanceController(req, res) {
    const account = await findOwnAccount(req)
    res.status(200).json({
        accountId: account._id,
        currency: account.currency,
        ...await balances(account),
    })
}

function positiveInt(value, fallback, name, max) {
    if (value === undefined) return fallback
    const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 0
    if (number < 1 || number > max) {
        throw new HttpError(400, `${name} must be a whole number from 1 to ${max}`)
    }
    return number
}

// GET /api/accounts/:accountId/transactions?page=1&limit=20, newest first
async function getHistoryController(req, res) {
    const account = await findOwnAccount(req)
    const page = positiveInt(req.query.page, 1, "page", 1_000_000)
    const limit = positiveInt(req.query.limit, 20, "limit", 100)
    // the receiver only sees money that actually moved
    const filter = { $or: [
        { fromAccount: account._id },
        { toAccount: account._id, status: { $in: ["COMPLETED", "REVERSED"] } },
    ] }

    const [total, rows] = await Promise.all([
        transactionModel.countDocuments(filter),
        transactionModel.find(filter)
            // internal fields, and the sender's idempotency key, stay private
            .select("-idempotencyKey -holdReasons -reviewedBy -__v")
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
    ])

    res.status(200).json({
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        transactions: rows.map(row => ({
            ...row,
            direction: row.fromAccount.equals(account._id) ? "DEBIT" : "CREDIT",
        })),
    })
}

// months follow Indian Standard Time, as the accounts are in INR
function monthRange(month) {
    const match = typeof month === "string" && /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(month)
    if (!match) {
        throw new HttpError(400, "month must look like 2026-12")
    }
    const year = Number(match[1]), index = Number(match[2]) - 1
    const istOffset = 5.5 * 60 * 60 * 1000
    // ledger entries have no date field; their _id records the second they were created
    const idAt = m => mongoose.Types.ObjectId.createFromTime((Date.UTC(year, m, 1) - istOffset) / 1000)
    return { start: idAt(index), end: idAt(index + 1) }
}

// GET /api/accounts/:accountId/statement?month=2026-12
async function getStatementController(req, res) {
    const account = await findOwnAccount(req)
    const { start, end } = monthRange(req.query.month)

    const openingBalance = await account.getBalance(null, start)
    // shortcut: returns the whole month at once, paginate if accounts get thousands of entries a month
    const rows = await ledgerModel
        .find({ account: account._id, _id: { $gte: start, $lt: end } })
        .sort({ _id: 1 })
        .populate("transaction", "fromAccount toAccount")

    let balance = openingBalance, totalCredits = 0, totalDebits = 0
    const entries = rows.map(row => {
        const credit = row.type === "CREDIT"
        if (credit) totalCredits += row.amount
        else totalDebits += row.amount
        balance += credit ? row.amount : -row.amount
        return {
            date: row._id.getTimestamp(),
            type: row.type,
            amount: row.amount,
            balanceAfter: balance,
            transactionId: row.transaction?._id,
            counterparty: credit ? row.transaction?.fromAccount : row.transaction?.toAccount,
        }
    })

    res.status(200).json({
        accountId: account._id,
        currency: account.currency,
        month: req.query.month,
        openingBalance,
        totalCredits,
        totalDebits,
        closingBalance: balance,
        entries,
    })
}

module.exports={
    createAccountController,
    getUserAccountController,
    getBalanceController,
    getHistoryController,
    getStatementController,
}