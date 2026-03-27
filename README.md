# Playwright Auto-Healing System

Welcome to the **Playwright Auto-Healing Platform**. This project is designed to capture broken Playwright locators or scripts during execution, automatically analyze the DOM, and use local AI (via Ollama) and Brute Force to intelligently identify the correct replacement locators. It then returns the newly healed script and updates your database.

## 🚀 Features
* **AI-Powered Healing:** Connects with local LLMs (e.g. `gemma3:27b`) via Ollama.
* **DOM Analysis & Brute Force:** Scans the active browser tree and iterates through possible element candidates if AI doesn't yield a perfect 1-to-1 match.
* **React Frontend Dashboard:** Easy-to-use user interface where you can drop your broken scripts, specify your user and company code, and get a side-by-side view of the fixed output.
* **Spring Boot API Backend:** Orchestrates the flow between the client, database, and the Node.js runner.
* **Node.js Playwright MCP Server:** Boots up the actual browser environment, executes Javascript Playwright logic synchronously across a session, and interacts with the page DOM.

## 🏗 System Architecture
This monorepo consists of three core components:
1. **Frontend (React):** Located in `/frontend`. Handles user interaction.
2. **Backend (Spring Boot):** Located in `/Auto-Healing`. Handles workflow and orchestrates requests.
3. **Playwright Node Server:** Located inside the backend logic at `Playwright-MCP/runner`. Actually runs chromium browser.

### 🔄 Project Flow Diagram
```mermaid
sequenceDiagram
    actor User
    participant React as Frontend (React)
    participant Java as Backend (Spring Boot)
    participant Node as Playwright MCP (Node.js)
    participant AI as Local AI (Ollama)
    participant DB as MySQL Database

    User->>React: Submit Broken Script
    React->>Java: POST /api/heal
    Java->>Node: Start Browser Session & Execute Step
    alt Step Success
        Node-->>Java: PASS
    else Step Fails (Broken Locator)
        Node-->>Java: FAILED
        Java->>Node: POST /getDOMLocators
        Node-->>Java: Return DOM Elements
        Java->>AI: Send Broken Locator + DOM
        AI-->>Java: Suggest Fixed Locator
        Java->>Node: Test New Locator
        Node-->>Java: Success (HEALED)
    end
    Java->>DB: Save execution history & Fixed Script
    Java-->>React: Return Complete Healed Script
    React-->>User: Display Healed Script
```

## 🛠️ Prerequisites
- **Java 17+** & Maven
- **Node.js** (v18+) & NPM 
- **MySQL Database** (Default Config: `autoheal_db` @ port `3306`, User: `root`, password: `root@123`)
- **Ollama** installed locally (or running on your network at `http://192.168.1.49:11434` with model `gemma3:27b`)

## ⚙️ Installation & Setup

### 1. Database Setup
Ensure your MySQL server is running and execute:
```sql
CREATE DATABASE IF NOT EXISTS autoheal_db;
```

### 2. Spring Boot Setup (Backend)
Navigate to the backend directory:
```bash
cd Auto-Healing
mvn clean install
```
*Note:* The configuration paths (like `mcp.path` and AI endpoints) should be defined in `src/main/resources/application.properties` based on your OS and network setup.

### 3. Node.js MCP (Runner) Setup
To allow Playwright executing properly, navigate to the MCP folder and install dependencies:
```bash
cd Auto-Healing/Playwright-MCP
npm install
npx playwright install
```

### 4. Frontend Setup
Navigate to the frontend folder and install its dependencies:
```bash
cd frontend
npm install
```

## 💻 Running the Application

### Start the Spring Boot App
From your IDE, or via terminal:
```bash
cd Auto-Healing
mvn spring-boot:run
```
*(The Java application handles booting the Node MCP automatically on `http://localhost:3001` when the `/api/heal` endpoint is triggered).*

### Start the React Frontend
Open a new terminal and run:
```bash
cd frontend
npm start
```
The client UI will be available at [http://localhost:3000](http://localhost:3000).

---

### Author
Designed & Developed by you as a state-of-the-art Test Automation solution.
