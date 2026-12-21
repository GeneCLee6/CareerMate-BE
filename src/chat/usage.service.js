const ChatUsage = require("./usage.model");
const TooManyRequestsException = require("../exceptions/tooManyRequests.exception");
const config = require("../utils/config");
const logger = require("../utils/logger");

/**
 * Daily caps on AI messages. Anyone can sign up, and every message costs real
 * money, so there is one cap per account and one for the whole site: the
 * second covers someone who registers many accounts.
 */
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;
const DUPLICATE_KEY = 11000;

function keysFor(userId, now) {
    const day = now.toISOString().slice(0, 10);
    return { user: `${day}:user:${userId}`, all: `${day}:all` };
}

/**
 * Adds one to a counter unless it is already at `limit`; true if it was added.
 *
 * The check and the increment are one atomic operation, so parallel requests
 * cannot slip past the cap. A full counter does not match the filter, so the
 * upsert tries to insert a second document with the same _id and is refused as
 * a duplicate. Two first requests of the day can collide in the same way, which
 * is why a duplicate is retried once before it is read as "full".
 */
async function increment(key, limit, now) {
    if (limit < 1) return false;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            await ChatUsage.updateOne(
                { _id: key, count: { $lt: limit } },
                {
                    $inc: { count: 1 },
                    $setOnInsert: { expiresAt: new Date(now.getTime() + KEEP_MS) },
                },
                { upsert: true },
            );
            return true;
        } catch (error) {
            if (error.code !== DUPLICATE_KEY) throw error;
        }
    }
    return false;
}

function decrement(key) {
    return ChatUsage.updateOne({ _id: key, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

/**
 * Takes one message from today's allowance, or throws a 429 the user can read.
 * Returns a function that gives it back, for a turn that got no answer.
 */
async function reserveMessage(userId, now = new Date()) {
    const keys = keysFor(userId, now);

    if (!(await increment(keys.user, config.CHAT_DAILY_USER_LIMIT, now))) {
        throw new TooManyRequestsException(
            `You have used all ${config.CHAT_DAILY_USER_LIMIT} of today's messages. The limit resets at midnight UTC.`,
        );
    }

    if (!(await increment(keys.all, config.CHAT_DAILY_TOTAL_LIMIT, now))) {
        await decrement(keys.user);
        logger.warn("Site-wide daily chat limit reached", {
            limit: config.CHAT_DAILY_TOTAL_LIMIT,
        });
        throw new TooManyRequestsException(
            "The assistant has reached its daily limit for all users. It resets at midnight UTC.",
        );
    }

    return async function release() {
        await Promise.all([decrement(keys.user), decrement(keys.all)]);
    };
}

module.exports = { reserveMessage };
