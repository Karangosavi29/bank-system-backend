const express =require("express")
const {userRegisterController, userLoginController, userLogoutController}=require("../controllers/auth.controller.js")
const {authMiddleware}=require("../middleware/auth.middleware.js")
const {authLimiter}=require("../middleware/rateLimit.middleware.js")

const router =express.Router()

//post /api/auth/register
router.post("/register",authLimiter,userRegisterController)

router.post("/login",authLimiter,userLoginController)

router.post("/logout",authMiddleware,userLogoutController)

module.exports=router