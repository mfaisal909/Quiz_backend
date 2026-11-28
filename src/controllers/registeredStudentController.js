import fs from 'fs/promises';
import path from 'path';
import RegisteredStudent from '../models/RegisteredStudent.js';
import User from '../models/User.js';
import Quiz from '../models/Quiz.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { pdfDir } from '../middleware/upload.js';
import { extractPdfText, parseStudentListFromText, normalizeRollNumber } from '../utils/pdfStudentList.js';

const SUBJECT_CODE_PATTERN = /^[A-Za-z]{2,12}-\d{2,4}$/;

function normalizeText(value = '') {
  return String(value).trim().replace(/\s+/g, ' ');
}

function requireText(value, label, maxLength = 120) {
  const text = normalizeText(value);
  if (!text) throw new ApiError(400, `${label} is required.`);
  if (text.length > maxLength) throw new ApiError(400, `${label} cannot exceed ${maxLength} characters.`);
  return text;
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const parseLine = (line) => {
    const fields = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        fields.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    fields.push(current);
    return fields.map((field) => field.replace(/^"|"$/, '').trim());
  };

  const headers = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, '_'));
  const rows = lines.slice(1).map((line) => {
    const values = parseLine(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = values[index] || '';
    });
    return row;
  });
  return { headers, rows };
}

const REQUIRED_CSV_FIELDS = ['name', 'roll_number', 'department', 'class', 'semester', 'section', 'subject_name', 'subject_code'];
const OPTIONAL_CSV_FIELDS = ['university'];

function mapCsvRow(row) {
  const get = (key) => normalizeText(row[key] || row[key.replace(/_/g, ' ')] || '');
  const rollNumber = get('roll_number');
  const subjectCode = get('subject_code').toUpperCase();

  if (!SUBJECT_CODE_PATTERN.test(subjectCode)) {
    throw new ApiError(400, `Invalid subject code '${subjectCode}' for roll number '${rollNumber}'. Must look like DBMS-301.`);
  }

  return {
    name: get('name'),
    rollNumber,
    university: get('university') || undefined,
    department: get('department'),
    class: get('class'),
    semester: get('semester'),
    section: get('section'),
    subjectName: get('subject_name'),
    subjectCode
  };
}

