const transactionModel=require("../models/transaction.Model.js")
const userModel=require("../models/user.Model.js")
const emailService =require("../services/email.services.js")
const accountModel =require("../models/account.Model.js")
const beneficiaryModel =require("../models/beneficiary.model.js")
const mongoose = require("mongoose");
const { appendEntries } = require("../services/ledger.service.js")
const { fraudReasons } = require("../services/fraud.service.js")
const { HttpError, isId } = require("../utils/http.js")
/* 
    create a new transaction
    the transaction flow :
    1.validate request
    2.validate idepotency key
    3.check account status
    4.derive available balance from ledger (minus held transfers)
    5.fraud rules: a suspicious transfer is saved as HELD and stops here
    6.create a transaction (pending)
    7.create debit and credit ledger entries
    8.mark transaction as completed
    9.commit mongodb session
    10.send email notification 

 */

// typeof checks also stop query operators such as {"$ne": null} reaching MongoDB
function validateTransfer({ toAccount, amount, idempotencyKey }) {
    if (!isId(toAccount)) {
        throw new HttpError(400, "toAccount must be a valid account id")
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new HttpError(400, "amount must be a positive integer in paise")
    }
    if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 128) {
        throw new HttpError(400, "idempotencyKey must be a string of 1 to 128 characters")
    }
    if (idempotencyKey.startsWith("reversal:")) {
        throw new HttpError(400, "idempotencyKey must not start with reversal:")
    }
}

// commits, rolls back on any throw, and retries write conflicts
async function inTransaction(work) {
    const session = await mongoose.startSession()
    try {
        return await session.withTransaction(() => work(session))
    } finally {
        await session.endSession()
    }
}

// Writing to the source account makes two transfers from it conflict, so the second
// one retries and sees what the first one spent or reserved
const lockAccount = (id, session) => accountModel.findOneAndUpdate(
    { _id: id },
    { $inc: { txnSeq: 1 } },
    { session, returnDocument: "after" }
)

async function availableBalance(account, session) {
    return await account.getBalance(session) - await account.getHeld(session)
}

function replay(existing, { fromAccount, toAccount, amount }) {
    const sameRequest = existing.fromAccount.equals(fromAccount)
        && existing.toAccount.equals(toAccount)
        && existing.amount === amount
    if (!sameRequest) {
        throw new HttpError(409, "idempotencyKey was already used for a different transaction")
    }
    return { transaction: existing, replayed: true }
}

// screen is true for customer transfers: balance check and fraud rules
async function postTransfer(transfer, { screen }) {
    const { fromAccount, toAccount, amount, idempotencyKey } = transfer
    if (fromAccount.equals(toAccount)) {
        throw new HttpError(400, "fromAccount and toAccount must be different")
    }

    try {
        return await inTransaction(async session => {
            const from = await lockAccount(fromAccount, session)

            const existing = await transactionModel.findOne({ idempotencyKey }).session(session)
            if (existing) return replay(existing, transfer)

            const to = await accountModel.findById(toAccount).session(session)
            if (!from || !to) {
                throw new HttpError(404, "Account not found")
            }
            if (from.status !== "Active" || to.status !== "Active") {
                throw new HttpError(422, "Both accounts must be Active")
            }
            if (from.currency !== to.currency) {
                throw new HttpError(422, "Both accounts must use the same currency")
            }
            if (screen && await availableBalance(from, session) < amount) {
                throw new HttpError(422, "Insufficient balance")
            }
            const holdReasons = screen ? await fraudReasons(transfer, session) : []

            const transaction = new transactionModel({
                fromAccount, toAccount, amount, idempotencyKey,
                status: holdReasons.length ? "HELD" : "PENDING",
                holdReasons,
            })
            await transaction.save({ session })

            if (!holdReasons.length) {
                await appendEntries(transaction, session)
                transaction.status = "COMPLETED"
                await transaction.save({ session })
            }

            return { transaction, replayed: false }
        })
    } catch (error) {
        // the same key was committed by a request from another source account
        if (error.code === 11000) {
            const existing = await transactionModel.findOne({ idempotencyKey })
            if (existing) return replay(existing, transfer)
        }
        throw error
    }
}

