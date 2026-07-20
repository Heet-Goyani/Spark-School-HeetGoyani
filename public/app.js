// Global State
let currentStudent = 'fast_learner_heetg';
let skills = {};
let estimates = {};
let studentHistory = [];
let networkMode = 'online';
let syncQueue = [];
let chartInstance = null;

// BKT Client Parameters (for offline simulation updates)
const BKT_PARAMS = {
  p_l0: 0.20,
  p_t: 0.15,
  p_g: 0.20,
  p_s: 0.10
};

// UI Elements
const studentSelect = document.getElementById('student-select');
const networkSelect = document.getElementById('network-select');
const networkIndicator = document.getElementById('network-indicator');
const resetDbBtn = document.getElementById('reset-db-btn');
const syncNowBtn = document.getElementById('sync-now-btn');
const queueCountBadge = document.getElementById('queue-count-badge');
const queueListContainer = document.getElementById('queue-list-container');
const skillsContainer = document.getElementById('skills-container');
const rtSlider = document.getElementById('rt-slider');
const rtVal = document.getElementById('rt-val');
const submitCorrectBtn = document.getElementById('submit-correct-btn');
const submitIncorrectBtn = document.getElementById('submit-incorrect-btn');
const toastContainer = document.getElementById('toast-container');

// Simulator Elements
const simSkillBadge = document.getElementById('sim-skill-badge');
const qDifficultyLevel = document.getElementById('q-difficulty-level');
const qSkillId = document.getElementById('q-skill-id');
const qText = document.getElementById('q-text');
const optionsContainer = document.getElementById('options-container');

// Stats Elements
const statMastered = document.getElementById('stat-mastered');
const statAttempts = document.getElementById('stat-attempts');
const statAvgTime = document.getElementById('stat-avg-time');

// Initialize App
window.addEventListener('DOMContentLoaded', async () => {
  loadQueue();
  setupEventListeners();
  await fetchSkills();
  await refreshData();
  generatePracticeQuestion();
});

// Event Listeners
function setupEventListeners() {
  studentSelect.addEventListener('change', async (e) => {
    currentStudent = e.target.value;
    showToast(`Switched to student: ${currentStudent}`, 'info');
    await refreshData();
    generatePracticeQuestion();
  });

  networkSelect.addEventListener('change', (e) => {
    networkMode = e.target.value;
    updateNetworkIndicator();
    if (networkMode === 'online') {
      autoSync();
    }
  });

  syncNowBtn.addEventListener('click', async () => {
    await processSyncQueue();
  });

  resetDbBtn.addEventListener('click', async () => {
    if (confirm('Are you sure you want to reset the database? All new attempts will be deleted.')) {
      try {
        const res = await fetch('/api/reset', { method: 'POST' });
        const data = await res.json();
        showToast(data.message, 'success');
        localStorage.removeItem('sparktrace_sync_queue');
        syncQueue = [];
        updateQueueUI();
        await refreshData();
        generatePracticeQuestion();
      } catch (err) {
        showToast('Error resetting database', 'error');
      }
    }
  });

  // Slider change update
  rtSlider.addEventListener('input', (e) => {
    const val = (e.target.value / 1000).toFixed(1);
    rtVal.textContent = val;
    // Update active preset tag
    document.querySelectorAll('.preset-tag').forEach(tag => tag.classList.remove('active'));
  });

  // Preset tag clicks
  document.querySelectorAll('.preset-tag').forEach(tag => {
    tag.addEventListener('click', (e) => {
      const ms = parseInt(e.target.getAttribute('data-ms'), 10);
      rtSlider.value = ms;
      rtVal.textContent = (ms / 1000).toFixed(1);
      
      document.querySelectorAll('.preset-tag').forEach(t => t.classList.remove('active'));
      e.target.classList.add('active');
    });
  });

  // Submission Buttons
  submitCorrectBtn.addEventListener('click', () => submitAnswer(true));
  submitIncorrectBtn.addEventListener('click', () => submitAnswer(false));
}

