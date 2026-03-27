const express = require('express');
const router = express.Router();
const { getService } = require('../mcpService');

router.post('/', async (req, res) => {
    const { sessionId, step } = req.body;
    const service = getService();

    if (!service || !service.sessions.has(sessionId)) {
        return res.status(404).json({ error: 'Session not found' });
    }

    const { page } = service.sessions.get(sessionId);

    // 1. Precise Name & Role Extraction Logic
    let brokenName = "Element";
    let targetRole = "text";

    // Cascade extraction: Try most specific first
    if (step.includes("getByRole")) {
        const roleMatch = step.match(/getByRole\(['"]([^'"]+)['"]/);
        const nameMatch = step.match(/name:\s*['"]([^'"]+)['"]/);
        if (roleMatch) targetRole = roleMatch[1];
        if (nameMatch) brokenName = nameMatch[1];
    } else if (step.includes("getByText")) {
        const match = step.match(/getByText\(['"]([^'"]+)['"]/);
        if (match) brokenName = match[1];
    } else if (step.includes("getByLabel")) {
        const match = step.match(/getByLabel\(['"]([^'"]+)['"]/);
        if (match) brokenName = match[1];
    } else if (step.includes("getByPlaceholder")) {
        const match = step.match(/getByPlaceholder\(['"]([^'"]+)['"]/);
        if (match) {
            brokenName = match[1];
            targetRole = "textbox";
        }
    } else if (step.includes("hasText:")) {
        const match = step.match(/hasText:\s*['"]([^'"]+)['"]/);
        if (match) brokenName = match[1];
    } else if (step.includes("locator(")) {
        // Fallback for CSS locators as plain 'Element' or simple extraction
        const match = step.match(/locator\(['"]([^'"]+)['"]/);
        if (match) brokenName = match[1].replace(/[.#]/g, ' ').trim();
    } else if (step.includes("expect(")) {
        // Handle assertion steps if they fail
        const match = step.match(/expect\((.+?)\)/);
        if (match) brokenName = match[1].substring(0, 50);
    }

    // Double check: if name is still weird, clean it
    brokenName = brokenName
        .replace(/await\s+page\./g, '')
        .replace(/\.click\(\);/g, '')
        .trim();

    console.log(`[Inspector v8] Searching: "${brokenName}" | Role: "${targetRole}"`);

    try {

        // ========== SYNONYM MAP (Semantic Awareness) ==========
        const SYNONYM_GROUPS = [
            ['find', 'search', 'look up', 'lookup', 'filter'],
            ['login', 'log in', 'sign in', 'signin', 'sign-in'],
            ['logout', 'log out', 'sign out', 'signout', 'sign-out'],
            ['register', 'sign up', 'signup', 'sign-up', 'create account'],
            ['delete', 'remove', 'trash', 'erase'],
            ['edit', 'modify', 'update', 'change'],
            ['save', 'submit', 'apply', 'confirm'],
            ['cancel', 'close', 'dismiss', 'discard', 'near', 'shutdown', 'shoutdown', 'shut down'],
            ['add', 'create', 'new', 'insert'],
            ['view', 'show', 'display', 'see', 'open'],
            ['hide', 'collapse', 'minimize'],
            ['expand', 'maximize', 'show more'],
            ['next', 'continue', 'proceed', 'forward'],
            ['back', 'previous', 'return', 'go back'],
            ['reset', 'restart', 'clear', 'undo'],
            ['download', 'export', 'save as'],
            ['upload', 'import', 'attach'],
            ['refresh', 'reload', 'sync'],
            ['settings', 'preferences', 'configuration', 'config', 'options'],
            ['profile', 'account', 'my account', 'my profile'],
            ['home', 'dashboard', 'main', 'overview'],
            ['help', 'support', 'faq', 'info', 'about'],
            ['send', 'post', 'publish', 'share'],
            ['select', 'choose', 'pick'],
            ['approve', 'accept', 'confirm', 'ok', 'yes'],
            ['reject', 'deny', 'decline', 'no'],
            ['user', 'admin', 'member', 'employee'],
        ];

        const synonymLookup = new Map();
        SYNONYM_GROUPS.forEach((group, idx) => {
            group.forEach(word => synonymLookup.set(word.toLowerCase(), idx));
        });

        const areSynonyms = (a, b) => {
            const la = a.toLowerCase().trim();
            const lb = b.toLowerCase().trim();
            const ga = synonymLookup.get(la);
            const gb = synonymLookup.get(lb);
            if (ga !== undefined && ga === gb) return true;
            // Multi-word check
            const wordsA = la.split(/\s+/);
            const wordsB = lb.split(/\s+/);
            for (const wa of wordsA) {
                for (const wb of wordsB) {
                    const gwa = synonymLookup.get(wa);
                    const gwb = synonymLookup.get(wb);
                    if (gwa !== undefined && gwa === gwb) return true;
                }
            }
            return false;
        };
        // ======================================================

        // ========== SIMILARITY (Levenshtein + Length Normalization) ==========
        const similarity = (s1, s2) => {
            const a = s1.toLowerCase().trim();
            const b = s2.toLowerCase().trim();
            if (a === b) return 1.0;
            if (a.includes(b) || b.includes(a)) return 0.9;

            let longer = a.length > b.length ? a : b;
            let shorter = a.length > b.length ? b : a;
            if (longer.length === 0) return 1.0;

            const editDistance = (s1, s2) => {
                let costs = [];
                for (let i = 0; i <= s1.length; i++) {
                    let lastValue = i;
                    for (let j = 0; j <= s2.length; j++) {
                        if (i == 0) costs[j] = j;
                        else if (j > 0) {
                            let newValue = costs[j - 1];
                            if (s1.charAt(i - 1) !== s2.charAt(j - 1))
                                newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
                            costs[j - 1] = lastValue;
                            lastValue = newValue;
                        }
                    }
                    if (i > 0) costs[s2.length] = lastValue;
                }
                return costs[s2.length];
            };

            let rawScore = (longer.length - editDistance(longer, shorter)) / parseFloat(longer.length);

            // Length normalization: penalize very short candidates (Id, MT, Add etc.)
            const minLen = Math.min(a.length, b.length);
            if (minLen <= 2) rawScore *= 0.4;
            else if (minLen <= 3) rawScore *= 0.7;

            return rawScore;
        };
        // =====================================================================

        const candidates = await page.evaluate(() => {
            const getName = (el) => {
                let text = (el.innerText || el.getAttribute('aria-label') || el.title || el.placeholder || "").trim();
                text = text.replace(/\s+/g, ' ');

                if (!text || text === "Image") {
                    const icon = el.querySelector('img, i, span');
                    const alt = icon ? (icon.getAttribute('alt') || icon.getAttribute('title')) : null;
                    if (alt) text = (text + " " + alt).trim();
                }

                return text.substring(0, 150).trim();
            };

            const getRole = (el) => {
                const tag = el.tagName.toLowerCase();
                const role = el.getAttribute('role');
                if (role) return role.toLowerCase();
                if (tag === 'a') return 'link';
                if (tag === 'button') return 'button';
                if (tag === 'input') return 'textbox';
                return 'text';
            };

            const elements = [...document.querySelectorAll("button, a, input, [role], span, label, li, div[onclick]")];

            return elements
                .map(el => ({
                    name: getName(el),
                    role: getRole(el),
                    tag: el.tagName,
                    parentTag: el.parentElement ? el.parentElement.tagName : '',
                    testId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || el.getAttribute('data-qa') || '',
                    visible: el.offsetWidth > 0 && el.offsetHeight > 0
                }))
                .filter(el => el.visible && el.name.length > 1)
                .slice(0, 2000);
        });

        const ranked = candidates.map(c => {
            let score = similarity(brokenName, c.name);

            // Exact match — massive boost
            if (c.name.toLowerCase() === brokenName.toLowerCase()) score += 10.0;

            // Sub-string boost
            if (c.name.toLowerCase().includes(brokenName.toLowerCase()) ||
                brokenName.toLowerCase().includes(c.name.toLowerCase())) {
                score += 0.5;
            }

            const isRoleMatch = targetRole && c.role.toLowerCase() === targetRole.toLowerCase();
            if (isRoleMatch) score += 0.3;

            // ========== SYNONYM BOOST (FIX 3) ==========
            // score ADD nahi karte — SET karte hain minimum value
            // Taaki "Add" jaise unrelated high-score elements upar na aayein
            if (areSynonyms(brokenName, c.name)) {
                score = Math.max(score, 0.95);
                if (isRoleMatch) score = Math.max(score, 1.1);
                console.log(`[Inspector v8] SYNONYM MATCH: "${brokenName}" <-> "${c.name}"`);
            }
            // ===========================================

            return { name: c.name, score, tag: c.tag, role: c.role, parentTag: c.parentTag || '', testId: c.testId || '' };
        })
            .filter(c => c.score > 0.1)
            .sort((a, b) => b.score - a.score)
            .filter((v, i, a) => a.findIndex(t => t.name === v.name) === i)
            .slice(0, 40);

        console.log("---- HEAL INSPECT (v8 - Synonym) ----");
        console.table(ranked);
        res.json({ candidates: ranked });

    } catch (error) {
        console.error("Inspect failed:", error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;