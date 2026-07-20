import assert from 'assert';

async function runTests() {
  console.log('🚀 Starting API Integration and BKT Verification Tests...');
  const baseUrl = 'http://localhost:3000';

  try {
    // Test 1: Get Initial Student Estimate
    console.log('\n--- Test 1: Retrieve Estimates for student ---');
    const resEstimate = await fetch(`${baseUrl}/api/student/fast_learner_heetg/estimate`);
    assert.strictEqual(resEstimate.status, 200, 'Estimates endpoint should return 200 OK');
    const dataEst = await resEstimate.json();
    assert.strictEqual(dataEst.student_id, 'fast_learner_heetg', 'Should return metrics for correct student');
    assert.ok(dataEst.estimates.addition_2d, 'addition_2d estimate should be present');
    console.log(`✅ Success: Fetched estimates. Current Double Digit Addition mastery: ${Math.round(dataEst.estimates.addition_2d.mastery_probability * 100)}%`);

    // Test 2: Submit a response (Online Mode)
    console.log('\n--- Test 2: Submit a student response ---');
    const txUuid = `test-tx-${Date.now()}`;
    const payload = {
      uuid: txUuid,
      student_id: 'fast_learner_heetg',
      skill_id: 'addition_2d',
      correct: true,
      response_time_ms: 6000, // standard response time
      timestamp: new Date().toISOString()
    };

    const resSubmit = await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(resSubmit.status, 201, 'Submitting a response should return 201 Created');
    const dataSub = await resSubmit.json();
    assert.strictEqual(dataSub.status, 'success', 'Submission status should be success');
    assert.ok(dataSub.mastery_probability, 'Should return updated mastery probability');
    console.log(`✅ Success: Answer submitted. Updated mastery: ${Math.round(dataSub.mastery_probability * 100)}%`);
    console.log(`Suggested Next Action: ${dataSub.recommendation.action} (${dataSub.recommendation.description})`);

    // Test 3: IDEMPOTENCY - Submit same response (Duplicate UUID)
    console.log('\n--- Test 3: Verify duplicate submission prevention ---');
    const resDup = await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(resDup.status, 200, 'Submitting duplicate UUID should return 200 OK');
    const dataDup = await resDup.json();
    assert.strictEqual(dataDup.status, 'duplicate_ignored', 'Duplicate should be marked as ignored');
    console.log('✅ Success: Idempotent duplicate check passed. Duplicate was ignored.');

    // Test 4: IMPLAUSIBLE RESPONSE PATTERNS - Rapid consecutive submits
    console.log('\n--- Test 4: Submit rapid implausible responses ---');
    const firstTx = `rapid-1-${Date.now()}`;
    const secondTx = `rapid-2-${Date.now()}`;
    
    // First submit
    await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uuid: firstTx,
        student_id: 'fast_learner_heetg',
        skill_id: 'addition_2d',
        correct: true,
        response_time_ms: 1000,
        timestamp: new Date().toISOString()
      })
    });

    // Immediate second submit (10ms difference)
    const resRapid = await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uuid: secondTx,
        student_id: 'fast_learner_heetg',
        skill_id: 'addition_2d',
        correct: true,
        response_time_ms: 100,
        timestamp: new Date().toISOString()
      })
    });
    
    const dataRapid = await resRapid.json();
    assert.ok(dataRapid.added_response.implausible_pattern, 'Second rapid response should be flagged as implausible pattern');
    console.log('✅ Success: Rapid response flagged correctly. Student click-spam protection working.');

    // Test 5: Response Time Adjusted BKT Verification (RT-BKT)
    console.log('\n--- Test 5: Verify Response-Time Adjusted BKT heuristics ---');
    // If a student submits a correct response very fast (<2s), pg is adjusted to 0.60
    // Let's create a new student to test this cleanly
    const testStudent = `rt_tester_${Date.now()}`;
    
    // Fast correct response
    const resFast = await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uuid: `fast-c-${Date.now()}`,
        student_id: testStudent,
        skill_id: 'addition_2d',
        correct: true,
        response_time_ms: 800, // <2 seconds, guess
        timestamp: new Date().toISOString()
      })
    });
    const dataFast = await resFast.json();
    const fastMastery = dataFast.mastery_probability;

    // Reset database to ensure clean baseline for second test
    await fetch(`${baseUrl}/api/reset`, { method: 'POST' });

    // Normal speed correct response
    const resNormal = await fetch(`${baseUrl}/api/response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uuid: `norm-c-${Date.now()}`,
        student_id: testStudent,
        skill_id: 'addition_2d',
        correct: true,
        response_time_ms: 8000, // 8 seconds, normal effort
        timestamp: new Date().toISOString()
      })
    });
    const dataNormal = await resNormal.json();
    const normalMastery = dataNormal.mastery_probability;

    console.log(`Fast Correct Mastery: ${fastMastery.toFixed(4)}`);
    console.log(`Normal Correct Mastery: ${normalMastery.toFixed(4)}`);
    assert.ok(normalMastery > fastMastery, 'A normal-speed correct answer should increase mastery MORE than a rapid/guessed correct answer');
    console.log('✅ Success: RT-BKT successfully discounted the fast answer (treated as guess).');

    console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY! The system is solid.');
  } catch (err) {
    console.error('❌ Test execution failed:', err);
    process.exit(1);
  }
}

runTests();