export const listRegisteredStudents = asyncHandler(async (req, res) => {
  const { search, subjectCode, semester, section, class: className, isActive, page = 1, limit = 25 } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));

  const query = { createdBy: req.user._id };
  if (subjectCode) query.subjectCode = subjectCode.toUpperCase();
  if (semester) query.semester = semester;
  if (section) query.section = section;
  if (className) query.class = className;
  if (isActive !== undefined) query.isActive = isActive === 'true';
  if (search) {
    const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [
      { name: regex },
      { rollNumber: regex },
      { department: regex },
      { subjectName: regex },
      { subjectCode: regex }
    ];
  }

  const [students, total] = await Promise.all([
    RegisteredStudent.find(query)
      .sort({ createdAt: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber)
      .lean(),
    RegisteredStudent.countDocuments(query)
  ]);

  res.json({
    success: true,
    data: {
      students,
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const createRegisteredStudent = asyncHandler(async (req, res) => {
  const {
    name, rollNumber, university, department, class: className,
    semester, section, subjectName, subjectCode
  } = req.body;

  const normalizedRollNumber = requireText(rollNumber, 'Roll number', 40);

  const isTeacherLevelAuthorization = !department && !className && !semester && !section && !subjectName && !subjectCode;

  const payload = {
    name: name ? requireText(name, 'Student name', 100) : normalizedRollNumber,
    rollNumber: normalizedRollNumber,
    university: university ? requireText(university, 'University', 120) : undefined,
    createdBy: req.user._id
  };

  if (!isTeacherLevelAuthorization) {
    payload.department = requireText(department, 'Department', 120);
    payload.class = requireText(className, 'Class', 120);
    payload.semester = requireText(semester, 'Semester', 40);
    payload.section = requireText(section, 'Section', 40);
    payload.subjectName = requireText(subjectName, 'Subject name', 120);
    payload.subjectCode = requireText(subjectCode, 'Subject code', 20).toUpperCase();
    if (!SUBJECT_CODE_PATTERN.test(payload.subjectCode)) {
      throw new ApiError(400, 'Subject code must look like DBMS-301.');
    }
  }

  const duplicateQuery = isTeacherLevelAuthorization
    ? { rollNumber: normalizedRollNumber, createdBy: req.user._id, quiz: { $exists: false }, class: { $exists: false } }
    : {
        rollNumber: normalizedRollNumber,
        class: payload.class,
        semester: payload.semester,
        section: payload.section,
        subjectCode: payload.subjectCode,
        createdBy: req.user._id
      };

  const existing = await RegisteredStudent.findOne(duplicateQuery);
  if (existing) {
    throw new ApiError(409, `Roll number ${normalizedRollNumber} is already registered.`);
  }

  const registeredStudent = await RegisteredStudent.create(payload);

  res.status(201).json({
    success: true,
    message: 'Student registered successfully.',
    data: { registeredStudent }
  });
});

export const bulkCreateRegisteredStudents = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new ApiError(400, 'CSV file is required.');
  }

  const fs = await import('fs');
  const text = fs.readFileSync(req.file.path, 'utf8');
  const { headers, rows } = parseCsv(text);

  const missingFields = REQUIRED_CSV_FIELDS.filter((field) => !headers.includes(field));
  if (missingFields.length > 0) {
    throw new ApiError(400, `CSV is missing required columns: ${missingFields.join(', ')}.`);
  }

  const created = [];
  const errors = [];
  const seen = new Set();

  for (let index = 0; index < rows.length; index += 1) {
    const rowNumber = index + 2;
    const row = rows[index];
    try {
      const mapped = mapCsvRow(row);

      if (!mapped.name || !mapped.rollNumber || !mapped.department || !mapped.class ||
          !mapped.semester || !mapped.section || !mapped.subjectName || !mapped.subjectCode) {
        throw new Error('One or more required fields are empty.');
      }

      const dedupeKey = `${mapped.rollNumber}|${mapped.class}|${mapped.semester}|${mapped.section}|${mapped.subjectCode}`;
      if (seen.has(dedupeKey)) {
        throw new Error(`Duplicate roll number ${mapped.rollNumber} within the same class in this file.`);
      }
      seen.add(dedupeKey);

      const existing = await RegisteredStudent.findOne({
        rollNumber: mapped.rollNumber,
        class: mapped.class,
        semester: mapped.semester,
        section: mapped.section,
        subjectCode: mapped.subjectCode,
        createdBy: req.user._id
      });
      if (existing) {
        throw new Error(`Roll number ${mapped.rollNumber} is already registered for this class.`);
      }

      const doc = await RegisteredStudent.create({
        ...mapped,
        createdBy: req.user._id,
        university: mapped.university || undefined
      });
      created.push(doc);
    } catch (error) {
      errors.push({ row: rowNumber, rollNumber: row.roll_number || '—', error: error.message });
    }
  }

  try {
    fs.unlinkSync(req.file.path);
  } catch {
    // Ignore cleanup errors
  }

  res.status(201).json({
    success: true,
    message: `Registered ${created.length} student(s).${errors.length > 0 ? ` ${errors.length} row(s) had errors.` : ''}`,
    data: { created, errors }
  });
});

export const updateRegisteredStudent = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const {
    name, rollNumber, university, department, class: className,
    semester, section, subjectName, subjectCode, isActive
  } = req.body;

  const registeredStudent = await RegisteredStudent.findOne({
    _id: id,
    createdBy: req.user._id
  });
  if (!registeredStudent) {
    throw new ApiError(404, 'Registered student not found.');
  }

  const updates = {};
  if (name !== undefined) updates.name = requireText(name, 'Student name', 100);
  if (rollNumber !== undefined) updates.rollNumber = requireText(rollNumber, 'Roll number', 40);
  if (university !== undefined) updates.university = requireText(university, 'University', 120);
  if (department !== undefined) updates.department = requireText(department, 'Department', 120);
  if (className !== undefined) updates.class = requireText(className, 'Class', 120);
  if (semester !== undefined) updates.semester = requireText(semester, 'Semester', 40);
  if (section !== undefined) updates.section = requireText(section, 'Section', 40);
  if (subjectName !== undefined) updates.subjectName = requireText(subjectName, 'Subject name', 120);
  if (subjectCode !== undefined) {
    const code = requireText(subjectCode, 'Subject code', 20).toUpperCase();
    if (!SUBJECT_CODE_PATTERN.test(code)) {
      throw new ApiError(400, 'Subject code must look like DBMS-301.');
    }
    updates.subjectCode = code;
  }
  if (isActive !== undefined) updates.isActive = isActive === true || isActive === 'true';

  if (updates.rollNumber || updates.class || updates.semester || updates.section || updates.subjectCode) {
    const checkQuery = {
      _id: { $ne: id },
      createdBy: req.user._id,
      rollNumber: updates.rollNumber || registeredStudent.rollNumber,
      class: updates.class || registeredStudent.class,
      semester: updates.semester || registeredStudent.semester,
      section: updates.section || registeredStudent.section,
      subjectCode: updates.subjectCode || registeredStudent.subjectCode
    };
    const existing = await RegisteredStudent.findOne(checkQuery);
    if (existing) {
      throw new ApiError(409, `Roll number ${checkQuery.rollNumber} is already registered for this class.`);
    }
  }

  Object.assign(registeredStudent, updates);
  await registeredStudent.save();

  res.json({
    success: true,
    message: 'Registered student updated.',
    data: { registeredStudent }
  });
});

