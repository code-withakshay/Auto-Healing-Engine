package com.autoheal.service;

import com.autoheal.entity.HealingRecord;
import com.autoheal.repository.HealingRepository;
import lombok.Getter;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.util.*;
import java.util.stream.Collectors;

@Service
@Slf4j
public class HealingService {
	
	

    private final RestTemplate restTemplate;
    private final HealingRepository healingRepository;

    @Value("${runner.base-url:http://localhost:3001}")
    private String runnerBase;

    @Value("${ai.url:http://192.168.1.49:11434/api/generate}")
    private String aiUrl;

    @Value("${ai.model:gemma3:27b}")
    private String aiModel;

    @Value("${mcp.path:./Playwright-MCP}")
    private String mcpPath;

    public HealingService(RestTemplate restTemplate, HealingRepository healingRepository) {
        this.restTemplate = restTemplate;
        this.healingRepository = healingRepository;
    }

    
    @Getter @Setter
    private static class TestStep {
        private int lineNumber;
        private String originalCode;
        private String currentCode;
        private String status;
        private String note; 

        public TestStep(int line, String code) {
            this.lineNumber = line;
            this.originalCode = code;
            this.currentCode = code;
            this.status = "PENDING";
            this.note = "";
        }
    }

    
    private boolean isSuccess(Map result) {
        if (result == null) return false;
        String s = (String) result.get("status");
        return "SUCCESS".equals(s) || "PASS".equals(s);
    }

    
    private List<TestStep> parseScript(String script) {
        List<TestStep> steps = new ArrayList<>();
        if (script == null || script.isBlank()) return steps;
        String[] lines = script.split("(?<=;)|\\r?\\n");
        int ln = 1;
        for (String l : lines) {
            String t = l.trim();
            if (t.startsWith("wait ")) t = "await " + t.substring(5);
            if (t.isEmpty() || t.startsWith("//") || t.startsWith("/*")
                    || t.startsWith("import ") || t.startsWith("require(")
                    || t.startsWith("const { test") || t.startsWith("test(")
                    || t.equals("});") || t.equals("})") || t.startsWith("const { expect")) {
                ln++; continue;
            }
            steps.add(new TestStep(ln++, t.replaceAll(";+$", "")));
        }
        return steps;
    }

    
    private void ensureMcpServerRunning() {
        try {
            try { restTemplate.getForObject(runnerBase + "/status", Map.class); return; }
            catch (Exception ignored) {}
            
            boolean isWindows = System.getProperty("os.name").toLowerCase().contains("win");
            java.io.File dir = new java.io.File(mcpPath);
            
            log.info("Attempting to auto-start Node MCP. Target Directory: {}", dir.getAbsolutePath());
            if (!dir.exists()) {
                log.error("The Node MCP directory does NOT exist: {}", dir.getAbsolutePath());
            }

            ProcessBuilder pb = isWindows
                    ? new ProcessBuilder("cmd", "/c", "node", "runner/server.js")
                    : new ProcessBuilder("node", "runner/server.js");
            pb.directory(dir);
            pb.redirectOutput(ProcessBuilder.Redirect.INHERIT);
            pb.redirectError(ProcessBuilder.Redirect.INHERIT);
            pb.start();
            log.info("Node MCP start command issued.");

            for (int i = 0; i < 10; i++) {
                try { Thread.sleep(1000); restTemplate.getForObject(runnerBase + "/status", Map.class); return; }
                catch (Exception ignored) {}
            }
            log.error("Waited 10 seconds but Node MCP server (port 3001) did not respond.");
        } catch (Exception e) { 
            log.error("Failed to auto-start Node MCP Server. Error Message: " + e.getMessage(), e);
        }
    }

    private String startSession(String url) {
        ensureMcpServerRunning();
        try {
            Map res = restTemplate.postForObject(runnerBase + "/startSession", Map.of("url", url), Map.class);
            return (String) res.get("sessionId");
        } catch (Exception e) { throw new RuntimeException("Cannot start session: " + e.getMessage()); }
    }

    private Map executeStep(String session, String step) {
        try {
            return restTemplate.postForObject(runnerBase + "/executeStep",
                    Map.of("sessionId", session, "step", step), Map.class);
        } catch (Exception e) { return Map.of("status", "FAILED", "error", e.getMessage()); }
    }

