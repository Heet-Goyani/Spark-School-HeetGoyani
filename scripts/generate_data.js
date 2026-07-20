import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Simple seedable random number generator for reproducibility (seeded with "heetg")
function createRandom(seedStr) {
  let h = 17957;
  for (let i = 0; i < seedStr.length; i++) {
    h = (h << 5) - h + seedStr.charCodeAt(i);
    h |= 0;
  }
  return function() {
    h = (h * 1664525 + 1013904223) | 0;
    return (h >>> 0) / 0xffffffff;
  };
}

const random = createRandom("heetg");

// Generate UUID v4 (mock helper to avoid importing uuid library in standalone script)
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = (random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function generateDataset() {
  const data = [];
  const baseTime = 1784534400000; // 2026-07-20 00:00:00 UTC

  // Student 1: Fast Learner (heetg_fast)
  // Learns quickly: transitions from incorrect to correct, response times drop
  let fastTime = baseTime;
  const fastUUIDs = [];
  for (let i = 0; i < 15; i++) {
    fastTime += 1000 * 60 * 5 + (random() * 60 * 1000 * 5); // ~5-10 minutes apart
    const isCorrect = i >= 4; // Starts correct after 4 questions
    const responseTime = isCorrect ? Math.max(3000, 15000 - i * 1000) : 12000 + (random() * 4000);
    const uuid = generateUUID();
    fastUUIDs.push(uuid);
    
    data.push({
      uuid,
      student_id: "fast_learner_heetg",
      skill_id: "addition_2d",
      correct: isCorrect,
      timestamp: new Date(fastTime).toISOString(),
      response_time_ms: Math.round(responseTime)
    });
  }

  // Student 2: Struggler/Plateaued (heetg_struggler)
  // High response times, low accuracy, doesn't improve
  let strugglerTime = baseTime;
  for (let i = 0; i < 15; i++) {
    strugglerTime += 1000 * 60 * 8 + (random() * 60 * 1000 * 5);
    const isCorrect = random() < 0.20; // Hard plateau, ~20% accuracy
    const responseTime = 20000 + (random() * 10000); // Takes a long time
    data.push({
      uuid: generateUUID(),
      student_id: "struggler_heetg",
      skill_id: "addition_2d",
      correct: isCorrect,
      timestamp: new Date(strugglerTime).toISOString(),
      response_time_ms: Math.round(responseTime)
    });
  }

  // Student 3: Guesser (heetg_guesser)
  // Low response times (1s), random guessing rate (25%), no improvement
  let guesserTime = baseTime;
  for (let i = 0; i < 15; i++) {
    guesserTime += 1000 * 60 * 2 + (random() * 60 * 1000);
    const isCorrect = random() < 0.25; // 25% guess rate
    const responseTime = 600 + (random() * 600); // 0.6 - 1.2 seconds (very fast)
    data.push({
      uuid: generateUUID(),
      student_id: "guesser_heetg",
      skill_id: "addition_2d",
      correct: isCorrect,
      timestamp: new Date(guesserTime).toISOString(),
      response_time_ms: Math.round(responseTime)
    });
  }

  // Student 4: Careless Slipper (heetg_slipper)
  // High initial mastery, but slips if clicking too fast
  let slipperTime = baseTime;
  for (let i = 0; i < 15; i++) {
    slipperTime += 1000 * 60 * 6 + (random() * 60 * 1000 * 4);
    // Normally correct, but occasionally slips if response time is fast
    const responseTime = random() < 0.15 ? 800 + (random() * 400) : 4000 + (random() * 3000);
    const isCorrect = responseTime > 1500; // Incorrect if response time is < 1.5s
    data.push({
      uuid: generateUUID(),
      student_id: "careless_slipper_heetg",
      skill_id: "addition_2d",
      correct: isCorrect,
      timestamp: new Date(slipperTime).toISOString(),
      response_time_ms: Math.round(responseTime)
    });
  }

  // DELIBERATE IMPERFECTION 1: Duplicate submissions (same UUID, student, and timestamp)
  // Simulates network retry duplicate
  const dupIndex = Math.floor(random() * fastUUIDs.length);
  const dupUUID = fastUUIDs[dupIndex];
  const originalRecord = data.find(r => r.uuid === dupUUID);
  if (originalRecord) {
    data.push({ ...originalRecord }); // Exact duplicate
  }

  // DELIBERATE IMPERFECTION 2: Missing timestamps
  // Simulates offline log sync without local clock sync or clock corruption
  for (let i = 0; i < 3; i++) {
    const idx = Math.floor(random() * data.length);
    data[idx].timestamp = null; // null timestamp
  }

  // DELIBERATE IMPERFECTION 3: Implausible response pattern
  // E.g., multiple answers within less than 2 seconds for a student who normally takes longer
  let implausibleTime = baseTime + 1000 * 60 * 60 * 5; // 5 hours later
  for (let i = 0; i < 5; i++) {
    data.push({
      uuid: generateUUID(),
      student_id: "struggler_heetg",
      skill_id: "addition_2d",
      correct: true,
      timestamp: new Date(implausibleTime + i * 200).toISOString(), // 200ms spacing!
      response_time_ms: 150
    });
  }

  return data;
}

const dataset = generateDataset();
const outputDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

fs.writeFileSync(
  path.join(outputDir, 'responses.json'),
  JSON.stringify(dataset, null, 2)
);

console.log(`Generated synthetic dataset with ${dataset.length} records in data/responses.json`);
