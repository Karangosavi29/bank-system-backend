const mongoose = require("mongoose")
const { reconcile } = require("../services/ledger.service.js")

// GET /api/ledger/reconciliation  (system user)
async function getReconciliationController(req, res) {
    const session = await mongoose.startSession()
    try {
        // snapshot reads, so transfers running meanwhile cannot cause false alarms
        const report = await session.withTransaction(
            () => reconcile(session),
            { readConcern: { level: "snapshot" } }
        )
        res.status(200).json(report)
    } finally {
        await session.endSession()
    }
}

module.exports = { getReconciliationController }