    private Map executeStepFast(String session, String step) {
        try {
            Map<String, Object> body = new HashMap<>();
            body.put("sessionId", session);
            body.put("step", step);
            body.put("timeout", 6000);
            return restTemplate.postForObject(runnerBase + "/executeStep", body, Map.class);
        } catch (Exception e) { return Map.of("status", "FAILED", "error", e.getMessage()); }
    }

    
    private Map checkLocatorExists(String session, String step) {
        try {
            return restTemplate.postForObject(runnerBase + "/checkLocatorExists",
                    Map.of("sessionId", session, "step", step), Map.class);
        } catch (Exception e) { return Map.of("exists", false, "count", 0); }
    }

   
    private List<Map<String, Object>> getDOMLocators(String session) {
        try {
            Map res = restTemplate.postForObject(runnerBase + "/getDOMLocators",
                    Map.of("sessionId", session), Map.class);
            if (res != null && res.get("locators") != null)
                return (List<Map<String, Object>>) res.get("locators");
        } catch (Exception e) {  }
        return new ArrayList<>();
    }

    private Map checkPresence(String session, String step) {
        try {
            return restTemplate.postForObject(runnerBase + "/checkPresence",
                    Map.of("sessionId", session, "step", step), Map.class);
        } catch (Exception e) { return Map.of("status", "HIDDEN"); }
    }

    private Map getCurrentUrl(String session) {
        try {
            return restTemplate.postForObject(runnerBase + "/getCurrentUrl",
                    Map.of("sessionId", session), Map.class);
        } catch (Exception e) { return null; }
    }

    private void closeSession(String session) {
        try { restTemplate.postForObject(runnerBase + "/closeSession", Map.of("sessionId", session), Map.class); }
        catch (Exception ignored) {}
    }

    
    private String extractExpectedPath(List<TestStep> steps, int idx) {
        for (int i = idx + 1; i < steps.size(); i++) {
            String code = steps.get(i).getCurrentCode();
            if (code.contains("page.goto(")) {
                try {
                    int start = code.indexOf("'") + 1;
                    int end = code.lastIndexOf("'");
                    if (start > 0 && end > start) return code.substring(start, end);
                } catch (Exception ignored) {}
            }
        }
        return "";
    }

    private boolean isUrlValid(String session, String expectedPath) {
        if (expectedPath == null || expectedPath.isEmpty()) return true;
        try {
            Map res = getCurrentUrl(session);
            if (res != null && isSuccess(res)) {
                String url = (String) res.get("url");
                return url != null && url.contains(expectedPath);
            }
        } catch (Exception ignored) {}
        return true;
    }