export const deleteRegisteredStudent = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const registeredStudent = await RegisteredStudent.findOneAndDelete({
    _id: id,
    createdBy: req.user._id
  });
  if (!registeredStudent) {
    throw new ApiError(404, 'Registered student not found.');
  }
  res.json({
    success: true,
    message: 'Registered student deleted.'
  });
});

export const verifyRollNumber = asyncHandler(async (req, res) => {
  const { quizId, rollNumber } = req.query;
  if (!quizId) throw new ApiError(400, 'Quiz ID is required.');
  if (!rollNumber) throw new ApiError(400, 'Roll number is required.');

  const quiz = await Quiz.findById(quizId);
  if (!quiz || !quiz.isPublished) {
    throw new ApiError(404, 'Quiz not found.');
  }

  const registeredStudent = await RegisteredStudent.findOne({
    rollNumber: rollNumber.trim(),
    quiz: quiz._id,
    class: quiz.class,
    semester: quiz.semester,
    section: quiz.section,
    subjectCode: quiz.subjectCode || quiz.createdBy?.subjectCode,
    createdBy: quiz.createdBy,
    isActive: true
  });

  if (!registeredStudent) {
    return res.json({
      success: false,
      verified: false,
      message: 'Access Denied! Your roll number is not authorized for this quiz. Please contact your teacher.'
    });
  }

  return res.json({
    success: true,
    verified: true,
    message: 'Roll number verified successfully.',
    data: {
      student: {
        name: registeredStudent.name,
        rollNumber: registeredStudent.rollNumber,
        department: registeredStudent.department,
        class: registeredStudent.class,
        semester: registeredStudent.semester,
        section: registeredStudent.section,
        subjectName: registeredStudent.subjectName,
        subjectCode: registeredStudent.subjectCode
      }
    }
  });
});

