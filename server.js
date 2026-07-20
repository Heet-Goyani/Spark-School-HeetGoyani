import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Paths
const DATA_DIR = path.join(__dirname, 'data');
const SEED_FILE = path.join(DATA_DIR, 'responses.json');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// Initialize database
function initDB() {
  if (!fs.existsSync(DB_FILE)) {
    if (fs.existsSync(SEED_FILE)) {
      fs.copyFileSync(SEED_FILE, DB_FILE);
      console.log('Database initialized from seed responses.');
    } else {
      fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2));
      console.log('Database initialized as empty.');
    }
  }
}
initDB();

// Read/Write helper functions
function readDB() {
  try {
    const data = fs.readFileSync(DB_FILE, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading database:', err);
    return [];
  }
}

function writeDB(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Error writing database:', err);
  }
}

// BKT Model Parameters
const BKT_PARAMS = {
  p_l0: 0.20,  // Initial mastery probability
  p_t: 0.15,   // Learning transition rate (probability of moving to mastered after attempt)
  p_g: 0.20,   // Standard guess probability (correct answer if not mastered)
  p_s: 0.10    // Standard slip probability (incorrect answer if mastered)
};

// Available Skills Metadata
const SKILLS = {
  addition_2d: { name: "Double Digit Addition", difficulty: "Easy", nextSkill: "subtraction_3d" },
  subtraction_3d: { name: "Three Digit Subtraction", difficulty: "Medium", nextSkill: "division_long" },
  division_long: { name: "Long Division", difficulty: "Hard", nextSkill: "fractions" },
  fractions: { name: "Fractions & Decimals", difficulty: "Hard", nextSkill: null }
};

/**
 * Calculates student's current BKT state based on response history
 * @param {Array} history - chronological responses for a single skill
 */
function calculateBKTState(history) {
  // Sort history chronologically: handle null/missing timestamps by preserving order
  const sortedHistory = [...history].sort((a, b) => {
    if (!a.timestamp && !b.timestamp) return 0;
    if (!a.timestamp) return 1; // Put missing timestamps at the end or maintain order
    if (!b.timestamp) return -1;
    return new Date(a.timestamp) - new Date(b.timestamp);
  });

  let p_l = BKT_PARAMS.p_l0; // Start with initial mastery
  let final_pg = BKT_PARAMS.p_g;
  let final_ps = BKT_PARAMS.p_s;

  for (const resp of sortedHistory) {
    const isCorrect = resp.correct;
    const rt = resp.response_time_ms;

    // Adjust Guess and Slip dynamically based on response time (RT-BKT)
    let pg = BKT_PARAMS.p_g;
    let ps = BKT_PARAMS.p_s;

    if (rt < 2000) {
      // Very fast response
      if (isCorrect) {
        pg = 0.60; // High chance of a lucky guess
      } else {
        ps = 0.40; // High chance of a rapid-click slip (careless mistake)
      }
    } else if (rt > 20000) {
      // Very slow, high effort response
      if (isCorrect) {
        pg = 0.10; // Unlikely to be a guess; they worked hard and got it correct
      } else {
        ps = 0.05; // Unlikely to be a slip; they worked hard but still failed (genuine gap)
      }
    }

    final_pg = pg;
    final_ps = ps;

    // Bayesian Update
    let p_l_given_obs = p_l;
    if (isCorrect) {
      // P(L | Correct) = (P(L) * (1 - S)) / (P(L) * (1 - S) + (1 - P(L)) * G)
      p_l_given_obs = (p_l * (1 - ps)) / (p_l * (1 - ps) + (1 - p_l) * pg);
    } else {
      // P(L | Incorrect) = (P(L) * S) / (P(L) * S + (1 - P(L)) * (1 - G))
      p_l_given_obs = (p_l * ps) / (p_l * ps + (1 - p_l) * (1 - pg));
    }

    // Transition Step (Learning step)
    // P(L_next) = P(L | obs) + (1 - P(L | obs)) * T
    p_l = p_l_given_obs + (1 - p_l_given_obs) * BKT_PARAMS.p_t;
  }

  // Next-step prediction (likelihood of answering correct on standard next question)
  const p_correct_next = p_l * (1 - BKT_PARAMS.p_s) + (1 - p_l) * BKT_PARAMS.p_g;

  // Recommendation logic based on mastery estimate
  let recommendation = {
    action: "MEDIUM_QUESTION",
    description: "Recommend a standard practice problem to reinforce learning.",
    skill_id: history[0]?.skill_id
  };

  if (p_l < 0.40) {
    recommendation = {
      action: "EASIER_QUESTION",
      description: "Recommend an easier, guided review question to build confidence.",
      skill_id: history[0]?.skill_id
    };
  } else if (p_l >= 0.80) {
    const nextSkillId = SKILLS[history[0]?.skill_id]?.nextSkill;
    if (nextSkillId) {
      recommendation = {
        action: "NEXT_SKILL",
        description: `Skill mastered! Recommend transitioning to the next skill: ${SKILLS[nextSkillId].name}.`,
        skill_id: nextSkillId
      };
    } else {
      recommendation = {
        action: "HARDER_QUESTION",
        description: "Skill mastered! Recommend a challenge question for enrichment.",
        skill_id: history[0]?.skill_id
      };
    }
  }

  return {
    mastery_probability: p_l,
    correct_prediction: p_correct_next,
    recommendation
  };
}

// REST Endpoints