function sendResult(res, { transaction, replayed }, message) {
    // customers are not told which fraud rule fired or who reviewed it
    const { holdReasons, reviewedBy, ...visible } = transaction.toObject()
    let status = replayed ? 200 : 201
    if (visible.status === "HELD") {
        status = 202
        message = "Transaction held for review"
    } else if (visible.status === "FAILED") {
        message = "Transaction was rejected"
    } else if (replayed) {
        message = "Transaction already processed"
    }
    return res.status(status).json({ message, transaction: visible })
}

// mail is sent after commit and not awaited, so mail problems cannot fail a transfer
async function notify(send, transaction, user) {
    try {
        if (!user) {
            const account = await accountModel.findById(transaction.fromAccount)
            user = await userModel.findById(account?.user)
        }
        if (user) await emailService[send](user.email, user.name, transaction.amount, transaction.toAccount)
    } catch (err) {
        console.error("transaction email failed:", err.message)
    }
}

async function createTransaction(req,res){
    const {fromAccount ,beneficiaryId,amount ,idempotencyKey} = req.body ?? {};
    let {toAccount} = req.body ?? {};

    // a saved beneficiary can stand in for the account id
    if (beneficiaryId !== undefined) {
        if (toAccount !== undefined) {
            throw new HttpError(400, "Send toAccount or beneficiaryId, not both")
        }
        const saved = isId(beneficiaryId)
            && await beneficiaryModel.findOne({ _id: beneficiaryId, user: req.user._id })
        if (!saved) {
            throw new HttpError(404, "Beneficiary not found")
        }
        toAccount = String(saved.account)
    }

    validateTransfer({ toAccount, amount, idempotencyKey })
    if (!isId(fromAccount)) {
        throw new HttpError(400, "fromAccount must be a valid account id")
    }

    const ownAccount = await accountModel.findOne({ _id: fromAccount, user: req.user._id })
    if (!ownAccount) {
        throw new HttpError(404, "fromAccount not found")
    }

    const result = await postTransfer({
        fromAccount: ownAccount._id,
        toAccount: new mongoose.Types.ObjectId(toAccount),
        amount,
        idempotencyKey
    }, { screen: true })

    if (!result.replayed && result.transaction.status === "COMPLETED") {
        notify("sendTransacionEmail", result.transaction, req.user)
    }

    return sendResult(res, result, "Transaction completed successfully")
}

async function createInitialFundTransaction(req, res) {
    const { toAccount, amount, idempotencyKey } = req.body ?? {}

    validateTransfer({ toAccount, amount, idempotencyKey })

    const systemAccount = await accountModel
        .findOne({ user: req.user._id, status: "Active" })
        .sort({ createdAt: 1 })
    if (!systemAccount) {
        throw new HttpError(400, "System user account not found")
    }

    // not screened: the system account is where money enters, so it goes negative
    const result = await postTransfer({
        fromAccount: systemAccount._id,
        toAccount: new mongoose.Types.ObjectId(toAccount),
        amount,
        idempotencyKey
    }, { screen: false })

    return sendResult(res, result, "Initial funds transaction completed successfully")
}

// an admin must not decide on money moving into or out of their own account
async function blockOwnTransaction(user, transaction, session) {
    if (user.systemUser) return
    const own = await accountModel
        .exists({ _id: { $in: [transaction.fromAccount, transaction.toAccount] }, user: user._id })
        .session(session ?? null)
    if (own) {
        throw new HttpError(403, "You cannot review a transaction on your own account")
    }
}

async function findTransaction(id, session) {
    const transaction = isId(id) && await transactionModel.findById(id).session(session)
    if (!transaction) {
        throw new HttpError(404, "Transaction not found")
    }
    return transaction
}