    private boolean validateNextStep(String session, TestStep next, String expectedPath) {
        if (next.getCurrentCode().contains("page.goto")) return true;
        if (!isUrlValid(session, expectedPath)) return false;
        Map check = checkPresence(session, next.getCurrentCode());
        if (check != null && "VISIBLE".equals(check.get("status"))) return true;
        try {
            Map urlRes = getCurrentUrl(session);
            if (urlRes != null && urlRes.get("url") != null) {
                String u = (String) urlRes.get("url");
                if (!u.isBlank() && !u.equals("about:blank")) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private boolean validateAfterHeal(String session, List<TestStep> steps, int index, String expectedPath) {
        if (index + 1 < steps.size()) {
            TestStep next = steps.get(index + 1);
            if ((next.getCurrentCode().contains("goto") || next.getCurrentCode().toLowerCase().contains("logout"))
                    && index + 2 < steps.size()) {
                executeStep(session, next.getCurrentCode());
                next = steps.get(index + 2);
            }
            return validateNextStep(session, next, expectedPath);
        }
        return isUrlValid(session, expectedPath);
    }

   
    private String callAIWithDOMLocators(String brokenStep, List<Map<String, Object>> domLocators) {
        if (domLocators == null || domLocators.isEmpty()) return null;

        log.info("Calling AI with {} DOM locators for: {}", domLocators.size(), brokenStep);

        
        String action = brokenStep.contains(".fill(") ? "fill"
                : brokenStep.contains(".press(") ? "press"
                : brokenStep.contains(".select(") ? "select"
                : brokenStep.contains(".check(") ? "check" : "click";

        
        String fillValue = "";
        if (action.equals("fill")) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("\\.fill\\(['\"]([^'\"]*)['\"]\\)").matcher(brokenStep);
            if (m.find()) fillValue = m.group(1);
        }

        
        String brokenRole = "";
        java.util.regex.Matcher rm = java.util.regex.Pattern
                .compile("getByRole\\(['\"]([^'\"]+)['\"]").matcher(brokenStep);
        if (rm.find()) brokenRole = rm.group(1);
        else if (brokenStep.contains("getByPlaceholder") || brokenStep.contains("getByLabel")) brokenRole = "textbox";

        
        String finalRole = brokenRole;
        List<Map<String, Object>> sameRole = domLocators.stream()
                .filter(d -> finalRole.isBlank() || finalRole.equalsIgnoreCase((String) d.getOrDefault("role", "")))
                .limit(15)
                .collect(Collectors.toList());
        if (sameRole.isEmpty()) sameRole = domLocators.stream().limit(15).collect(Collectors.toList());

        
        StringBuilder domList = new StringBuilder();
        for (Map<String, Object> d : sameRole) {
            domList.append(String.format("  playwright: %s | role: %s | name: \"%s\"%s\n",
                    d.get("playwright"),
                    d.get("role"),
                    d.get("name"),
                    d.get("placeholder") != null && !((String)d.get("placeholder")).isEmpty()
                            ? " | placeholder: \"" + d.get("placeholder") + "\"" : ""
            ));
        }

        
        String prompt = String.format(
                "You are a Playwright test automation expert.\n\n"
                + "A locator in a test script is broken and needs to be fixed.\n\n"
                + "BROKEN STEP:\n%s\n\n"
                + "AVAILABLE LOCATORS FROM CURRENT PAGE DOM:\n%s\n"
                + "TASK:\n"
                + "1. Analyze the broken step — understand what element it is trying to interact with\n"
                + "2. Find the BEST matching locator from the DOM list above\n"
                + "3. Keep the same action: %s\n"
                + "4. If action is fill, keep the fill value: '%s'\n"
                + "5. Return EXACTLY ONE corrected JavaScript line\n"
                + "6. Use the exact playwright locator from the list — do NOT invent locators\n"
                + "7. No explanation, no markdown, just the JavaScript line\n\n"
                + "CORRECTED LINE:",
                brokenStep, domList.toString(), action, fillValue);

        Map<String, Object> req = new HashMap<>();
        req.put("model", aiModel);
        req.put("prompt", prompt);
        req.put("stream", false);

        try {
            Map response = restTemplate.postForObject(aiUrl, req, Map.class);
            if (response != null && response.containsKey("response")) {
                String result = cleanCode((String) response.get("response"));
                log.info("AI (DOM-based) suggested: {}", result);
                return result;
            }
        } catch (Exception e) { log.error("AI Error: {}", e.getMessage()); }
        return null;
    }

    private String cleanCode(String code) {
        if (code == null) return null;
        String c = code.replace("```javascript", "").replace("```", "")
                .trim().split("\n")[0].trim();
        if (!c.endsWith(";")) c += ";";
        return c;
    }

   
    private boolean performDOMBruteForce(String session, List<TestStep> steps,
            int index, List<Map<String, Object>> domLocators) {

        TestStep step = steps.get(index);
        String currentCode = step.getCurrentCode();
        String expectedPath = extractExpectedPath(steps, index);

        String action = currentCode.contains(".fill(") ? "fill"
                : currentCode.contains(".press(") ? "press" : "click";
        String fillValue = "";
        if (action.equals("fill")) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("\\.fill\\(['\"]([^'\"]*)['\"]\\)").matcher(currentCode);
            if (m.find()) fillValue = m.group(1);
        }
        String fillArg = action.equals("fill") ? "('" + fillValue + "')" : "()";

        
        String originalUrl = "";
        try {
            Map urlMap = getCurrentUrl(session);
            if (urlMap != null) originalUrl = (String) urlMap.getOrDefault("url", "");
        } catch (Exception ignored) {}

        
        String brokenRole = "";
        java.util.regex.Matcher rm = java.util.regex.Pattern
                .compile("getByRole\\(['\"]([^'\"]+)['\"]").matcher(currentCode);
        if (rm.find()) brokenRole = rm.group(1);

        
        String finalRole = brokenRole;
        List<Map<String, Object>> sorted = domLocators.stream()
                .sorted((a, b) -> {
                    boolean aMatch = finalRole.equalsIgnoreCase((String) a.getOrDefault("role", ""));
                    boolean bMatch = finalRole.equalsIgnoreCase((String) b.getOrDefault("role", ""));
                    if (aMatch && !bMatch) return -1;
                    if (!aMatch && bMatch) return 1;
                    return 0;
                })
                .limit(20)
                .collect(Collectors.toList());

        Set<String> tried = new LinkedHashSet<>();
        tried.add(currentCode.trim().replaceAll(";$", ""));

        for (Map<String, Object> dom : sorted) {
            String playwrightLocator = (String) dom.get("playwright");
            if (playwrightLocator == null || playwrightLocator.isBlank()) continue;

            
            String tryCode = String.format("await %s.%s%s;", playwrightLocator, action, fillArg);
            String normalized = tryCode.trim().replaceAll(";$", "");
            if (tried.contains(normalized)) continue;
            tried.add(normalized);

            log.info("DOM brute force trying: {}", tryCode);
            Map res = executeStepFast(session, tryCode);

            if (isSuccess(res)) {
                boolean accepted = validateAfterHeal(session, steps, index, expectedPath);
                if (accepted) {
                    log.info("DOM brute force ACCEPTED: {}", tryCode);
                    step.setCurrentCode(normalized);
                    step.setStatus("HEALED");
                    return true;
                }
                
                try {
                    Map curUrl = getCurrentUrl(session);
                    String cur = curUrl != null ? (String) curUrl.getOrDefault("url", "") : "";
                    if (!originalUrl.isEmpty() && !cur.isEmpty() && !cur.equals(originalUrl)) {
                        log.warn("Wrong direction — navigating back to {}", originalUrl);
                        executeStep(session, "await page.goto('" + originalUrl + "');");
                    }
                } catch (Exception ignored) {}
            }
        }
        return false;
    }

    
    public Map<String, Object> processHealing(HealingRecord record) {
        String script = record.getBrokenScript();
        String userId = record.getUserId();
        String companyCode = record.getCompanyCode();

        
        String url = "about:blank";
        if (script != null && script.contains("page.goto(")) {
            try {
                int start = script.indexOf("page.goto(") + 10;
                char q = script.charAt(start);
                int end = script.indexOf(String.valueOf(q), start + 1);
                if (end > start) url = script.substring(start + 1, end).trim();
            } catch (Exception e) { 
            	log.warn("Could not extract URL."); 
            	}
        }

        log.info("==== HEALING START — User: {}, Company: {}, URL: {} ====", userId, companyCode, url);

        List<TestStep> steps = parseScript(script);
        log.info("Total steps: {}", steps.size());

        
        List<Map<String, Object>> stepResults = new ArrayList<>();

        String session = startSession(url);

        try {
            for (int i = 0; i < steps.size(); i++) {
                TestStep step = steps.get(i);
                String currentCode = step.getCurrentCode();
                log.info("Executing Step ({}/{}): {}", i + 1, steps.size(), currentCode);

                Map<String, Object> stepResult = new LinkedHashMap<>();
                stepResult.put("stepNumber", i + 1);
                stepResult.put("originalLocator", currentCode);

               
                Map result = executeStep(session, currentCode);

                if (isSuccess(result)) {
                    step.setStatus("PASS");
                    stepResult.put("status", "PASS");
                    stepResult.put("healedLocator", currentCode);
                    stepResult.put("message", "Step executed successfully");
                    log.info("  → PASS");
                    stepResults.add(stepResult);
                    continue;
                }

                
                if (currentCode.contains("page.goto")
                        || currentCode.trim().startsWith("const ")
                        || currentCode.trim().startsWith("let ")
                        || currentCode.trim().startsWith("var ")) {
                    executeStep(session, currentCode);
                    step.setStatus("PASS");
                    stepResult.put("status", "PASS");
                    stepResult.put("healedLocator", currentCode);
                    stepResult.put("message", "Navigation/assignment handled");
                    stepResults.add(stepResult);
                    continue;
                }

                
                Map existCheck = checkLocatorExists(session, currentCode);
                boolean locatorExists = Boolean.TRUE.equals(existCheck.get("exists"));
                int locatorCount = existCheck.get("count") instanceof Number
                        ? ((Number) existCheck.get("count")).intValue() : 0;

                log.info("  DOM check: exists={}, count={}", locatorExists, locatorCount);

                if (!locatorExists) {
                   
                    log.warn("  Locator NOT found in DOM — fetching DOM locators for AI healing");

                    
                    List<Map<String, Object>> domLocators = getDOMLocators(session);

                    if (domLocators.isEmpty()) {
                        log.error("  DOM has no locators — SKIPPING step {}", i + 1);
                        step.setStatus("SKIPPED");
                        step.setNote("This locator is not exist in this page");
                        stepResult.put("status", "SKIPPED");
                        stepResult.put("healedLocator", currentCode);
                        stepResult.put("message", "This locator is not exist in this page");
                        stepResults.add(stepResult);
                        continue;
                    }

                    log.info("  DOM locators found: {} — trying AI + brute force", domLocators.size());

                    boolean healed = false;
                    String expectedPath = extractExpectedPath(steps, i);

                    
                    String aiHealed = callAIWithDOMLocators(currentCode, domLocators);
                    if (aiHealed != null
                            && !aiHealed.trim().equalsIgnoreCase(currentCode.trim())
                            && !aiHealed.trim().equalsIgnoreCase(currentCode.trim() + ";")) {
                        log.info("  AI (DOM) suggested: {}", aiHealed);
                        Map aiRetry = executeStepFast(session, aiHealed);
                        if (isSuccess(aiRetry)) {
                            boolean accepted = validateAfterHeal(session, steps, i, expectedPath);
                            if (accepted) {
                                step.setCurrentCode(aiHealed.endsWith(";")
                                        ? aiHealed.substring(0, aiHealed.length() - 1) : aiHealed);
                                step.setStatus("HEALED");
                                healed = true;
                                log.info("  AI (DOM) ACCEPTED");
                            }
                        }
                    }

                    
                    if (!healed) {
                        log.warn("  AI failed — DOM brute force");
                        healed = performDOMBruteForce(session, steps, i, domLocators);
                    }

                    if (healed) {
                        stepResult.put("status", "HEALED");
                        stepResult.put("healedLocator", step.getCurrentCode());
                        stepResult.put("message", "Locator not in DOM — fixed using DOM analysis");
                    } else {
                        
                        step.setStatus("SKIPPED");
                        step.setNote("This locator is not exist in this page");
                        stepResult.put("status", "SKIPPED");
                        stepResult.put("healedLocator", currentCode);
                        stepResult.put("message", "This locator is not exist in this page");
                        log.warn("  This locator is not exist in this page — SKIPPING step {}", i + 1);
                    }

                } else {
                    
                    log.warn("  Locator exists in DOM (count={}) but execution failed — healing", locatorCount);

                    List<Map<String, Object>> domLocators = getDOMLocators(session);
                    boolean healed = false;
                    String expectedPath = extractExpectedPath(steps, i);

                    
                    String aiHealed = callAIWithDOMLocators(currentCode, domLocators);
                    if (aiHealed != null
                            && !aiHealed.trim().equalsIgnoreCase(currentCode.trim())
                            && !aiHealed.trim().equalsIgnoreCase(currentCode.trim() + ";")) {
                        Map aiRetry = executeStepFast(session, aiHealed);
                        if (isSuccess(aiRetry) && validateAfterHeal(session, steps, i, expectedPath)) {
                            step.setCurrentCode(aiHealed.endsWith(";")
                                    ? aiHealed.substring(0, aiHealed.length() - 1) : aiHealed);
                            step.setStatus("HEALED");
                            healed = true;
                            log.info("  AI ACCEPTED: {}", aiHealed);
                        }
                    }

                    
                    if (!healed) {
                        healed = performDOMBruteForce(session, steps, i, domLocators);
                    }

                    if (healed) {
                        stepResult.put("status", "HEALED");
                        stepResult.put("healedLocator", step.getCurrentCode());
                        stepResult.put("message", "Locator fixed using DOM analysis");
                    } else {
                        step.setStatus("FAILED");
                        stepResult.put("status", "FAILED");
                        stepResult.put("healedLocator", currentCode);
                        stepResult.put("message", "Could not heal — locator exists but interaction failed");
                        log.error("  All healing failed at step {} — CONTINUING", i + 1);
                    }
                }

                stepResults.add(stepResult);
            }
        } finally {
            closeSession(session);
        }

        
        StringBuilder rebuilt = new StringBuilder();
        for (TestStep step : steps) {
            rebuilt.append(step.getCurrentCode()).append(";\n");
        }
        String healedScript = rebuilt.toString();

        
        long passed  = steps.stream().filter(s -> "PASS".equals(s.getStatus())).count();
        long healed  = steps.stream().filter(s -> "HEALED".equals(s.getStatus())).count();
        long failed  = steps.stream().filter(s -> "FAILED".equals(s.getStatus())).count();
        long skipped = steps.stream().filter(s -> "SKIPPED".equals(s.getStatus())).count();
		log.info("==== RESULT: PASS={}, HEALED={}, FAILED={}, SKIPPED={} ====",
		 passed, healed, failed, skipped);

        
        try {
            record.setHealedScript(healedScript);
            healingRepository.save(record);
            log.info("DB saved (ID: {})", record.getId());
        } catch (Exception e) { log.error("DB save failed: {}", e.getMessage()); }

        log.info("==== HEALING DONE ====");

        
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", "COMPLETED");
        response.put("healedScript", healedScript);
        response.put("summary", Map.of(
                "total", steps.size(),
                "passed", passed,
                "healed", healed,
                "failed", failed,
                "skipped", skipped
        ));
        response.put("steps", stepResults);
        return response;
    }
}