// 1. Submit a student response (POST /api/response)
app.post('/api/response', (req, res) => {
  const { uuid, student_id, skill_id, correct, response_time_ms, timestamp } = req.body;

  if (!student_id || !skill_id || correct === undefined || response_time_ms === undefined) {
    return res.status(400).json({ error: 'Missing required parameters.' });
  }

  const db = readDB();

  // Handle duplicate submissions via transaction UUID
  const txUuid = uuid || `server-gen-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const duplicate = db.find(r => r.uuid === txUuid);

  if (duplicate) {
    console.log(`Duplicate response detected for UUID: ${txUuid}. Skipping insert.`);
    // Recompute current state and return
    const studentHistory = db.filter(r => r.student_id === student_id && r.skill_id === skill_id);
    const state = calculateBKTState(studentHistory);
    return res.status(200).json({
      status: 'duplicate_ignored',
      student_id,
      skill_id,
      ...state
    });
  }

  // Create response record
  const newResponse = {
    uuid: txUuid,
    student_id,
    skill_id,
    correct: !!correct,
    response_time_ms: parseInt(response_time_ms, 10),
    timestamp: timestamp || new Date().toISOString()
  };

  // Check for implausible rapid input (less than 500ms from the last response of this student)
  const studentHistory = db.filter(r => r.student_id === student_id);
  if (studentHistory.length > 0) {
    const lastResponse = [...studentHistory].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
    if (lastResponse && lastResponse.timestamp && newResponse.timestamp) {
      const diff = new Date(newResponse.timestamp) - new Date(lastResponse.timestamp);
      if (diff >= 0 && diff < 500) {
        console.warn(`[WARNING] Implausible response pattern detected for student ${student_id}. Gap: ${diff}ms. Flagged.`);
        newResponse.implausible_pattern = true;
      }
    }
  }

  // Save to database
  db.push(newResponse);
  writeDB(db);

  // Compute updated estimate
  const updatedHistory = db.filter(r => r.student_id === student_id && r.skill_id === skill_id);
  const state = calculateBKTState(updatedHistory);

  res.status(201).json({
    status: 'success',
    student_id,
    skill_id,
    added_response: newResponse,
    ...state
  });
});

// 2. GET current per-skill estimate snapshot (GET /api/student/:id/estimate)
app.get('/api/student/:id/estimate', (req, res) => {
  const studentId = req.params.id;
  const db = readDB();

  const studentResponses = db.filter(r => r.student_id === studentId);
  if (studentResponses.length === 0) {
    // Return initial BKT parameters for a new/unseen student
    const defaultEstimate = {};
    for (const skillId in SKILLS) {
      defaultEstimate[skillId] = {
        skill_name: SKILLS[skillId].name,
        mastery_probability: BKT_PARAMS.p_l0,
        correct_prediction: BKT_PARAMS.p_l0 * (1 - BKT_PARAMS.p_s) + (1 - BKT_PARAMS.p_l0) * BKT_PARAMS.p_g,
        response_count: 0,
        recommendation: {
          action: "EASIER_QUESTION",
          description: "No history found. Recommend an easy starting question.",
          skill_id: skillId
        }
      };
    }
    return res.json({ student_id: studentId, estimates: defaultEstimate });
  }

  // Group responses by skill
  const skillGroups = {};
  for (const skillId in SKILLS) {
    skillGroups[skillId] = studentResponses.filter(r => r.skill_id === skillId);
  }

  const estimates = {};
  for (const skillId in SKILLS) {
    const history = skillGroups[skillId];
    if (history.length === 0) {
      estimates[skillId] = {
        skill_name: SKILLS[skillId].name,
        mastery_probability: BKT_PARAMS.p_l0,
        correct_prediction: BKT_PARAMS.p_l0 * (1 - BKT_PARAMS.p_s) + (1 - BKT_PARAMS.p_l0) * BKT_PARAMS.p_g,
        response_count: 0,
        recommendation: {
          action: "EASIER_QUESTION",
          description: "No history found. Recommend an easy starting question.",
          skill_id: skillId
        }
      };
    } else {
      const state = calculateBKTState(history);
      estimates[skillId] = {
        skill_name: SKILLS[skillId].name,
        ...state,
        response_count: history.length
      };
    }
  }

  res.json({
    student_id: studentId,
    estimates
  });
});

// 3. GET student history (GET /api/student/:id/history)
app.get('/api/student/:id/history', (req, res) => {
  const studentId = req.params.id;
  const db = readDB();
  const studentResponses = db.filter(r => r.student_id === studentId);
  
  // Sort history chronologically
  const sorted = [...studentResponses].sort((a, b) => {
    if (!a.timestamp && !b.timestamp) return 0;
    if (!a.timestamp) return 1;
    if (!b.timestamp) return -1;
    return new Date(a.timestamp) - new Date(b.timestamp);
  });

  res.json({
    student_id: studentId,
    history: sorted
  });
});

// 4. GET available skills (GET /api/skills)
app.get('/api/skills', (req, res) => {
  res.json(SKILLS);
});

// 5. Reset DB to seed dataset (POST /api/reset)
app.post('/api/reset', (req, res) => {
  try {
    if (fs.existsSync(SEED_FILE)) {
      fs.copyFileSync(SEED_FILE, DB_FILE);
      console.log('Database reset to seed data.');
      res.json({ status: 'success', message: 'Database reset to seed responses.' });
    } else {
      fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2));
      res.json({ status: 'success', message: 'Database cleared (no seed file found).' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset database.' });
  }
});

// Serve frontend static files
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