// POST /api/transactions/:id/reverse  (system user)
async function reverseTransaction(req, res) {
    const reason = req.body?.reason
    if (typeof reason !== "string" || !reason.trim() || reason.length > 200) {
        throw new HttpError(400, "reason must be a string of 1 to 200 characters")
    }

    const result = await inTransaction(async session => {
        const original = await findTransaction(req.params.id, session)
        await blockOwnTransaction(req.user, original, session)
        if (original.reversalOf) {
            throw new HttpError(409, "A reversal cannot be reversed")
        }
        if (original.status === "REVERSED") {
            const existing = await transactionModel.findOne({ reversalOf: original._id }).session(session)
            return { transaction: existing, replayed: true }
        }
        if (original.status !== "COMPLETED") {
            throw new HttpError(409, "Only a completed transaction can be reversed")
        }

        const payer = await lockAccount(original.toAccount, session)
        const payee = await accountModel.findById(original.fromAccount).session(session)
        // frozen accounts can still be corrected, closed ones cannot
        if (!payer || !payee || payer.status === "Closed" || payee.status === "Closed") {
            throw new HttpError(422, "Cannot reverse: an account is closed or missing")
        }
        const isSystem = await userModel.exists({ _id: payer.user, systemUser: true }).session(session)
        if (!isSystem && await availableBalance(payer, session) < original.amount) {
            throw new HttpError(422, "Cannot reverse: the receiver no longer has the funds")
        }

        const transaction = new transactionModel({
            fromAccount: original.toAccount,
            toAccount: original.fromAccount,
            amount: original.amount,
            idempotencyKey: `reversal:${original._id}`,
            reversalOf: original._id,
            reason,
            reviewedBy: req.user._id,
            status: "COMPLETED",
        })
        await transaction.save({ session })
        await appendEntries(transaction, session)

        // only the transaction's status changes, the original ledger entries stay as they were
        original.status = "REVERSED"
        await original.save({ session })

        return { transaction, replayed: false }
    })

    return sendResult(res, result, "Transaction reversed")
}

// GET /api/transactions/held  (system user), oldest first
async function getHeldTransactions(req, res) {
    const transactions = await transactionModel.find({ status: "HELD" }).sort({ createdAt: 1 }).limit(100)
    res.status(200).json({ transactions })
}

// POST /api/transactions/:id/approve  (system user)
async function approveTransaction(req, res) {
    const result = await inTransaction(async session => {
        const transaction = await findTransaction(req.params.id, session)
        await blockOwnTransaction(req.user, transaction, session)
        if (transaction.status === "COMPLETED" && transaction.reviewedBy) {
            return { transaction, replayed: true }
        }
        if (transaction.status !== "HELD") {
            throw new HttpError(409, "Transaction is not held")
        }

        const from = await lockAccount(transaction.fromAccount, session)
        const to = await accountModel.findById(transaction.toAccount).session(session)
        if (from?.status !== "Active" || to?.status !== "Active") {
            throw new HttpError(422, "Both accounts must be Active")
        }
        if (await from.getBalance(session) < transaction.amount) {
            throw new HttpError(422, "Insufficient balance")
        }

        await appendEntries(transaction, session)
        transaction.status = "COMPLETED"
        transaction.reviewedBy = req.user._id
        await transaction.save({ session })

        return { transaction, replayed: false }
    })

    if (!result.replayed) notify("sendTransacionEmail", result.transaction)

    res.status(200).json({ message: "Transaction approved", transaction: result.transaction })
}

// POST /api/transactions/:id/reject  (system user)
async function rejectTransaction(req, res) {
    const current = await findTransaction(req.params.id)
    await blockOwnTransaction(req.user, current)

    // the status filter means a concurrent approve and reject cannot both win
    const rejected = await transactionModel.findOneAndUpdate(
        { _id: current._id, status: "HELD" },
        { status: "FAILED", reviewedBy: req.user._id },
        { returnDocument: "after" }
    )
    if (!rejected) {
        throw new HttpError(409, "Transaction is not held")
    }

    notify("sendFailedTransacionEmail", rejected)
    res.status(200).json({ message: "Transaction rejected", transaction: rejected })
}

module.exports={
    createTransaction,
    createInitialFundTransaction ,
    reverseTransaction,
    getHeldTransactions,
    approveTransaction,
    rejectTransaction,
}