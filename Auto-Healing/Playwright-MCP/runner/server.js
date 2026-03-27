const express = require("express");
const bodyParser = require("body-parser");
const mcpService = require("./mcpService");

const app = express();
app.use(bodyParser.json({ limit: "50mb" }));

app.use("/inspectStep", require("./routes/inspect"));

app.post("/startSession", async (req, res) => {
    try {
        const { url } = req.body;
        const sessionId = await mcpService.startSession(url);
        res.json({ sessionId, status: "SUCCESS" });
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

app.post("/executeStep", async (req, res) => {
    try {
        const { sessionId, step, timeout } = req.body;
        const result = await mcpService.executeStep(sessionId, step, timeout);
        res.json(result);
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

app.post("/closeSession", async (req, res) => {
    try {
        const { sessionId } = req.body;
        await mcpService.closeSession(sessionId);
        res.json({ status: "SUCCESS" });
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

app.post("/validateState", async (req, res) => {
    try {
        const { sessionId, expectedText } = req.body;
        const result = await mcpService.validateState(sessionId, expectedText);
        res.json(result);
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

app.post("/healStep", async (req, res) => {
    res.status(501).json({ status: "ERROR", message: "Healing logic handled by Spring backend." });
});

app.post("/checkPresence", async (req, res) => {
    try {
        const { sessionId, step } = req.body;
        const result = await mcpService.checkPresence(sessionId, step);
        res.json(result);
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

app.post("/getCurrentUrl", async (req, res) => {
    try {
        const { sessionId } = req.body;
        const session = mcpService.sessions.get(sessionId);
        if (!session) return res.status(404).json({ status: "ERROR", message: "Session not found" });
        res.json({ url: session.page.url(), status: "SUCCESS" });
    } catch (e) {
        res.status(500).json({ status: "ERROR", message: e.message });
    }
});

// NEW: Check if locator exists in DOM
app.post("/checkLocatorExists", async (req, res) => {
    try {
        const { sessionId, step } = req.body;
        const result = await mcpService.checkLocatorExists(sessionId, step);
        res.json(result);
    } catch (e) {
        res.status(500).json({ exists: false, count: 0, error: e.message });
    }
});

// NEW: Get all DOM locators from current page
app.post("/getDOMLocators", async (req, res) => {
    try {
        const { sessionId } = req.body;
        const locators = await mcpService.getDOMLocators(sessionId);
        res.json({ locators, status: "SUCCESS" });
    } catch (e) {
        res.status(500).json({ locators: [], status: "ERROR", error: e.message });
    }
});

app.get("/status", (req, res) => {
    res.json({ status: "OK", uptime: process.uptime() });
});

const PORT = 3001;
app.listen(PORT, () =>
    console.log(`Playwright MCP running at http://localhost:${PORT}`)
);
