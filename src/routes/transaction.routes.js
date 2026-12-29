const {Router} =require("express")
const { authMiddleware ,authSystemUserMiddleware} = require("../middleware/auth.middleware.js")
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

// review and corrections, system user only
transactionRoutes.get("/held",authSystemUserMiddleware,getHeldTransactions)
transactionRoutes.post("/:id/approve",authSystemUserMiddleware,approveTransaction)
transactionRoutes.post("/:id/reject",authSystemUserMiddleware,rejectTransaction)
transactionRoutes.post("/:id/reverse",authSystemUserMiddleware,reverseTransaction)

module.exports=transactionRoutes;