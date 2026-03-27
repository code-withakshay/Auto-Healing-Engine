const path = require("path");
const { v4: uuid } = require("uuid");

const SCREENSHOT_DIR = path.join(__dirname, "../temp/screenshots");

async function extractDOM(page) {

    if (!page)
        return null;

    const id = uuid();

    const screenshotPath = path.join(SCREENSHOT_DIR, id + ".png");
    await page.screenshot({ path: screenshotPath, fullPage: true });

    const dom = await page.content();

    return {
        html: dom,
        screenshot: screenshotPath
    };
}

module.exports = { extractDOM };