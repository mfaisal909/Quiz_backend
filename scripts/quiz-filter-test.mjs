import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://127.0.0.1:5001/api';
const stamp = Date.now();
const suffix = String(stamp).slice(-6);
const codeSuffix = String(stamp).slice(-4);
const university = `Filter Test University ${stamp}`;
const department = `Filter Department ${stamp}`;
const subjectName = `Filter Subject ${suffix}`;
const subjectCode = `FS-${codeSuffix}`;
const className = 'B.Tech CS';
const semester = '7';
const section = 'A';
const teacherName = `Prof Filter ${suffix}`;
const otherTeacherName = `Prof Other ${suffix}`;
const unknownTeacherName = `Prof Missing ${suffix}`;
const rollPrefix = `FT${suffix}`;
const allowedRoll = `${rollPrefix}-005`;
const unauthorizedRoll = `${rollPrefix}-099`;
const mainTitle = `Filter Main Quiz ${stamp}`;
const otherTeacherTitle = `Filter Other Teacher Quiz ${stamp}`;
const draftTitle = `Filter Draft Quiz ${stamp}`;
const foreignTitle = `Filter Foreign Quiz ${stamp}`;

const createdUsers = [];
const createdQuizzes = [];

function check(condition, message) {
  assert(condition, message);
  console.log(`[ok] ${message}`);
}

