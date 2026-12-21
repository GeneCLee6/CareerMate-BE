const request = require("supertest");
const app = require("./app");

describe("GET /health", () => {
    it("can be read by the frontend, which polls it while the server wakes", async () => {
        const res = await request(app).get("/health").set("Origin", "http://localhost:3000");

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
        expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    });

    it("does not name an origin that is not allowed", async () => {
        const res = await request(app).get("/health").set("Origin", "https://example.com");

        expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });
});
