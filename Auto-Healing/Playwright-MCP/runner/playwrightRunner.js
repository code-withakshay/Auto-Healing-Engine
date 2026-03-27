const { runScript } = require("./scriptExecutor");
const { extractDOM } = require("./domExtractor");
const { formatFailure } = require("./resultFormatter");

async function executeTest(payload) {

    const result = await runScript(payload);

    if (result.success)
        return { status: "SUCCESS", steps: result.steps };

    const dom = await extractDOM(result.page);

    return formatFailure(result, dom);
}

module.exports = { executeTest };