/**
 * The daily caps, against an in-memory stand-in for the counter collection
 * that refuses a duplicate _id the way MongoDB does.
 */
const mockCounters = new Map();
const mockUpdateOne = jest.fn();

jest.mock("./usage.model", () => ({ updateOne: (...args) => mockUpdateOne(...args) }));
jest.mock("../utils/config", () => ({
    CHAT_DAILY_USER_LIMIT: 2,
    CHAT_DAILY_TOTAL_LIMIT: 3,
}));
jest.mock("../utils/logger", () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const { reserveMessage } = require("./usage.service");

const NOW = new Date("2026-12-21T10:00:00Z");
const duplicate = () => Object.assign(new Error("E11000 duplicate key"), { code: 11000 });

async function updateOne(filter, update, options = {}) {
    const count = mockCounters.get(filter._id);
    const matches =
        count !== undefined &&
        (filter.count.$lt === undefined || count < filter.count.$lt) &&
        (filter.count.$gt === undefined || count > filter.count.$gt);
    if (matches) {
        mockCounters.set(filter._id, count + update.$inc.count);
    } else if (options.upsert) {
        if (count !== undefined) throw duplicate();
        mockCounters.set(filter._id, update.$inc.count);
    }
}

beforeEach(() => {
    mockCounters.clear();
    mockUpdateOne.mockReset().mockImplementation(updateOne);
});

describe("reserveMessage", () => {
    it("allows messages up to the user's limit, then answers 429", async () => {
        await reserveMessage("a", NOW);
        await reserveMessage("a", NOW);

        await expect(reserveMessage("a", NOW)).rejects.toMatchObject({
            status: 429,
            message: expect.stringContaining("all 2 of today's messages"),
        });
        expect(mockCounters.get("2026-12-21:all")).toBe(2);
    });

    it("stops everyone at the site-wide limit without charging the user", async () => {
        await reserveMessage("a", NOW);
        await reserveMessage("a", NOW);
        await reserveMessage("b", NOW);

        await expect(reserveMessage("c", NOW)).rejects.toMatchObject({
            status: 429,
            message: expect.stringContaining("all users"),
        });
        expect(mockCounters.get("2026-12-21:user:c")).toBe(0);
    });

    it("starts again the next UTC day", async () => {
        await reserveMessage("a", NOW);
        await reserveMessage("a", NOW);

        await expect(
            reserveMessage("a", new Date("2026-12-22T00:00:00Z")),
        ).resolves.toBeInstanceOf(Function);
    });

    it("gives a message back on release", async () => {
        const release = await reserveMessage("a", NOW);
        await release();

        expect(mockCounters.get("2026-12-21:user:a")).toBe(0);
        expect(mockCounters.get("2026-12-21:all")).toBe(0);
    });

    it("retries when two first requests of the day collide", async () => {
        mockUpdateOne.mockImplementationOnce(async (filter) => {
            mockCounters.set(filter._id, 1);
            throw duplicate();
        });

        await reserveMessage("a", NOW);
        expect(mockCounters.get("2026-12-21:user:a")).toBe(2);
    });

    it("does not hide a database failure", async () => {
        mockUpdateOne.mockRejectedValueOnce(new Error("connection lost"));
        await expect(reserveMessage("a", NOW)).rejects.toThrow("connection lost");
    });
});
