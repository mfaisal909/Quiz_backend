export function parseRollNumberRange(value) {
  const raw = String(value || '').trim().toUpperCase();
  const match = raw.match(/^(.+)-(\d+)$/);
  if (!match) return null;
  const prefix = match[1].trim();
  const suffix = Number(match[2]);
  if (!prefix || !Number.isFinite(suffix)) return null;
  return { prefix, suffix, raw };
}

export function validateRollNumberRange(start, end) {
  const parsedStart = parseRollNumberRange(start);
  const parsedEnd = parseRollNumberRange(end);
  if (!parsedStart) {
    return { valid: false, message: 'Invalid starting roll number format.' };
  }
  if (!parsedEnd) {
    return { valid: false, message: 'Invalid ending roll number format.' };
  }
  if (parsedStart.prefix !== parsedEnd.prefix) {
    return { valid: false, message: 'Starting and ending roll numbers must have the same prefix.' };
  }
  if (parsedStart.suffix > parsedEnd.suffix) {
    return { valid: false, message: 'Starting roll number cannot be greater than ending roll number.' };
  }
  return {
    valid: true,
    prefix: parsedStart.prefix,
    startSuffix: parsedStart.suffix,
    endSuffix: parsedEnd.suffix
  };
}

export function studentMatchesRollNumberRange(studentRollNumber, quiz) {
  if (!quiz || !quiz.rollNumberStart || !quiz.rollNumberEnd) return null;
  const parsedStudent = parseRollNumberRange(studentRollNumber);
  const parsedStart = parseRollNumberRange(quiz.rollNumberStart);
  const parsedEnd = parseRollNumberRange(quiz.rollNumberEnd);
  if (!parsedStudent || !parsedStart || !parsedEnd) return false;
  if (parsedStudent.prefix !== parsedStart.prefix || parsedStudent.prefix !== parsedEnd.prefix) return false;
  if (quiz.rollNumberPrefix && parsedStudent.prefix !== String(quiz.rollNumberPrefix).toUpperCase()) return false;
  const startSuffix = Number.isFinite(quiz.rollNumberStartSuffix) ? quiz.rollNumberStartSuffix : parsedStart.suffix;
  const endSuffix = Number.isFinite(quiz.rollNumberEndSuffix) ? quiz.rollNumberEndSuffix : parsedEnd.suffix;
  return parsedStudent.suffix >= startSuffix && parsedStudent.suffix <= endSuffix;
}