const { wholeNumber } = require("./wholeNumber");

describe("wholeNumber", () => {
    it.each([
        ["5", 5],
        [" 12 ", 12],
        ["0", 0],
        [undefined, 20],
        ["", 20],
        ["-1", 20],
        ["2.5", 20],
        ["unlimited", 20],
    ])("reads %p as %p", (value, expected) => {
        expect(wholeNumber(value, 20)).toBe(expected);
    });
});
