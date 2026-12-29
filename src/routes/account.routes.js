const express=require("express")
const {authMiddleware}=require("../middleware/auth.middleware.js")
const {
    createAccountController,
    getUserAccountController,
    getBalanceController,
    getHistoryController,
    getStatementController,
} = require("../controllers/account.controller.js")


const router =express.Router()

/* 
-post /api/accounts
-create a new account 
-protected route

 */
router.post("/",authMiddleware,createAccountController)


/**
 * -Get /api/accounts
 * get all accounts of the logged in user 
 * protected api
 */

router.get("/",authMiddleware,getUserAccountController)

router.get("/:accountId/balance",authMiddleware,getBalanceController)
router.get("/:accountId/transactions",authMiddleware,getHistoryController)
router.get("/:accountId/statement",authMiddleware,getStatementController)

module.exports= router