async function request(path, { method = 'GET', token, body, expected } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (expected && !expected.includes(response.status)) {
    throw new Error(`${method} ${path} expected ${expected.join('/')} but got ${response.status}: ${text.slice(0, 400)}`);
  }
  if (!expected && !response.ok) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${text.slice(0, 400)}`);
  }
  return { status: response.status, body: payload };
}

function quizPayload(title, overrides = {}) {
  return {
    title,
    description: `Academic filter test quiz ${stamp}`,
    subject: subjectName,
    subjectName,
    subjectCode,
    university,
    department,
    class: className,
    semester,
    section,
    durationMinutes: 10,
    totalMarks: 10,
    passingMarks: 5,
    startTime: new Date(Date.now() - 60_000).toISOString(),
    endTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    rollNumberStart: `${rollPrefix}-001`,
    rollNumberEnd: `${rollPrefix}-010`,
    ...overrides
  };
}

async function createQuiz(token, title, overrides = {}) {
  const response = await request('/quizzes', {
    method: 'POST',
    token,
    body: quizPayload(title, overrides)
  });
  const id = response.body.data.quiz.id;
  createdQuizzes.push({ id, token });
  await request(`/quizzes/${id}/questions`, {
    method: 'POST',
    token,
    body: {
      text: `Question for ${title}?`,
      options: ['Correct', 'Wrong 1', 'Wrong 2', 'Wrong 3'],
      correctOptionIndex: 0,
      explanation: 'The first option is correct.'
    }
  });
  return id;
}

async function publishQuiz(token, id) {
  await request(`/quizzes/${id}/publish`, { method: 'PATCH', token });
}

async function registerTeacher(name, email) {
  const response = await request('/auth/register', {
    method: 'POST',
    body: {
      role: 'teacher',
      name,
      email,
      password: 'Teacher@12345',
      university,
      department,
      subjectName,
      subjectCode
    }
  });
  createdUsers.push({ id: response.body.data.user.id, token: null });
  return response.body.data.user.id;
}

async function login(email, password) {
  const response = await request('/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  return response.body.data.token;
}

async function createStudent(token, { name, email, studentId, rollNumber }) {
  const response = await request('/users', {
    method: 'POST',
    token,
    body: {
      name,
      email,
      password: 'Student@12345',
      studentId,
      rollNumber,
      university,
      department,
      class: className,
      semester,
      section,
      subjectName,
      subjectCode,
      teacherName
    }
  });
  createdUsers.push({ id: response.body.data.user.id, token: null });
  return response.body.data.user.id;
}

async function search(token, overrides = {}) {
  const response = await request('/quizzes/student/search', {
    method: 'POST',
    token,
    body: {
      semester,
      section,
      subjectName,
      teacherName,
      rollNumber: allowedRoll,
      ...overrides
    }
  });
  return response.body.data.quizzes;
}

async function cleanup() {
  for (const { id, token } of createdQuizzes) {
    try {
      await request(`/quizzes/${id}`, { method: 'DELETE', token, expected: [200, 404] });
    } catch (error) {
      console.warn(`[warn] quiz cleanup failed: ${error.message}`);
    }
  }
  const teacherTokens = createdUsers
    .filter((user) => user.token)
    .map((user) => user.token);
  for (const { id } of createdUsers) {
    for (const token of teacherTokens) {
      try {
        await request(`/users/${id}`, { method: 'DELETE', token, expected: [200, 404] });
        break;
      } catch {
        continue;
      }
    }
  }
}

try {
  await request('/health');

  const teacherEmail = `filter.teacher.${stamp}@university.edu`;
  const otherTeacherEmail = `filter.other.${stamp}@university.edu`;
  const studentEmail = `filter.student.${stamp}@university.edu`;
  const outsiderEmail = `filter.outsider.${stamp}@university.edu`;

  await registerTeacher(teacherName, teacherEmail);
  await registerTeacher(otherTeacherName, otherTeacherEmail);
  const teacherToken = await login(teacherEmail, 'Teacher@12345');
  const otherTeacherToken = await login(otherTeacherEmail, 'Teacher@12345');
  const teacherRecord = createdUsers[0];
  const otherTeacherRecord = createdUsers[1];
  teacherRecord.token = teacherToken;
  otherTeacherRecord.token = otherTeacherToken;

  const studentId = await createStudent(teacherToken, {
    name: 'Filter Student',
    email: studentEmail,
    studentId: `FST-${stamp}`,
    rollNumber: allowedRoll
  });
  const outsiderId = await createStudent(teacherToken, {
    name: 'Filter Outsider',
    email: outsiderEmail,
    studentId: `FOU-${stamp}`,
    rollNumber: unauthorizedRoll
  });
  createdUsers.find((user) => user.id === studentId).token = await login(studentEmail, 'Student@12345');
  createdUsers.find((user) => user.id === outsiderId).token = await login(outsiderEmail, 'Student@12345');
  const studentToken = createdUsers.find((user) => user.id === studentId).token;
  const outsiderToken = createdUsers.find((user) => user.id === outsiderId).token;

  const mainQuizId = await createQuiz(teacherToken, mainTitle);
  await publishQuiz(teacherToken, mainQuizId);
  const otherTeacherQuizId = await createQuiz(otherTeacherToken, otherTeacherTitle);
  await publishQuiz(otherTeacherToken, otherTeacherQuizId);
  const draftQuizId = await createQuiz(teacherToken, draftTitle);
  const foreignQuizId = await createQuiz(teacherToken, foreignTitle, {
    university: 'Unrelated University',
    department: 'Unrelated Department'
  });
  await publishQuiz(teacherToken, foreignQuizId);
  check(true, 'teacher created published, draft, other-teacher, and unrelated quizzes');

  const options = (await request('/quizzes/student/search-options', { token: studentToken })).body.data;
  check(options.semesters.includes(semester), 'search options include semester from database');
  check(options.sections.includes(section), 'search options include section from database');
  check(options.subjects.some((item) => item.subjectName === subjectName), 'search options include subject from database');
  check(options.teachers.includes(teacherName), 'search options include teacher from database');

  const matching = await search(studentToken);
  check(matching.length === 1 && matching[0].id === mainQuizId, 'correct information returns only the matching quiz');
  check(matching[0].teacherName === teacherName, 'matching quiz includes the real teacher name');
  check(matching[0].semester === semester && matching[0].section === section, 'matching quiz includes semester and section');

  check((await search(studentToken, { semester: '99' })).length === 0, 'wrong semester returns no quiz');
  check((await search(studentToken, { section: 'Z' })).length === 0, 'wrong section returns no quiz');
  check((await search(studentToken, { subjectName: 'Wrong Subject' })).length === 0, 'wrong subject returns no quiz');
  const otherTeacherResults = await search(studentToken, { teacherName: otherTeacherName });
  check(
    otherTeacherResults.length === 1 && otherTeacherResults[0].id === otherTeacherQuizId,
    'teacher filter returns only the selected teacher quiz'
  );
  check((await search(studentToken, { teacherName: unknownTeacherName })).length === 0, 'wrong teacher returns no quiz');
  check((await search(outsiderToken, { rollNumber: unauthorizedRoll })).length === 0, 'unauthorized roll number returns no quiz');
  await request('/quizzes/student/search', {
    method: 'POST',
    token: outsiderToken,
    body: { semester, section, subjectName, teacherName, rollNumber: allowedRoll },
    expected: [403]
  });
  check(true, 'student cannot search with a roll number that is not registered to the account');
  await request('/quizzes/student/search', {
    method: 'POST',
    token: teacherToken,
    body: { semester, section, subjectName, teacherName, rollNumber: allowedRoll },
    expected: [403]
  });
  check(true, 'teacher cannot call the student search endpoint');

  await request(`/quizzes/${draftQuizId}`, { token: studentToken, expected: [404] });
  await request(`/quizzes/${foreignQuizId}`, { token: studentToken, expected: [404] });
  await request(`/quizzes/${mainQuizId}/questions`, { token: studentToken, expected: [403] });
  check(true, 'student cannot bypass filtering or read questions directly');

  const examInfo = await request(`/quizzes/${mainQuizId}/exam-info`, {
    method: 'POST',
    token: studentToken,
    body: {
      fullName: 'Filter Student',
      rollNumber: allowedRoll,
      department,
      subjectName,
      subjectCode,
      examTitle: mainTitle
    }
  });
  check(examInfo.body.data.examInformation.rollNumber === allowedRoll, 'exam information accepts the authorized roll number');

  const started = await request(`/quizzes/${mainQuizId}/start`, {
    method: 'POST',
    token: studentToken,
    body: { examInfoId: examInfo.body.data.examInformation.id }
  });
  const attemptId = started.body.data.attempt.id;
  check(started.body.data.attempt.questions.length === 1, 'quiz attempt starts with the published question');

  const questions = (await request(`/quizzes/${mainQuizId}/questions`, { token: teacherToken })).body.data.questions;
  await request(`/attempts/${attemptId}/answer`, {
    method: 'PATCH',
    token: studentToken,
    body: {
      questionId: questions[0].id,
      selectedOptionIndex: questions[0].correctOptionIndex,
      currentQuestionIndex: 0
    }
  });
  const submitted = await request(`/attempts/${attemptId}/submit`, {
    method: 'POST',
    token: studentToken,
    body: {}
  });
  check(submitted.body.data.result.percentage === 100, 'existing answer submission and grading still work');

  console.log('All academic quiz filter checks passed.');
} finally {
  await cleanup();
}