// Network Status Indicator Update
function updateNetworkIndicator() {
  const dot = networkIndicator.querySelector('.status-dot');
  const text = networkIndicator.querySelector('.status-text');
  
  dot.className = 'status-dot';
  dot.classList.add(networkMode);
  text.textContent = networkMode;

  if (networkMode === 'online') {
    showToast('Connection established. Auto-sync active.', 'success');
  } else if (networkMode === 'offline') {
    showToast('Working Offline. Responses will be queued.', 'warning');
  } else {
    showToast('Flaky network mode activated. Requests might timeout.', 'warning');
  }
}

// Toast Notifications Helper
function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>⚡</span> <span>${message}</span>`;
  toastContainer.appendChild(toast);

  // Remove toast after 4s
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// Fetch available skills from backend
async function fetchSkills() {
  try {
    const res = await fetch('/api/skills');
    skills = await res.json();
  } catch (err) {
    showToast('Error loading skills metadata.', 'error');
  }
}

// Refresh all local data (estimates, history, charts) from server (or merge offline)
async function refreshData() {
  try {
    // 1. Fetch current estimates from server
    const resEst = await fetch(`/api/student/${currentStudent}/estimate`);
    const dataEst = await resEst.json();
    estimates = dataEst.estimates;

    // 2. Fetch history from server
    const resHist = await fetch(`/api/student/${currentStudent}/history`);
    const dataHist = await resHist.json();
    studentHistory = dataHist.history;

    // 3. Incorporate offline queue items for local optimistic UI updates
    applyOfflineQueueOptimistically();

    // 4. Update UI Components
    updateDashboardUI();
    renderCharts();
  } catch (err) {
    console.error('Error fetching data from server', err);
    // If server fails (or offline on startup), fall back to offline simulation
    applyOfflineQueueOptimistically();
    updateDashboardUI();
    renderCharts();
  }
}

// Apply offline queued items to server state locally so graph/estimates match pending state
function applyOfflineQueueOptimistically() {
  // Filter queue for current student
  const studentQueued = syncQueue.filter(item => item.student_id === currentStudent);
  if (studentQueued.length === 0) return;

  // Merge histories
  const mergedHistory = [...studentHistory, ...studentQueued];
  
  // Recalculate estimates per skill
  for (const skillId in skills) {
    const skillHistory = mergedHistory.filter(r => r.skill_id === skillId);
    if (skillHistory.length > 0) {
      const computedState = calculateLocalBKT(skillHistory);
      estimates[skillId] = {
        skill_name: skills[skillId].name,
        mastery_probability: computedState.mastery_probability,
        correct_prediction: computedState.correct_prediction,
        recommendation: computedState.recommendation,
        response_count: skillHistory.length,
        is_unsynced: true // Flag to show it's locally modified
      };
    }
  }

  // Update history with locally queued items (unsynced indicator)
  studentHistory = [...studentHistory, ...studentQueued.map(q => ({ ...q, is_unsynced: true }))];
}

// Offline Queue persistence using localStorage
function loadQueue() {
  const data = localStorage.getItem('sparktrace_sync_queue');
  syncQueue = data ? JSON.parse(data) : [];
  updateQueueUI();
}

function saveQueue() {
  localStorage.setItem('sparktrace_sync_queue', JSON.stringify(syncQueue));
  updateQueueUI();
}

function updateQueueUI() {
  const count = syncQueue.length;
  queueCountBadge.textContent = `${count} pending`;
  
  if (count > 0) {
    syncNowBtn.disabled = false;
    queueCountBadge.classList.add('warning');
  } else {
    syncNowBtn.disabled = true;
    queueCountBadge.classList.remove('warning');
  }

  queueListContainer.innerHTML = '';
  if (count === 0) {
    queueListContainer.innerHTML = '<div class="empty-state">No pending offline responses. Ready to queue.</div>';
    return;
  }

  syncQueue.forEach((item, index) => {
    const timeText = new Date(item.timestamp).toLocaleTimeString();
    const itemEl = document.createElement('div');
    itemEl.className = 'queue-item';
    itemEl.innerHTML = `
      <div class="queue-item-left">
        <div class="queue-item-title">${skills[item.skill_id]?.name || item.skill_id}</div>
        <div class="queue-item-meta">${item.student_id} | RT: ${(item.response_time_ms / 1000).toFixed(1)}s | ${timeText}</div>
      </div>
      <div class="queue-item-right">
        <span class="badge ${item.correct ? 'correct' : 'incorrect'}">${item.correct ? 'Correct' : 'Incorrect'}</span>
        <button class="secondary-btn compact remove-queue-btn" data-index="${index}">&times;</button>
      </div>
    `;
    queueListContainer.appendChild(itemEl);
  });

  // Attach delete click handlers
  document.querySelectorAll('.remove-queue-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const index = parseInt(e.target.getAttribute('data-index'), 10);
      syncQueue.splice(index, 1);
      saveQueue();
      refreshData();
      showToast('Item removed from offline queue.', 'info');
    });
  });
}

// Generate Practice Question based on student's recommendation
let currentQuestionObj = null;
function generatePracticeQuestion() {
  // Find a skill that is NOT fully mastered, or pick the recommended skill from dashboard
  // We look at our current estimates and choose the recommended skill or the first unmastered skill
  let targetSkillId = 'addition_2d';
  
  // Find which skill is currently recommended
  // If addition_2d is completed, recommendation moves to subtraction_3d, etc.
  const activeSkills = Object.keys(estimates);
  if (activeSkills.length > 0) {
    // Find skill that has action NEXT_SKILL or has lowest mastery
    let minMastery = 1.0;
    for (const skillId of activeSkills) {
      const est = estimates[skillId];
      if (est.mastery_probability < 0.8 && est.mastery_probability < minMastery) {
        minMastery = est.mastery_probability;
        targetSkillId = skillId;
      }
    }
    
    // If all are mastered, default to fractions or subtraction for enrichment
    if (minMastery >= 0.8) {
      targetSkillId = 'fractions';
    }
  }

  const skillEst = estimates[targetSkillId] || { recommendation: { action: 'EASIER_QUESTION' } };
  const difficulty = skillEst.recommendation.action === 'EASIER_QUESTION' ? 'Easy' :
                     skillEst.recommendation.action === 'HARDER_QUESTION' ? 'Hard' : 'Medium';

  // Questions Database Generator
  const questionPool = {
    addition_2d: {
      Easy: [
        { text: "What is 10 + 5?", options: ["12", "15", "18", "13"], correct: 1 },
        { text: "What is 15 + 4?", options: ["17", "19", "21", "18"], correct: 1 }
      ],
      Medium: [
        { text: "What is 43 + 28?", options: ["61", "73", "71", "68"], correct: 2 },
        { text: "What is 35 + 47?", options: ["82", "72", "85", "79"], correct: 0 }
      ],
      Hard: [
        { text: "What is 89 + 97?", options: ["186", "176", "184", "192"], correct: 0 },
        { text: "What is 76 + 85?", options: ["151", "161", "156", "171"], correct: 1 }
      ]
    },
    subtraction_3d: {
      Easy: [
        { text: "What is 300 - 100?", options: ["200", "150", "250", "100"], correct: 0 }
      ],
      Medium: [
        { text: "What is 582 - 247?", options: ["325", "345", "335", "315"], correct: 2 }
      ],
      Hard: [
        { text: "What is 904 - 679?", options: ["225", "235", "215", "245"], correct: 0 }
      ]
    },
    division_long: {
      Easy: [
        { text: "What is 80 / 4?", options: ["15", "20", "25", "30"], correct: 1 }
      ],
      Medium: [
        { text: "What is 364 / 7?", options: ["48", "54", "52", "62"], correct: 2 }
      ],
      Hard: [
        { text: "What is 1248 / 16?", options: ["78", "82", "76", "68"], correct: 0 }
      ]
    },
    fractions: {
      Easy: [
        { text: "What is 1/2 + 1/4?", options: ["2/6", "3/4", "1/8", "2/4"], correct: 1 }
      ],
      Medium: [
        { text: "What is 3/5 + 2/3?", options: ["5/8", "19/15", "17/15", "5/15"], correct: 1 }
      ],
      Hard: [
        { text: "What is 5/12 - 7/18?", options: ["1/36", "1/72", "1/18", "2/6"], correct: 0 }
      ]
    }
  };

  const pool = questionPool[targetSkillId]?.[difficulty] || questionPool['addition_2d']['Medium'];
  const randomIndex = Math.floor(Math.random() * pool.length);
  const qObj = pool[randomIndex];

  currentQuestionObj = {
    ...qObj,
    skill_id: targetSkillId,
    difficulty
  };

  // Update simulator UI
  simSkillBadge.textContent = skills[targetSkillId]?.name || targetSkillId;
  qDifficultyLevel.textContent = difficulty;
  qDifficultyLevel.className = `q-difficulty ${difficulty.toLowerCase()}`;
  qSkillId.textContent = targetSkillId;
  qText.textContent = qObj.text;

  optionsContainer.innerHTML = '';
  qObj.options.forEach((opt, idx) => {
    const btn = document.createElement('div');
    btn.className = 'option-btn';
    btn.textContent = opt;
    optionsContainer.appendChild(btn);
  });
}

// Generate client-side GUID fallback
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// Submit Answer handler
async function submitAnswer(forceCorrect) {
  if (!currentQuestionObj) return;

  const rtMs = parseInt(rtSlider.value, 10);
  const uuid = generateUUID();
  const timestamp = new Date().toISOString();

  // Color correct option in Simulator
  const buttons = optionsContainer.querySelectorAll('.option-btn');
  buttons.forEach((btn, idx) => {
    if (idx === currentQuestionObj.correct) {
      btn.classList.add(forceCorrect ? 'selected-correct' : 'option-btn');
    } else if (!forceCorrect && idx === (currentQuestionObj.correct === 0 ? 1 : 0)) {
      btn.classList.add('selected-incorrect');
    }
  });

  const payload = {
    uuid,
    student_id: currentStudent,
    skill_id: currentQuestionObj.skill_id,
    correct: forceCorrect,
    response_time_ms: rtMs,
    timestamp
  };

  // Temporarily disable buttons
  submitCorrectBtn.disabled = true;
  submitIncorrectBtn.disabled = true;

  if (networkMode === 'offline') {
    // Queue offline
    setTimeout(() => {
      syncQueue.push(payload);
      saveQueue();
      showToast('Offline Mode: Submission queued in LocalStorage.', 'warning');
      refreshData();
      resetSimulatorUI();
    }, 400);
  } else if (networkMode === 'flaky') {
    // Flaky simulation: 50% packet drop
    const willFail = Math.random() < 0.50;
    showToast('Flaky Network: Sending request...', 'info');

    setTimeout(() => {
      if (willFail) {
        syncQueue.push(payload);
        saveQueue();
        showToast('Flaky Network Error: Gateway Timeout. Queued locally.', 'error');
        refreshData();
        resetSimulatorUI();
      } else {
        postToServer(payload);
      }
    }, 1000); // 1 second simulated latency
  } else {
    // Online mode
    postToServer(payload);
  }
}

async function postToServer(payload) {
  try {
    const res = await fetch('/api/response', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.status === 201 || res.status === 200) {
      const data = await res.json();
      if (data.status === 'duplicate_ignored') {
        showToast('Server: Duplicate UUID ignored.', 'info');
      } else {
        showToast('Server: Accuracy logged and model updated.', 'success');
      }
      await refreshData();
      resetSimulatorUI();
    } else {
      throw new Error('Server returned error status');
    }
  } catch (err) {
    // Failover queue
    syncQueue.push(payload);
    saveQueue();
    showToast('Connection failed. Saved to offline queue.', 'error');
    await refreshData();
    resetSimulatorUI();
  }
}

function resetSimulatorUI() {
  submitCorrectBtn.disabled = false;
  submitIncorrectBtn.disabled = false;
  generatePracticeQuestion();
}

// Auto-Sync trigger when returning online
async function autoSync() {
  if (syncQueue.length > 0) {
    showToast(`Online transition: Syncing ${syncQueue.length} queued responses...`, 'info');
    await processSyncQueue();
  }
}

// Process local queue
async function processSyncQueue() {
  if (syncQueue.length === 0) return;
  
  syncNowBtn.disabled = true;
  syncNowBtn.textContent = 'Syncing...';

  const initialCount = syncQueue.length;
  let successCount = 0;
  const failedQueue = [];

  for (const item of syncQueue) {
    try {
      // If flaky network fails during sync, we must exit early
      if (networkMode === 'offline') {
        failedQueue.push(item);
        continue;
      }
      if (networkMode === 'flaky' && Math.random() < 0.3) {
        throw new Error('Simulated packet drop during sync batch');
      }

      const res = await fetch('/api/response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      if (res.status === 201 || res.status === 200) {
        successCount++;
      } else {
        failedQueue.push(item);
      }
    } catch (err) {
      console.error('Failed to sync item:', item.uuid, err);
      failedQueue.push(item);
    }
  }

  syncQueue = failedQueue;
  saveQueue();
  await refreshData();

  syncNowBtn.textContent = 'Sync Queue';
  if (successCount === initialCount) {
    showToast(`Sync completed! ${successCount} items uploaded.`, 'success');
  } else if (successCount > 0) {
    showToast(`Sync partial: ${successCount} synced, ${failedQueue.length} failed.`, 'warning');
  } else {
    showToast(`Sync failed. Network is unavailable.`, 'error');
  }
}

// Update the left dashboard HTML based on current state
function updateDashboardUI() {
  // Update Statistics
  let masteredCount = 0;
  let totalAttempts = 0;
  let sumTime = 0;
  let timeCount = 0;

  for (const skillId in estimates) {
    const est = estimates[skillId];
    if (est.mastery_probability >= 0.8) masteredCount++;
    totalAttempts += est.response_count || 0;
  }

  studentHistory.forEach(r => {
    if (r.response_time_ms) {
      sumTime += r.response_time_ms;
      timeCount++;
    }
  });

  statMastered.textContent = `${masteredCount} / 4`;
  statAttempts.textContent = totalAttempts;
  statAvgTime.textContent = timeCount > 0 ? `${(sumTime / timeCount / 1000).toFixed(1)}s` : '0.0s';

  // Render Skill Cards Grid
  skillsContainer.innerHTML = '';
  for (const skillId in estimates) {
    const est = estimates[skillId];
    const skillMeta = skills[skillId] || { difficulty: 'Easy' };
    const pMasteryPercent = Math.round(est.mastery_probability * 100);
    const pSuccessPercent = Math.round(est.correct_prediction * 100);
    const rec = est.recommendation;
    const isUnsynced = est.is_unsynced;

    const card = document.createElement('div');
    card.className = `skill-card ${isUnsynced ? 'unsynced' : ''}`;
    if (isUnsynced) {
      card.style.borderLeft = '3px dashed var(--warning)';
    }

    card.innerHTML = `
      <div class="skill-info">
        <div class="skill-name">${est.skill_name} ${isUnsynced ? '<span style="color: var(--warning); font-size:10px;">(Unsaved)</span>' : ''}</div>
        <div class="skill-meta">
          <span class="badge ${skillMeta.difficulty.toLowerCase()}">${skillMeta.difficulty}</span>
          <span style="font-size:11px; color:var(--text-muted)">Attempts: ${est.response_count}</span>
        </div>
      </div>
      <div class="skill-progress-container">
        <div class="progress-label-row">
          <span class="progress-title">Mastery Estimate P(L)</span>
          <span class="progress-percentage">${pMasteryPercent}%</span>
        </div>
        <div class="progress-bar-bg">
          <div class="progress-bar-fill" style="width: ${pMasteryPercent}%"></div>
        </div>
        <div style="font-size:10px; color:var(--text-secondary); margin-top:2px;">
          Next question success prob P(Correct): <strong>${pSuccessPercent}%</strong>
        </div>
      </div>
      <div class="skill-recommendation-box">
        <span class="rec-title">Next Step</span>
        <span class="rec-badge ${rec.action}">${rec.action.replace('_', ' ')}</span>
      </div>
    `;
    skillsContainer.appendChild(card);
  }
}

// Render/Refresh Chart.js Progress Chart
function renderCharts() {
  const ctx = document.getElementById('progressChart').getContext('2d');
  
  if (chartInstance) {
    chartInstance.destroy();
  }

  // Generate data labels and datasets based on chronological studentHistory
  // We want to trace P(L) at each historical attempt for each skill
  const skillDatasets = {};
  
  // Initialize datasets for each skill
  for (const skillId in skills) {
    skillDatasets[skillId] = {
      label: skills[skillId].name,
      data: [],
      borderColor: skillId === 'addition_2d' ? '#6366f1' :
                   skillId === 'subtraction_3d' ? '#f59e0b' :
                   skillId === 'division_long' ? '#f43f5e' : '#10b981',
      tension: 0.2,
      borderWidth: 2.5,
      pointRadius: 4,
      pointBackgroundColor: [],
      pointBorderColor: [],
      pointStyle: []
    };
  }

  // Calculate chronological BKT curve progression
  const skillHistories = {};
  for (const skillId in skills) {
    skillHistories[skillId] = [];
  }

  // Sort studentHistory to process chronologically
  const sortedHistory = [...studentHistory].sort((a, b) => {
    if (!a.timestamp && !b.timestamp) return 0;
    if (!a.timestamp) return 1;
    if (!b.timestamp) return -1;
    return new Date(a.timestamp) - new Date(b.timestamp);
  });

  // Calculate step-by-step estimates
  const stepEstimates = [];
  
  // Track mastery state sequentially
  const runningStates = {};
  for (const skillId in skills) {
    runningStates[skillId] = BKT_PARAMS.p_l0;
  }

  sortedHistory.forEach((resp, stepIndex) => {
    const sId = resp.skill_id;
    if (!skills[sId]) return;

    // Run a single BKT step update on the running state
    const isCorrect = resp.correct;
    const rt = resp.response_time_ms;
    let pg = BKT_PARAMS.p_g;
    let ps = BKT_PARAMS.p_s;

    if (rt < 2000) {
      if (isCorrect) pg = 0.60;
      else ps = 0.40;
    } else if (rt > 20000) {
      if (isCorrect) pg = 0.10;
      else ps = 0.05;
    }

    let p_l = runningStates[sId];
    let p_l_given_obs = p_l;
    if (isCorrect) {
      p_l_given_obs = (p_l * (1 - ps)) / (p_l * (1 - ps) + (1 - p_l) * pg);
    } else {
      p_l_given_obs = (p_l * ps) / (p_l * ps + (1 - p_l) * (1 - pg));
    }
    const p_l_next = p_l_given_obs + (1 - p_l_given_obs) * BKT_PARAMS.p_t;
    runningStates[sId] = p_l_next;

    // Append to dataset data
    skillDatasets[sId].data.push({ x: stepIndex + 1, y: p_l_next });
    
    // Customize point markers (green for correct, red for incorrect, circle standard, dashed border for unsynced)
    skillDatasets[sId].pointBackgroundColor.push(isCorrect ? '#10b981' : '#f43f5e');
    skillDatasets[sId].pointBorderColor.push(resp.is_unsynced ? '#f59e0b' : '#ffffff');
    skillDatasets[sId].pointStyle.push(resp.is_unsynced ? 'rectRot' : 'circle');
  });

  // Filter out datasets with no attempts to clean up chart legend
  const activeDatasets = Object.values(skillDatasets).filter(d => d.data.length > 0);

  // If no data, add default placeholder line starting at p_l0
  if (activeDatasets.length === 0) {
    activeDatasets.push({
      label: "Mastery Threshold (Baseline)",
      data: [{ x: 1, y: BKT_PARAMS.p_l0 }],
      borderColor: '#64748b',
      borderDash: [5, 5],
      tension: 0,
      borderWidth: 1.5,
      pointRadius: 0
    });
  }

  chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      datasets: activeDatasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          type: 'linear',
          title: { display: true, text: 'Chronological Practice Attempts', color: '#64748b' },
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { stepSize: 1, precision: 0, color: '#94a3b8' }
        },
        y: {
          min: 0,
          max: 1.0,
          title: { display: true, text: 'Mastery Probability P(L)', color: '#64748b' },
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8', callback: (value) => `${Math.round(value * 100)}%` }
        }
      },
      plugins: {
        legend: {
          labels: { color: '#e2e8f0', font: { family: 'Plus Jakarta Sans', size: 11 } }
        },
        tooltip: {
          callbacks: {
            label: (context) => {
              const p = context.parsed.y;
              return `${context.dataset.label}: ${Math.round(p * 100)}% mastery`;
            }
          }
        }
      }
    }
  });
}

// Identical client-side BKT calculations for offline sync/queuing optimistic rendering
function calculateLocalBKT(history) {
  // Sort history
  const sorted = [...history].sort((a, b) => {
    if (!a.timestamp && !b.timestamp) return 0;
    if (!a.timestamp) return 1;
    if (!b.timestamp) return -1;
    return new Date(a.timestamp) - new Date(b.timestamp);
  });

  let p_l = BKT_PARAMS.p_l0;
  for (const resp of sorted) {
    const isCorrect = resp.correct;
    const rt = resp.response_time_ms;

    let pg = BKT_PARAMS.p_g;
    let ps = BKT_PARAMS.p_s;

    if (rt < 2000) {
      if (isCorrect) pg = 0.60;
      else ps = 0.40;
    } else if (rt > 20000) {
      if (isCorrect) pg = 0.10;
      else ps = 0.05;
    }

    let p_l_given_obs = p_l;
    if (isCorrect) {
      p_l_given_obs = (p_l * (1 - ps)) / (p_l * (1 - ps) + (1 - p_l) * pg);
    } else {
      p_l_given_obs = (p_l * ps) / (p_l * ps + (1 - p_l) * (1 - pg));
    }
    p_l = p_l_given_obs + (1 - p_l_given_obs) * BKT_PARAMS.p_t;
  }

  const p_correct_next = p_l * (1 - BKT_PARAMS.p_s) + (1 - p_l) * BKT_PARAMS.p_g;

  // Mock skills next skills for local recs
  const nextSkillMap = {
    addition_2d: 'subtraction_3d',
    subtraction_3d: 'division_long',
    division_long: 'fractions',
    fractions: null
  };

  let recommendation = {
    action: "MEDIUM_QUESTION",
    skill_id: history[0]?.skill_id
  };

  if (p_l < 0.40) {
    recommendation = { action: "EASIER_QUESTION", skill_id: history[0]?.skill_id };
  } else if (p_l >= 0.80) {
    const nextS = nextSkillMap[history[0]?.skill_id];
    if (nextS) {
      recommendation = { action: "NEXT_SKILL", skill_id: nextS };
    } else {
      recommendation = { action: "HARDER_QUESTION", skill_id: history[0]?.skill_id };
    }
  }

  return {
    mastery_probability: p_l,
    correct_prediction: p_correct_next,
    recommendation
  };
}
