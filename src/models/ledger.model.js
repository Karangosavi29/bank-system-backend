const mongoose =require("mongoose")

const ledgerSchema= new mongoose.Schema({
    account:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"account",
        required:[true, "ledger must be associated with account"],
        index:true,
        immutable:true
    },
    amount: {
        type:Number,
        required:[true,"Amount is required for creating a ledger entry" ],
        immutable:true,
        min:[1,"Amount must be at least 1 paisa"],
        validate:{ validator:Number.isSafeInteger, message:"Amount must be an integer number of paise" }
    },
    transaction: {
        type: mongoose.Schema.Types.ObjectId,
        ref:"transaction",
        required:[true ,"Ledger must be associated with a transaction"],
        index:true,
        immutable:true
    },
    type:{
        type:String,
        enum:{
            values:["CREDIT","DEBIT"],
            message:"Ledger type must be either CREDIT or DEBIT"
        },
        required:[true,"Ledger type is required"],
        immutable:true
    },
    // hash chain: position in the account's chain, previous entry's hash, own hash
    seq:{ type:Number, required:true, immutable:true },
    prevHash:{ type:String, required:true, immutable:true },
    hash:{ type:String, required:true, immutable:true }


})

// two entries can never take the same place in a chain
ledgerSchema.index({ account: 1, seq: 1 }, { unique: true, partialFilterExpression: { seq: { $exists: true } } })

function preventLedgerModification(){
    throw new Error("Ledger entries are immutable and cannot be modified or deleted once created")
}

ledgerSchema.pre('findOneAndUpdate', preventLedgerModification)
ledgerSchema.pre('updateOne', preventLedgerModification)
ledgerSchema.pre('deleteOne', preventLedgerModification)
ledgerSchema.pre('deleteOne', { document: true, query: false }, preventLedgerModification)
ledgerSchema.pre('replaceOne', preventLedgerModification)
ledgerSchema.pre('bulkWrite', preventLedgerModification)
ledgerSchema.pre('save', function () {
    if (!this.isNew) preventLedgerModification()
})
ledgerSchema.pre('deleteMany', preventLedgerModification)
ledgerSchema.pre('updateMany', preventLedgerModification)
ledgerSchema.pre('findOneAndDelete', preventLedgerModification)
ledgerSchema.pre('findOneAndReplace', preventLedgerModification)


const Ledger=mongoose.model("ledger", ledgerSchema);
module.exports=Ledger;