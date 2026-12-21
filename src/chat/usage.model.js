const mongoose = require("mongoose");

/**
 * One counter per UTC day and subject: `2026-12-21:user:<id>` or
 * `2026-12-21:all`.
 *
 * Kept apart from the messages on purpose. Counting stored messages would be
 * simpler, but a user can delete their chat history, and that would hand them
 * a fresh allowance.
 */
const chatUsageSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    /** MongoDB removes the counter once its day is well past. */
    expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model("ChatUsage", chatUsageSchema);
