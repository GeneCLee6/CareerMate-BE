/**
 * Reads a whole number of zero or more from an environment variable. Unset,
 * blank or malformed values give the default, so a typo in a spending limit
 * cannot turn it off.
 */
function wholeNumber(value, fallback) {
    const text = (value ?? "").trim();
    return /^\d+$/.test(text) ? Number(text) : fallback;
}

module.exports = { wholeNumber };
