const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { v4: uuid } = require("uuid");

const SCRIPT_DIR = path.join(__dirname, "../temp/scripts");

async function runScript(payload) {

    const id = uuid();
    const scriptPath = path.join(SCRIPT_DIR, id + ".js");

    fs.writeFileSync(scriptPath, payload.script);

    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    let steps = [];

    page.on("console", msg => {
        if (msg.text().startsWith("STEP:"))
            steps.push(msg.text());
    });

    try {

        await page.goto(payload.url, { waitUntil: "load" });

        global.page = page;

        await require(scriptPath);

        await browser.close();

        return { success: true, steps };

    } catch (err) {

        return {
            success: false,
            error: err.message,
            page,
            steps,
            failedStep: steps[steps.length - 1] || "UNKNOWN"
        };
    }
}

module.exports = { runScript };