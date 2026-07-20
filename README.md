# SparkTrace - Adaptive Knowledge Tracing System (Pre-Interview Task)

SparkTrace is an end-to-end student knowledge tracing and recommendation platform designed for Founding Engineer evaluation. It features a Response-Time adjusted Bayesian Knowledge Tracing (**RT-BKT**) engine, a full-stack REST API, a premium dashboard interface, and an offline-first client sync engine.

---

## 🚀 Getting Started & Validation

Follow these steps to run the dataset generator, start the server, and execute the automated test suite.

### Prerequisites
- **Node.js** v18+ (tested on v23)
- A modern web browser

### 1. Installation
In your terminal, navigate to the project directory and install dependencies:
```bash
npm install
```

### 2. Generate Synthetic Dataset (Part 0)
Generate the student responses dataset seeded with `heetg` and seeded with standard student archetypes and data imperfections:
```bash
npm run generate
```
This writes the generated dataset to `data/responses.json`.

### 3. Start the Server (Part 2)
Launch the Node.js Express server:
```bash
npm start
```
The server will start at **`http://localhost:3000`**. Open this URL in your web browser to explore the dashboard.

### 4. Run Automated Backend Tests (Verification)
To programmatically verify BKT updates, API endpoints, duplicate prevention, and response-time heuristics, run:
```bash
node scripts/test_api.js
```
This runs the integration test suite and outputs results directly to the terminal.

---

## 🎨 Interactive Client & Offline Simulator Walkthrough

Open `http://localhost:3000` in your browser. You will find:
1. **Teacher Dashboard (Left Panel)**: 
   - Displays student statistics (Mastered Skills, Attempt Counts, Avg Response Time).
   - Lists skill cards with live **P(L) Mastery Probability** progress bars, success predictions, and next-step recommendations.
2. **Practice Simulator (Right Panel)**: 
   - Generates mock questions (e.g. for `addition_2d`) dynamically matching the recommended difficulty (Easy, Medium, Hard).
   - Allows teachers to adjust the **Simulated Response Time** slider (Guess vs. Normal vs. Thoughtful) and force correct/incorrect responses to observe BKT shifts live.
3. **Network Mode Toggle**:
   - **Online**: Sends answers immediately to `/api/response`.
   - **Offline**: Queues submissions locally in `localStorage`. Updates estimates **optimistically** in the browser using client-side BKT calculations (indicated by yellow dashed borders on the UI and square nodes on the chart).
   - **Flaky**: Simulates 50% packet drop and 1-second latency. If a request times out, it is queued locally and retried.
4. **Sync Log & Queue**:
   - Lists queued submissions. Click **Sync Queue** (or switch back to Online) to automatically upload queued items with zero duplicates.

---

## 📝 Part 3 Write-up (Half-Page)

### 1. What did you notice in your dataset that needed handling, and what did you do about it?
- **Duplicate Submissions**: Duplicate entries (same student, skill, and timestamp) occurred due to client retries on flaky networks. I implemented an **Idempotency Check** in `server.js` using client-generated `uuid`s (UUID v4). If the server receives an existing UUID, it ignores the database write and returns the current cached BKT state.
- **Missing Timestamps**: Log synchronization from offline devices without clock sync resulted in null timestamps. I resolved this by falling back to insertion sequence (sorting missing timestamps chronologically) and recalculating estimates from the sorted list to ensure state consistency regardless of network arrival order.
- **Implausible Response Patterns**: Multiple submissions within <500ms (representing click spam or bot scrapes) were flagged with `implausible_pattern: true` and discounted in BKT calculations to avoid skewing mastery ratings.

### 2. What approach did you pick for the core estimation problem, and what would break first with real classroom data?
- **Approach**: **Response-Time Adjusted Bayesian Knowledge Tracing (RT-BKT)**. BKT represents mastery as a latent binary state updated via Bayes' rule. I extended this by mapping `response_time_ms` to Guess ($P(G)$) and Slip ($P(S)$) rates. Fast correct answers ($<2$s) increase Guess probability to $0.60$ (discounting mastery gain); fast incorrect answers ($<1.5$s) increase Slip probability to $0.40$ (reducing mastery penalty). Slow answers ($>20$s) indicate effort, amplifying mastery changes.
- **What Breaks First**: 
  - **Rigid RT Thresholds**: A bright student solving a problem in 1.9 seconds is misflagged as "guessing", while a slow student guessing after 25 seconds of distraction is misflagged as "high effort". 
  - **Concept Independence**: Standard BKT assumes skills are isolated. In a classroom, learning double-digit addition accelerates three-digit subtraction. An isolated model forces students to re-prove basic skills.

### 3. What's the one thing you'd change about your offline/sync approach for a real 2G/3G government-school network?
- **Batching & Compression**: Instead of firing individual HTTP requests per practice attempt (which is highly fragile and incurs heavy HTTP header overhead), I would serialize and compress the offline queue (e.g., via Gzip) and send it as a **single batch POST request** with a retry backoff. I would also move synchronization to a background **Service Worker** using the Background Sync API so transmission continues automatically after the user closes the app.

### 4. What did you deliberately not build, and why?
- **Relational SQL Database**: I chose a flat in-memory/JSON-file database to eliminate database setup/compilation friction (e.g. SQLite binary compilation issues on Windows environments).
- **Multi-Student Classroom Gradebook**: I focused on the single-student diagnostic timeline and interactive simulator. A full classroom dashboard would exceed the 4–6 hour time budget without demonstrating new core capabilities.
- **Continuous Latent Ability Models (like Item Response Theory)**: IRT requires heavy estimation algorithms (MCMC or Gradient Descent) that cannot run incrementally in $O(1)$ on a real-time web server. RT-BKT is computationally lightweight, updates instantly, and is highly explainable.
