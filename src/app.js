const express =require("express")
const cookieParser =require("cookie-parser")
const {apiLimiter}=require("./middleware/rateLimit.middleware.js")
const {notFound, errorHandler}=require("./middleware/error.middleware.js")

const app=express()

// set TRUST_PROXY to the number of proxies in front, or every user shares one rate limit
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY))

app.use(apiLimiter)
app.use(express.json())
app.use(cookieParser())


//routes required
const authRouter=require("./routes/auth.routes.js")
const accountRouter=require("./routes/account.routes.js")
const transactionRoutes=require("./routes/transaction.routes.js")
//use Routes
app.use("/api/auth",authRouter)
app.use("/api/accounts",accountRouter)
app.use("/api/beneficiaries",require("./routes/beneficiary.routes.js"))
app.use("/api/users",require("./routes/user.routes.js"))
app.use("/api/transactions",transactionRoutes)
app.use("/api/ledger",require("./routes/ledger.routes.js"))

app.use(notFound)
app.use(errorHandler)

module.exports =app