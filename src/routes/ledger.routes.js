const { Router } = require("express")
const { requireRole } = require("../middleware/auth.middleware.js")
const { getReconciliationController } = require("../controllers/ledger.controller.js")

const router = Router()

router.get("/reconciliation", requireRole("admin", "auditor"), getReconciliationController)

module.exports = router