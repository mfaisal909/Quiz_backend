import RegisteredStudent from '../models/RegisteredStudent.js';
import { normalizeRollNumber } from './pdfStudentList.js';
import { studentMatchesRollNumberRange } from './rollNumberRange.js';

export function canonicalAcademicValue(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/(\d)(st|nd|rd|th)$/i, '$1')
    .replace(/^0+(?=\d)/, '');
}

function normalizeText(value) {
  return canonicalAcademicValue(value);
}

export function classFieldsMatch(student, quiz) {
  return (
    normalizeText(student?.university) === normalizeText(quiz?.university) &&
    normalizeText(student?.department) === normalizeText(quiz?.department) &&
    normalizeText(student?.class) === normalizeText(quiz?.class) &&
    normalizeText(student?.semester) === normalizeText(quiz?.semester) &&
    normalizeText(student?.section) === normalizeText(quiz?.section)
  );
}

export async function studentHasTeacherAuthorizationForRoll(rollNumber, quiz) {
  const normalizedRoll = normalizeRollNumber(rollNumber);
  if (!normalizedRoll) return false;
  const teacherId = quiz?.createdBy?._id || quiz?.createdBy;
  if (!teacherId) return false;
  const record = await RegisteredStudent.findOne({
    createdBy: teacherId,
    rollNumber: normalizedRoll,
    isActive: true,
    $or: [{ quiz: { $exists: false } }, { quiz: quiz._id }]
  }).lean();
  return !!record;
}

export async function studentHasTeacherAuthorization(student, quiz) {
  if (!student?.rollNumber) return false;
  return studentHasTeacherAuthorizationForRoll(student.rollNumber, quiz);
}

export async function canStudentAccessQuizForRoll(rollNumber, quiz) {
  if (!quiz || !quiz.isPublished) return false;
  if (quiz.rollNumberStart && quiz.rollNumberEnd) {
    return Boolean(studentMatchesRollNumberRange(rollNumber, quiz));
  }
  return studentHasTeacherAuthorizationForRoll(rollNumber, quiz);
}

export async function canStudentAccessQuiz(student, quiz) {
  if (!student) return false;
  if (!quiz || !quiz.isPublished) return false;
  if (!classFieldsMatch(student, quiz)) return false;
  return canStudentAccessQuizForRoll(student.rollNumber, quiz);
}