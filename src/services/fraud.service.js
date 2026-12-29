const transactionModel = require("../models/transaction.Model.js")

const setting = (name, fallback) => Number(process.env[name]) || fallback

// returns why a transfer should wait for review; an empty list lets it through
async function fraudReasons({ fromAccount, toAccount, amount }, session) {
    const reasons = []

    if (amount >= setting("FRAUD_LARGE_AMOUNT", 1_00_000_00)) {
        reasons.push("LARGE_AMOUNT")
    }

    const lastHour = await transactionModel
        .countDocuments({ fromAccount, createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) } })
        .session(session)
    if (lastHour >= setting("FRAUD_MAX_PER_HOUR", 10)) {
        reasons.push("TOO_MANY_TRANSFERS")
    }

    if (amount >= setting("FRAUD_NEW_PAYEE_AMOUNT", 20_000_00)) {
        const paidBefore = await transactionModel
            .exists({ fromAccount, toAccount, status: "COMPLETED" })
            .session(session)
        if (!paidBefore) reasons.push("LARGE_AMOUNT_TO_NEW_PAYEE")
    }

    return reasons
}

module.exports = { fraudReasons }