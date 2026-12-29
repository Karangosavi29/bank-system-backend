const {Router} =require("express")
const { authMiddleware ,authSystemUserMiddleware, requireRole} = require("../middleware/auth.middleware.js")
const {
    createTransaction,
    createInitialFundTransaction,
    reverseTransaction,
    getHeldTransactions,
    approveTransaction,
    rejectTransaction,
} = require("../controllers/transaction.controller.js")

const transactionRoutes =Router()

/**
* -post/api/transactions
* -create a new transaction
*/
transactionRoutes.post("/",authMiddleware,createTransaction)

/**
 * - post/api/transaction/system/initial-funds
 * -create a initial fund transaction from system user
 */
transactionRoutes.post("/system/initial-funds",authSystemUserMiddleware,createInitialFundTransaction )

// review and corrections: auditors can look, only admins can act
transactionRoutes.get("/held",requireRole("admin","auditor"),getHeldTransactions)
transactionRoutes.post("/:id/approve",requireRole("admin"),approveTransaction)
transactionRoutes.post("/:id/reject",requireRole("admin"),rejectTransaction)
transactionRoutes.post("/:id/reverse",requireRole("admin"),reverseTransaction)

module.exports=transactionRoutes;