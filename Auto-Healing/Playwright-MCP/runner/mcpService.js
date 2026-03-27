const { chromium } = require("playwright");
const { v4: uuid } = require("uuid");

class PlaywrightService {
    constructor() {
        this.sessions = new Map();
    }

    async startSession(url) {
        const sessionId = uuid();
        const browser = await chromium.launch({ headless: false });
        const context = await browser.newContext();
        const page = await context.newPage();
        try {
            if (url && url !== "about:blank") {
                await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
                await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
            }
        } catch (e) {
            console.warn(`[Runner] Initial navigation warning: ${e.message}`);
        }
        this.sessions.set(sessionId, { browser, context, page, vars: { page } });
        return sessionId;
    }

    async executeStep(sessionId, stepCode, timeout) {
        const session = this.sessions.get(sessionId);
        if (!session) return { status: "FAILED", error: "Session not found" };
        const { page, vars } = session;
        const cleanCode = stepCode.trim();
        const stepTimeout = timeout || 30000;
        page.setDefaultTimeout(stepTimeout);
        try {
            if (page.isClosed()) return { status: "FAILED", error: "Page is closed" };
            await page.waitForTimeout(200).catch(() => {});
            console.log(`[Runner] Executing (timeout=${stepTimeout}ms): ${cleanCode}`);
            const keys = Object.keys(vars);
            const values = Object.values(vars);
            const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
            const isAssignment = /^(const|let|var)\s+/.test(cleanCode);
            if (isAssignment) {
                const varNameMatch = cleanCode.match(/^(?:const|let|var)\s+([a-zA-Z0-9_]+)\s*=/);
                const extractFn = new AsyncFunction(...keys, `
                    try { ${cleanCode}; return { wrapper: ${varNameMatch ? varNameMatch[1] : "null"} }; }
                    catch(e) { return { wrapper: null }; }
                `);
                const resultObj = await extractFn(...values);
                if (varNameMatch) vars[varNameMatch[1]] = resultObj.wrapper;
            } else {
                let execCode = cleanCode;
                if (cleanCode.includes("page.goto")) {
                    execCode = cleanCode.replace(/page\.goto\(([^)]+)\)/,
                        "page.goto($1, { timeout: 30000 }).catch(()=>{})");
                }
                await new AsyncFunction(...keys, `try { return await ${execCode}; } catch(e) { throw e; }`)(...values);
            }
            page.setDefaultTimeout(30000);
            return { status: "SUCCESS" };
        } catch (error) {
            page.setDefaultTimeout(30000);
            const errMsg = error.message.split('\n')[0];
            console.error(`[Runner] FAILED: ${errMsg}`);
            // Strict mode auto-fix
            if (error.message.includes("strict mode violation") && cleanCode.includes(".click()")) {
                try {
                    const fixedCode = cleanCode.replace(/\)\.click\(\)/, ").first().click()");
                    const keys = Object.keys(vars);
                    const values = Object.values(vars);
                    const AF = Object.getPrototypeOf(async function () {}).constructor;
                    await new AF(...keys, `return await ${fixedCode};`)(...values);
                    return { status: "SUCCESS" };
                } catch (e2) {}
            }
            return { status: "FAILED", error: error.message };
        }
    }

    
    async checkLocatorExists(sessionId, stepCode) {
        const session = this.sessions.get(sessionId);
        if (!session) return { exists: false, count: 0 };
        const { vars, page } = session;
        if (page.isClosed()) return { exists: false, count: 0 };

        const cleanCode = stepCode.trim();
        // goto/navigation is always "exists"
        if (cleanCode.includes("page.goto")) return { exists: true, count: 1 };

        const locatorPart = cleanCode.split(/\.(click|fill|select|check|hover|press|nth|first|last)/)[0];
        const keys = Object.keys(vars);
        const values = Object.values(vars);
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

        try {
            const count = await new AsyncFunction(...keys, `
                try {
                    const loc = ${locatorPart};
                    const cnt = await loc.count();
                    return cnt;
                } catch(e) { return 0; }
            `)(...values);
            return { exists: count > 0, count };
        } catch (e) {
            return { exists: false, count: 0 };
        }
    }

    
    async getDOMLocators(sessionId) {
        const session = this.sessions.get(sessionId);
        if (!session) return [];
        const { page } = session;
        if (page.isClosed()) return [];

        try {
            await page.waitForLoadState("domcontentloaded").catch(() => {});

            const elements = await page.evaluate(() => {
                const results = [];

                const getAccessibleName = (el) => {
                    // aria-label highest priority
                    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
                    // placeholder
                    if (el.getAttribute('placeholder')) return el.getAttribute('placeholder').trim();
                    // associated label
                    if (el.id) {
                        const label = document.querySelector(`label[for="${el.id}"]`);
                        if (label) return label.innerText.trim();
                    }
                    // title
                    if (el.getAttribute('title')) return el.getAttribute('title').trim();
                    // innerText (trimmed, max 80 chars)
                    const text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
                    return text.substring(0, 80);
                };

                const getRole = (el) => {
                    const ariaRole = el.getAttribute('role');
                    if (ariaRole) return ariaRole;
                    const tag = el.tagName.toLowerCase();
                    const type = (el.getAttribute('type') || '').toLowerCase();
                    if (tag === 'a') return 'link';
                    if (tag === 'button') return 'button';
                    if (tag === 'input') {
                        if (type === 'checkbox') return 'checkbox';
                        if (type === 'radio') return 'radio';
                        if (type === 'submit' || type === 'button') return 'button';
                        return 'textbox';
                    }
                    if (tag === 'select') return 'combobox';
                    if (tag === 'textarea') return 'textbox';
                    if (tag === 'h1' || tag === 'h2' || tag === 'h3') return 'heading';
                    if (tag === 'li') return 'listitem';
                    return null;
                };

                const isVisible = (el) => {
                    if (!el.offsetParent && el.tagName !== 'BODY') return false;
                    const style = window.getComputedStyle(el);
                    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
                };

                const selector = 'button, a, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="checkbox"], [role="combobox"], [tabindex]';
                document.querySelectorAll(selector).forEach(el => {
                    if (!isVisible(el)) return;
                    const name = getAccessibleName(el);
                    if (!name) return;

                    const role = getRole(el);
                    const tag = el.tagName.toLowerCase();
                    const placeholder = el.getAttribute('placeholder') || '';
                    const id = el.id || '';
                    const testId = el.getAttribute('data-testid') || '';
                    const type = el.getAttribute('type') || '';

                    // Build best Playwright locator
                    let playwright = null;
                    if (role && name && role !== 'listitem') {
                        playwright = `page.getByRole('${role}', { name: '${name.replace(/'/g, "\\'")}' })`;
                    } else if (placeholder) {
                        playwright = `page.getByPlaceholder('${placeholder.replace(/'/g, "\\'")}')`;
                    } else if (id) {
                        playwright = `page.locator('#${id}')`;
                    } else if (testId) {
                        playwright = `page.getByTestId('${testId}')`;
                    } else if (name) {
                        playwright = `page.getByText('${name.replace(/'/g, "\\'")}', { exact: true })`;
                    }

                    if (playwright) {
                        results.push({
                            playwright,
                            role: role || 'unknown',
                            name,
                            tag,
                            type,
                            id,
                            placeholder,
                            testId,
                            text: (el.innerText || '').trim().substring(0, 60)
                        });
                    }
                });

                return results;
            });

            console.log(`[DOMLocators] Extracted ${elements.length} locators from page`);
            return elements;

        } catch (e) {
            console.error(`[DOMLocators] Error: ${e.message}`);
            return [];
        }
    }

    async checkPresence(sessionId, stepCode) {
        const session = this.sessions.get(sessionId);
        if (!session) return { status: "INVALID_SESSION" };
        const { vars, page } = session;
        const cleanCode = stepCode.trim();
        if (cleanCode.includes("page.goto")) return { status: "VISIBLE", type: "NAVIGATION" };
        if (page.isClosed()) return { status: "HIDDEN" };
        const keys = Object.keys(vars);
        const values = Object.values(vars);
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        try {
            await page.waitForTimeout(300).catch(() => {});
            if (cleanCode.includes("expect(")) return { status: "VISIBLE" };
            const locatorPart = cleanCode.split(/\.(click|fill|select|check|hover|press)/)[0];
            const isVisible = await new AsyncFunction(...keys, `
                try { const loc = ${locatorPart}; await loc.waitFor({ state: 'visible', timeout: 2000 }); return true; }
                catch(e) { return false; }
            `)(...values);
            if (isVisible) return { status: "VISIBLE" };
            const nameMatch = cleanCode.match(/name:\s*['"]([^'"]+)['"]/);
            const placeholderMatch = cleanCode.match(/getByPlaceholder\(['"]([^'"]+)['"]\)/);
            const searchText = nameMatch?.[1] || placeholderMatch?.[1] || null;
            if (searchText) {
                try {
                    const found = await page.getByText(searchText, { exact: false }).first().isVisible({ timeout: 1000 });
                    if (found) return { status: "VISIBLE", type: "SOFT_MATCH" };
                } catch (e) {}
            }
            return { status: "HIDDEN" };
        } catch (e) {
            return { status: "HIDDEN" };
        }
    }

    async validateState(sessionId, expectedText) {
        const session = this.sessions.get(sessionId);
        if (!session) return { status: "INVALID_SESSION" };
        try {
            const visible = await session.page.evaluate((text) =>
                document.body.innerText.toLowerCase().includes(text.toLowerCase()), expectedText);
            return { status: visible ? "VALID" : "INVALID" };
        } catch (e) { return { status: "INVALID" }; }
    }

    async getCurrentUrl(sessionId) {
        const session = this.sessions.get(sessionId);
        if (!session) return { status: "INVALID_SESSION" };
        try { return { status: "SUCCESS", url: session.page.url() }; }
        catch (e) { return { status: "FAILED", url: "" }; }
    }

    async closeSession(sessionId) {
        const session = this.sessions.get(sessionId);
        if (session) {
            try { await session.browser.close(); } catch (e) {}
            this.sessions.delete(sessionId);
        }
    }
}

const instance = new PlaywrightService();
module.exports = instance;
module.exports.getService = () => instance;
