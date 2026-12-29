const { Router } = require("express")
const { authSystemUserMiddleware } = require("../middleware/auth.middleware.js")
const { getReconciliationController } = require("../controllers/ledger.controller.js")

const router = Router()

router.get("/reconciliation", authSystemUserMiddleware, getReconciliationController)

module.exports = router