export const bulkCreateRegisteredStudentsPdf = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new ApiError(400, 'PDF file is required.');
  }

  const filePath = req.file.path;
  try {
    await fs.access(filePath);
  } catch {
    throw new ApiError(400, 'Uploaded PDF file could not be found. Please upload again.');
  }

  const { department, class: className, semester, section, subjectName, subjectCode } = req.body;

  const normalizedDepartment = String(department || '').trim();
  const normalizedClass = String(className || '').trim();
  const normalizedSemester = String(semester || '').trim();
  const normalizedSection = String(section || '').trim();
  const normalizedSubjectName = String(subjectName || '').trim();
  const normalizedSubjectCode = String(subjectCode || '').trim().toUpperCase();

  if (normalizedSubjectCode && !SUBJECT_CODE_PATTERN.test(normalizedSubjectCode)) {
    await fs.unlink(filePath).catch(() => {});
    throw new ApiError(400, 'Subject code must look like DBMS-301.');
  }

  try {
    const text = await extractPdfText(filePath);
    const students = parseStudentListFromText(text);

    if (students.length === 0) {
      await fs.unlink(filePath).catch(() => {});
      throw new ApiError(400, 'No valid student names and roll numbers could be extracted from this PDF.');
    }

    await fs.unlink(filePath).catch(() => {});

    res.json({
      success: true,
      message: `Extracted ${students.length} student(s) from the PDF.`,
      data: {
        students,
        count: students.length,
        metadata: {
          department: normalizedDepartment,
          class: normalizedClass,
          semester: normalizedSemester,
          section: normalizedSection,
          subjectName: normalizedSubjectName,
          subjectCode: normalizedSubjectCode
        }
      }
    });
  } catch (error) {
    await fs.unlink(filePath).catch(() => {});
    if (error.name === 'ApiError') throw error;
    throw new ApiError(400, 'Unable to extract text from this PDF. Please ensure it contains readable text.');
  }
});

export const confirmRegisteredStudentsPdf = asyncHandler(async (req, res) => {
  const { students, department, class: className, semester, section, subjectName, subjectCode } = req.body;

  if (!Array.isArray(students) || students.length === 0) {
    throw new ApiError(400, 'At least one student is required to confirm.');
  }

  if (!department || !className || !semester || !section || !subjectName || !subjectCode) {
    throw new ApiError(400, 'Department, class, semester, section, subject name, and subject code are required.');
  }

  const normalizedSubjectCode = String(subjectCode).trim().toUpperCase();
  if (!SUBJECT_CODE_PATTERN.test(normalizedSubjectCode)) {
    throw new ApiError(400, 'Subject code must look like DBMS-301.');
  }

  const created = [];
  const errors = [];
  const seen = new Set();

  for (let index = 0; index < students.length; index += 1) {
    const student = students[index];
    const rollNumber = normalizeRollNumber(student.rollNumber || '');
    const name = String(student.name || '').trim();

    if (!name || !rollNumber) {
      errors.push({ row: index + 1, error: 'Name and roll number are required.' });
      continue;
    }

    if (seen.has(rollNumber)) {
      errors.push({ row: index + 1, rollNumber, error: 'Duplicate roll number in the list.' });
      continue;
    }
    seen.add(rollNumber);

    try {
      const existing = await RegisteredStudent.findOne({
        rollNumber,
        class: className,
        semester,
        section,
        subjectCode: normalizedSubjectCode,
        createdBy: req.user._id
      });
      if (existing) {
        errors.push({ row: index + 1, rollNumber, error: `Roll number ${rollNumber} is already registered for this class.` });
        continue;
      }

      const doc = await RegisteredStudent.create({
        name,
        rollNumber,
        university: String(student.university || '').trim() || undefined,
        department: String(department).trim(),
        class: String(className).trim(),
        semester: String(semester).trim(),
        section: String(section).trim(),
        subjectName: String(subjectName).trim(),
        subjectCode: normalizedSubjectCode,
        createdBy: req.user._id,
        isActive: true
      });
      created.push(doc);
    } catch (error) {
      errors.push({ row: index + 1, rollNumber, error: error.message });
    }
  }

  if (created.length === 0) {
    throw new ApiError(400, 'No students could be registered. All entries had errors.');
  }

  res.status(201).json({
    success: true,
    message: `Registered ${created.length} student(s) from the PDF.${errors.length > 0 ? ` ${errors.length} entry(ies) had errors.` : ''}`,
    data: { created, errors, count: created.length }
  });
});
