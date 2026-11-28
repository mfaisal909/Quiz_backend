/* eslint-disable no-console */
const BASE = process.env.API_URL || 'http://127.0.0.1:5000/api';
const FILE_BASE = BASE.replace(/\/api\/?$/, '');
const TEACHER_EMAIL = process.env.SEED_TEACHER_EMAIL || 'teacher@university.edu';
const TEACHER_PASSWORD = process.env.SEED_TEACHER_PASSWORD || 'Teacher@12345';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@university.edu';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
let checks = 0;

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
  checks += 1;
  console.log(`  [ok] ${message}`);
}

async function request(path, { method = 'GET', token, body, expected } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (expected) {
    if (!expected.includes(response.status)) {
      throw new Error(
        `${method} ${path} expected ${expected.join('/')} but received ${response.status}: ${JSON.stringify(payload)}`
      );
    }
  } else if (!response.ok) {
    throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return { status: response.status, data: payload };
}

async function requestForm(path, formData, { method = 'POST', token, expected } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${BASE}${path}`, { method, headers, body: formData });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (expected) {
    if (!expected.includes(response.status)) {
      throw new Error(
        `${method} ${path} expected ${expected.join('/')} but received ${response.status}: ${JSON.stringify(payload)}`
      );
    }
  } else if (!response.ok) {
    throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return { status: response.status, data: payload };
}

async function login(email, password) {
  const { data } = await request('/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  return data.data.token;
}

async function main() {
  console.log(`\nSmart Quiz API smoke test -> ${BASE}\n`);
  const now = Date.now();
  const workflowStudentEmail = `workflow.student.${now}@university.edu`;

  console.log('1. Health and authentication');
  await request('/health');
  assert(true, 'health endpoint responds');
  const teacherToken = await login(TEACHER_EMAIL, TEACHER_PASSWORD);
  assert(Boolean(teacherToken), 'teacher can log in');
  const legacyAdminToken = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  assert(Boolean(legacyAdminToken), 'legacy admin can log in');
  const workflowStudent = await request('/users', {
    method: 'POST',
    token: teacherToken,
    body: {
      name: 'Workflow Test Student',
      email: workflowStudentEmail,
      password: 'WorkflowPass@123',
      studentId: `WORKFLOW-${now}`,
      university: 'Test University',
      department: 'Testing',
      semester: '1',
      section: 'A',
      subjectName: 'Quality Assurance'
    }
  });
  const workflowStudentId = workflowStudent.data.data.user.id;
  const studentToken = await login(workflowStudentEmail, 'WorkflowPass@123');
  assert(Boolean(studentToken), 'student can log in');
  await request('/auth/login', {
    method: 'POST',
    body: { email: TEACHER_EMAIL, password: 'wrong-password' },
    expected: [401]
  });
  assert(true, 'invalid login is rejected with 401');

  const me = await request('/auth/me', { token: teacherToken });
  assert(me.data.data.user.role === 'teacher', 'teacher /me returns teacher role');
  const legacyMe = await request('/auth/me', { token: legacyAdminToken });
  assert(legacyMe.data.data.user.role === 'admin', 'legacy admin /me returns admin role');

  console.log('\n2. Role-based authorization');
  await request('/teacher/dashboard', { token: studentToken, expected: [403] });
  assert(true, 'student cannot access teacher dashboard');
  await request('/admin/dashboard', { token: studentToken, expected: [403] });
  assert(true, 'student cannot access legacy admin dashboard');
  await request('/users', { token: studentToken, expected: [403] });
  assert(true, 'student cannot list users');
  await request('/quizzes/teacher/my-quizzes', { token: studentToken, expected: [403] });
  assert(true, 'student cannot access teacher quiz management');
  await request('/results/teacher/all-results', { token: studentToken, expected: [403] });
  assert(true, 'student cannot access teacher results');
  await request('/quizzes/student/available', { token: teacherToken, expected: [403] });
  assert(true, 'teacher cannot access student quiz listing');
  const teacherDashboard = await request('/teacher/dashboard', { token: teacherToken });
  assert(Boolean(teacherDashboard.data.data.stats), 'teacher can access teacher dashboard');
  await request('/admin/dashboard', { token: teacherToken });
  assert(true, 'teacher can access legacy admin dashboard alias');
  const myQuizzes = await request('/quizzes/teacher/my-quizzes', { token: teacherToken });
  assert(Array.isArray(myQuizzes.data.data.quizzes), 'teacher can list owned quizzes');

  console.log('\n3. Teacher creates and manages a quiz');
  const quizTitle = `API Smoke Quiz ${now}`;
  const created = await request('/quizzes', {
    method: 'POST',
    token: teacherToken,
    body: {
      title: quizTitle,
      description: 'Automated smoke test quiz',
      subject: 'Quality Assurance',
      subjectName: 'Quality Assurance',
      subjectCode: 'QA-101',
      university: 'Test University',
       department: 'Testing',
       semester: '1',
       section: 'A',
       durationMinutes: 10,
      totalMarks: 15,
      passingMarks: 8,
      negativeMarking: false,
      startTime: new Date(now - 60 * 60 * 1000).toISOString(),
      endTime: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
      shuffleQuestions: false,
      shuffleOptions: false,
      maxViolations: 5,
      attemptsAllowed: 1,
      showCorrectAnswers: true,
      instructions: 'Smoke test instructions'
    }
  });
  const quizId = created.data.data.quiz.id;
  const quizSecretCode = created.data.data.quiz.secretCode;
  assert(Boolean(quizId), 'quiz created');
  assert(Boolean(quizSecretCode), 'quiz secret code generated');

  const questionPayloads = [
    {
      text: 'Smoke test question one?',
      options: ['Correct A', 'Wrong B', 'Wrong C'],
      correctOptionIndex: 0,
      explanation: 'A is correct.'
    },
    {
      text: 'Smoke test question two?',
      options: ['Wrong A', 'Correct B', 'Wrong C'],
      correctOptionIndex: 1,
      explanation: 'B is correct.'
    },
    {
      text: 'Smoke test question three?',
      options: ['Wrong A', 'Wrong B', 'Correct C'],
      correctOptionIndex: 2,
      explanation: 'C is correct.'
    }
  ];

  const questionIds = [];
  for (const payload of questionPayloads) {
    const response = await request(`/quizzes/${quizId}/questions`, {
      method: 'POST',
      token: teacherToken,
      body: payload
    });
    questionIds.push(response.data.data.question.id);
  }
  assert(questionIds.length === 3, 'three questions added');

  const updatedQuestion = await request(`/questions/${questionIds[0]}`, {
    method: 'PUT',
    token: teacherToken,
    body: { explanation: 'Updated explanation for smoke test.' }
  });
  assert(
    updatedQuestion.data.data.question.explanation.includes('Updated'),
    'question update endpoint works'
  );

  const published = await request(`/quizzes/${quizId}/publish`, {
    method: 'PATCH',
    token: teacherToken
  });
  assert(published.data.data.quiz.isPublished === true, 'quiz published');

  const adminQuestions = await request(`/quizzes/${quizId}/questions`, { token: teacherToken });
  assert(adminQuestions.data.data.questions.length === 3, 'teacher can list questions');
  await request(`/quizzes/${quizId}/questions`, {
    token: studentToken,
    expected: [403]
  });
  assert(true, 'student cannot access correct answers');

  console.log('\n3b. Quiz PDF upload');
  const makePdf = () =>
    new Blob(['%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'], {
      type: 'application/pdf'
    });
  const pdfForm = new FormData();
  pdfForm.append('pdf', makePdf(), 'smoke-test.pdf');
  const uploaded = await requestForm(`/quizzes/${quizId}/pdf`, pdfForm, { token: teacherToken });
  const uploadedQuiz = uploaded.data.data.quiz;
  assert(
    uploadedQuiz.pdfUrl?.startsWith('/uploads/pdfs/'),
    'teacher can upload a quiz PDF'
  );
  const storedPdf = await fetch(`${FILE_BASE}${uploadedQuiz.pdfUrl}`);
  assert(storedPdf.ok, 'uploaded PDF is served from /uploads');

  const studentPdfForm = new FormData();
  studentPdfForm.append('pdf', makePdf(), 'student.pdf');
  await requestForm(`/quizzes/${quizId}/pdf`, studentPdfForm, {
    token: studentToken,
    expected: [403]
  });
  assert(true, 'student cannot upload a quiz PDF');

  const removedPdf = await request(`/quizzes/${quizId}/pdf`, {
    method: 'DELETE',
    token: teacherToken
  });
  assert(!removedPdf.data.data.quiz.pdfUrl, 'teacher can remove a quiz PDF');

  console.log('\n4. Student attempts the quiz');
  const studentQuizList = await request('/quizzes/student/available', { token: studentToken });
  assert(
    studentQuizList.data.data.quizzes.some((quiz) => quiz.id === quizId),
    'published quiz appears on the student available-quizzes endpoint'
  );
  assert(
    studentQuizList.data.data.quizzes.every(
      (quiz) => quiz.isPublished && new Date(quiz.endTime).getTime() >= Date.now()
    ),
    'student available-quizzes endpoint excludes drafts and ended quizzes'
  );
  const activeQuizzes = await request('/quizzes/student/available?status=active', {
    token: studentToken
  });
  assert(
    activeQuizzes.data.data.quizzes.every((quiz) => quiz.availability === 'active'),
    'student dashboard can request only currently active quizzes'
  );
  assert(
    activeQuizzes.data.data.quizzes.some((quiz) => quiz.id === quizId),
    'currently active quiz appears on student dashboard'
  );
  const endedAvailable = await request('/quizzes/student/available?status=ended', {
    token: studentToken
  });
  assert(endedAvailable.data.data.quizzes.length === 0, 'ended quizzes stay out of student available quizzes');
  const allPublished = await request('/quizzes', { token: studentToken });
  assert(
    allPublished.data.data.quizzes.some((quiz) => quiz.id === quizId),
    'published quiz remains visible through the general student listing'
  );

  const studentMe = await request('/auth/me', { token: studentToken });
  const studentProfile = studentMe.data.data.user;
  const examInfoResponse = await request(`/quizzes/${quizId}/exam-info`, {
    method: 'POST',
    token: studentToken,
    body: {
      fullName: studentProfile.name,
      rollNumber: studentProfile.rollNumber || studentProfile.studentId,
      department: studentProfile.department,
      subjectName: 'Quality Assurance',
      subjectCode: 'QA-101',
      examTitle: quizTitle
    }
  });
  const examInfoId = examInfoResponse.data.data.examInformation.id;
  assert(Boolean(examInfoId), 'examination information stored');

  await request(`/quizzes/${quizId}/start`, {
    method: 'POST',
    token: studentToken,
    expected: [400]
  });
  assert(true, 'quiz cannot start without examination information');

  const started = await request(`/quizzes/${quizId}/start`, {
    method: 'POST',
    token: studentToken,
    body: { examInfoId, secretCode: quizSecretCode }
  });
  const attempt = started.data.data.attempt;
  const attemptId = attempt.id;
  assert(attempt.questions.length === 3, 'attempt contains three questions');
  assert(attempt.examInfo.rollNumber === (studentProfile.rollNumber || studentProfile.studentId), 'attempt stores examination identity');
  const serializedStart = JSON.stringify(started.data);
  assert(!serializedStart.includes('correctOptionIndex'), 'correct answers are not leaked on start');
  assert(!serializedStart.includes('"explanation"'), 'explanations are not leaked before submission');

  const correctByText = new Map(
    studentQuizList.data.data.quizzes
      .filter((quiz) => quiz.id === quizId)
      .map((quiz) => [quiz.title, quiz])
  );
  assert(correctByText.size === 1, 'quiz metadata available to student');

  const correctAnswers = questionPayloads.map((payload, index) => ({
    text: payload.text,
    correctOptionIndex: payload.correctOptionIndex,
    questionId: questionIds[index]
  }));

  for (const question of attempt.questions) {
    const adminQuestion = correctAnswers.find((item) => item.text === question.text);
    const chosen = question.options.find(
      (option) => option.index === adminQuestion.correctOptionIndex
    );
    const saved = await request(`/attempts/${attemptId}/answer`, {
      method: 'PATCH',
      token: studentToken,
      body: {
        questionId: question.id,
        selectedOptionIndex: chosen.index,
        currentQuestionIndex: question.number - 1
      }
    });
    assert(saved.data.data.selectedOptionIndex === chosen.index, `answer saved for ${question.id}`);
  }

  const resumed = await request(`/quizzes/${quizId}/start`, {
    method: 'POST',
    token: studentToken,
    body: { secretCode: quizSecretCode }
  });
  assert(resumed.data.data.resumed === true, 'starting again resumes the active attempt');

  const violation = await request(`/attempts/${attemptId}/violations`, {
    method: 'POST',
    token: studentToken,
    body: { type: 'tab-switch', details: 'smoke test violation' }
  });
  assert(violation.data.data.violationsCount === 1, 'violation recorded and counted');
  assert(violation.data.data.submitted === false, 'quiz not auto-submitted below limit');

  const submitted = await request(`/attempts/${attemptId}/submit`, {
    method: 'POST',
    token: studentToken,
    body: {}
  });
  const result = submitted.data.data.result;
  assert(result.percentage === 100, 'backend calculated 100% score');
  assert(result.passed === true, 'result marked as passed');
  assert(result.breakdown.length === 3, 'breakdown returned because answers are enabled');
  assert(result.violationCount === 1, 'violation count stored in result');

  const duplicate = await request(`/attempts/${attemptId}/submit`, {
    method: 'POST',
    token: studentToken,
    body: {}
  });
  assert(duplicate.data.data.alreadySubmitted === true, 'duplicate submit is prevented');
  assert(duplicate.data.data.result.id === result.id, 'duplicate submit returns the same result');

  await request(`/attempts/${attemptId}`, { token: studentToken, expected: [409] });
  assert(true, 'submitted attempt cannot be reopened');
  await request(`/quizzes/${quizId}/start`, {
    method: 'POST',
    token: studentToken,
    expected: [403]
  });
  assert(true, 'further attempts are blocked when attempts allowed is one');

  console.log('\n5. Result and history endpoints');
  const resultById = await request(`/results/${result.id}`, { token: studentToken });
  assert(resultById.data.data.result.id === result.id, 'student can fetch own result');
  assert(resultById.data.data.result.subjectCode === 'QA-101', 'result stores subject code snapshot');
  assert(resultById.data.data.result.rollNumber === (studentProfile.rollNumber || studentProfile.studentId), 'result stores roll number snapshot');
  const resultByAttempt = await request(`/results/attempt/${attemptId}`, { token: studentToken });
  assert(resultByAttempt.data.data.result.id === result.id, 'result lookup by attempt works');
  const myResults = await request('/results/my', { token: studentToken });
  assert(myResults.data.data.results.length >= 1, 'student result history works');
  const myAttempts = await request('/attempts/my', { token: studentToken });
  assert(myAttempts.data.data.attempts.length >= 1, 'student attempt history works');
  const violations = await request(`/attempts/${attemptId}/violations`, { token: studentToken });
  assert(violations.data.data.violations.length === 1, 'violation history stored');

  console.log('\n6. Teacher analytics and monitoring');
  const quizStats = await request(`/quizzes/${quizId}/statistics`, { token: teacherToken });
  assert(quizStats.data.data.stats.submissions === 1, 'quiz statistics count submission');
  assert(quizStats.data.data.stats.averagePercentage === 100, 'quiz average score calculated');
  const allResults = await request('/results', { token: teacherToken });
  assert(allResults.data.data.results.length >= 1, 'teacher can list results');
  const teacherResults = await request('/results/teacher/all-results', { token: teacherToken });
  assert(
    teacherResults.data.data.results.some((item) => item.id === result.id),
    'teacher results endpoint includes submissions for owned quizzes'
  );
  const allAttempts = await request('/attempts', { token: teacherToken });
  assert(allAttempts.data.data.attempts.length >= 1, 'teacher can monitor attempts');
  const dashboard = await request('/teacher/dashboard', { token: teacherToken });
  assert(dashboard.data.data.stats.totalAttempts >= 1, 'teacher dashboard stats available');
  assert(Array.isArray(dashboard.data.data.attemptTrend), 'dashboard attempt trend available');

  console.log('\n7. Upcoming quiz gating');
  const generalStudentList = await request('/quizzes', { token: studentToken });
  const upcoming = generalStudentList.data.data.quizzes.find((quiz) => quiz.availability === 'upcoming');
  if (upcoming) {
    await request(`/quizzes/${upcoming.id}/start`, {
      method: 'POST',
      token: studentToken,
      expected: [403]
    });
    assert(true, 'upcoming quiz cannot be started early');
  } else {
    console.log('  [skip] no upcoming quiz in seed data');
  }

  console.log('\n8. Student account management');
  const tempEmail = `smoke.student.${now}@university.edu`;
  const createdStudent = await request('/users', {
    method: 'POST',
    token: teacherToken,
    body: {
      name: 'Smoke Test Student',
      email: tempEmail,
      password: 'TempPass@123',
      studentId: `SMOKE-${now}`,
      university: 'Test University',
      department: 'Testing',
      semester: '1',
      section: 'A',
      subjectName: 'Quality Assurance'
    }
  });
  const tempStudentId = createdStudent.data.data.user.id;
  assert(Boolean(tempStudentId), 'teacher can create a student account');
  const listed = await request(`/users?search=${encodeURIComponent(tempEmail)}`, {
    token: teacherToken
  });
  assert(listed.data.data.users.length === 1, 'teacher can search students');
  const updatedStudent = await request(`/users/${tempStudentId}`, {
    method: 'PUT',
    token: teacherToken,
    body: { department: 'Quality Engineering' }
  });
  assert(
    updatedStudent.data.data.user.department === 'Quality Engineering',
    'teacher can update a student account'
  );
  await request(`/users/${tempStudentId}/password`, {
    method: 'PUT',
    token: teacherToken,
    body: { newPassword: 'NewTempPass@123' }
  });
  assert(true, 'teacher can reset a student password');
  const newLogin = await login(tempEmail, 'NewTempPass@123');
  assert(Boolean(newLogin), 'student can log in with the reset password');
  await request(`/results/${result.id}`, { token: newLogin, expected: [403] });
  assert(true, 'a student cannot access another student result');

  console.log('\n9. Cleanup');
  await request(`/users/${tempStudentId}`, { method: 'DELETE', token: teacherToken });
  assert(true, 'temporary student deleted');
  await request(`/users/${workflowStudentId}`, { method: 'DELETE', token: teacherToken });
  assert(true, 'workflow student deleted');
  await request(`/quizzes/${quizId}`, { method: 'DELETE', token: teacherToken });
  assert(true, 'test quiz and related records deleted');

  console.log(`\nAll ${checks} checks passed.\n`);
}

main().catch((error) => {
  console.error('\nSmoke test failed:');
  console.error(error.message);
  process.exit(1);
});
