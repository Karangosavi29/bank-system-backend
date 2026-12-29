require("dotenv").config()

const app=require("./src/app.js")
const connectTOdb=require("./src/config/db.js")

if (!process.env.LEDGER_SECRET) {
    console.log("LEDGER_SECRET is not set")
    process.exit(1)
}

connectTOdb()
app.listen(3000, ()=>{
    console.log("server is running on port 3000")
})