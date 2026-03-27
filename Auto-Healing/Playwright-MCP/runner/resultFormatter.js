function formatFailure(result, domData) {

    return {
        status: "FAILED",
        error: result.error,
        lastStep: result.failedStep,
        dom: domData?.html || null,
        screenshot: domData?.screenshot || null
    };
}

module.exports = { formatFailure };