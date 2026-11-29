import 'dotenv/config';
import { connectDB, disconnectDB } from './config/db.js';
import User from './models/User.js';
import Quiz from './models/Quiz.js';
import Question from './models/Question.js';

const SEED_UNIVERSITY = process.env.SEED_UNIVERSITY || 'Demo University';
const SEED_DEPARTMENT = process.env.SEED_DEPARTMENT || 'Computer Science';
const SEED_CLASS = process.env.SEED_CLASS || '3rd Year';
const SEED_SEMESTER = process.env.SEED_SEMESTER || '3rd';
const SEED_SECTION = process.env.SEED_SECTION || 'A';

const TEACHER = {
  name: process.env.SEED_TEACHER_NAME || 'Dr. Sarah Mitchell',
  email: process.env.SEED_TEACHER_EMAIL || 'teacher@university.edu',
  password: process.env.SEED_TEACHER_PASSWORD || 'Teacher@12345',
  role: 'teacher',
  university: SEED_UNIVERSITY,
  department: SEED_DEPARTMENT,
  class: SEED_CLASS,
  semester: SEED_SEMESTER,
  section: SEED_SECTION,
  subjectName: process.env.SEED_TEACHER_SUBJECT_NAME || 'Computer Science',
  subjectCode: process.env.SEED_TEACHER_SUBJECT_CODE || 'CS-301'
};

// Legacy administrator account kept for backwards compatibility.
const ADMIN = {
  name: process.env.SEED_ADMIN_NAME || 'Dr. Sarah Mitchell',
  email: process.env.SEED_ADMIN_EMAIL || 'admin@university.edu',
  password: process.env.SEED_ADMIN_PASSWORD || 'Admin@12345',
  role: 'admin',
  university: SEED_UNIVERSITY,
  department: SEED_DEPARTMENT
};

const STUDENT = {
  name: process.env.SEED_STUDENT_NAME || 'Alex Johnson',
  email: process.env.SEED_STUDENT_EMAIL || 'student@university.edu',
  password: process.env.SEED_STUDENT_PASSWORD || 'Student@12345',
  role: 'student',
  studentId: 'STU-2026-001',
  rollNumber: 'STU-2026-001',
  university: SEED_UNIVERSITY,
  department: SEED_DEPARTMENT,
  class: SEED_CLASS,
  semester: SEED_SEMESTER,
  section: SEED_SECTION
};

const SAMPLE_QUIZZES = [
  {
    title: 'Data Structures Fundamentals',
    description:
      'A foundational assessment covering arrays, linked lists, stacks, queues, trees, and algorithm complexity.',
    subject: 'Computer Science',
    subjectName: 'Computer Science',
    subjectCode: 'CS-301',
    durationMinutes: 15,
    totalMarks: 10,
    passingMarks: 6,
    negativeMarking: false,
    negativeMarkValue: 0,
    startOffsetHours: -24,
    endOffsetDays: 30,
    shuffleQuestions: true,
    shuffleOptions: true,
    maxViolations: 3,
    attemptsAllowed: 2,
    showCorrectAnswers: true,
    isPublished: true,
    instructions:
      'Attempt all questions. Each question carries equal marks. Do not switch tabs or exit fullscreen.',
    questions: [
      {
        text: 'What is the time complexity of accessing an element by index in an array?',
        options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
        correctOptionIndex: 0,
        explanation: 'Array indexing is a constant-time operation because the memory address is computed directly.'
      },
      {
        text: 'Which data structure follows the Last In, First Out (LIFO) principle?',
        options: ['Queue', 'Stack', 'Linked List', 'Binary Tree'],
        correctOptionIndex: 1,
        explanation: 'A stack removes the most recently added element first, which is LIFO.'
      },
      {
        text: 'In a singly linked list, how many pointers does each node contain?',
        options: ['Zero', 'One', 'Two', 'Three'],
        correctOptionIndex: 1,
        explanation: 'A singly linked list node stores its data and one pointer to the next node.'
      },
      {
        text: 'Which traversal of a binary search tree visits nodes in ascending sorted order?',
        options: ['Pre-order', 'Post-order', 'In-order', 'Level-order'],
        correctOptionIndex: 2,
        explanation: 'In-order traversal of a BST visits left subtree, root, then right subtree, producing sorted order.'
      },
      {
        text: 'What is the worst-case time complexity of binary search?',
        options: ['O(1)', 'O(log n)', 'O(n)', 'O(n²)'],
        correctOptionIndex: 1,
        explanation: 'Binary search halves the search space on each step, giving O(log n) time.'
      }
    ]
  },
  {
    title: 'Database Systems & SQL',
    description:
      'Test your understanding of relational databases, normalization, keys, joins, and transactions.',
    subject: 'Database Systems',
    subjectName: 'Database Systems',
    subjectCode: 'DBMS-301',
    durationMinutes: 20,
    totalMarks: 20,
    passingMarks: 12,
    negativeMarking: true,
    negativeMarkValue: 0.5,
    startOffsetDays: 2,
    endOffsetDays: 9,
    shuffleQuestions: true,
    shuffleOptions: true,
    maxViolations: 2,
    attemptsAllowed: 1,
    showCorrectAnswers: false,
    isPublished: true,
    instructions:
      'Negative marking applies for incorrect answers. Your correct answers will be released by the instructor later.',
    questions: [
      {
        text: 'Which SQL command is used to retrieve data from a database?',
        options: ['INSERT', 'UPDATE', 'SELECT', 'DELETE'],
        correctOptionIndex: 2,
        explanation: 'SELECT is the data query language command used to read rows from tables.'
      },
      {
        text: 'Which key uniquely identifies each row in a table?',
        options: ['Foreign key', 'Primary key', 'Candidate key', 'Composite key'],
        correctOptionIndex: 1,
        explanation: 'A primary key uniquely identifies every row and cannot contain NULL values.'
      },
      {
        text: 'What does an INNER JOIN return?',
        options: [
          'All rows from both tables',
          'Only rows with matching values in both tables',
          'Only rows from the left table',
          'Only rows without matches',
          'A Cartesian product of tables'
        ],
        correctOptionIndex: 1,
        explanation: 'INNER JOIN returns only rows where the join condition is satisfied in both tables.'
      },
      {
        text: 'Which normal form removes partial dependencies on a composite primary key?',
        options: ['First Normal Form', 'Second Normal Form', 'Third Normal Form', 'Fourth Normal Form'],
        correctOptionIndex: 1,
        explanation: 'Second Normal Form requires every non-key attribute to depend on the whole primary key.'
      },
      {
        text: 'Which property of ACID ensures that a transaction is all-or-nothing?',
        options: ['Atomicity', 'Consistency', 'Isolation', 'Durability'],
        correctOptionIndex: 0,
        explanation: 'Atomicity guarantees that all operations in a transaction commit together or not at all.'
      }
    ]
  }
];

async function upsertUser(data) {
  const existing = await User.findOne({ email: data.email });
  if (existing) {
    let changed = false;
    ['name', 'university', 'department', 'studentId', 'rollNumber', 'class', 'semester', 'section', 'subjectName', 'subjectCode'].forEach((field) => {
      if (data[field] !== undefined && (existing[field] === undefined || existing[field] === null || existing[field] === '')) {
        existing[field] = data[field];
        changed = true;
      }
    });
    if (changed) await existing.save();
    console.log(`User already exists: ${data.email}`);
    return existing;
  }
  const user = await User.create(data);
  console.log(`Created ${data.role}: ${data.email}`);
  return user;
}

async function seedQuizzes(teacher) {
  const academicDefaults = {
    university: teacher.university || SEED_UNIVERSITY,
    department: teacher.department || SEED_DEPARTMENT,
    class: SEED_CLASS,
    semester: SEED_SEMESTER,
    section: SEED_SECTION
  };

  for (const sample of SAMPLE_QUIZZES) {
    const existing = await Quiz.findOne({ title: sample.title });
    if (existing) {
      let changed = false;
      ['description', 'subject', 'subjectName', 'subjectCode', 'university', 'department', 'class', 'semester', 'section'].forEach((field) => {
        const value = sample[field] ?? academicDefaults[field];
        if (value !== undefined && (existing[field] === undefined || existing[field] === null || existing[field] === '')) {
          existing[field] = value;
          changed = true;
        }
      });
      if (changed) await existing.save();
      console.log(`Quiz already exists: ${sample.title}`);
      continue;
    }

    const now = Date.now();
    const quiz = await Quiz.create({
      title: sample.title,
      description: sample.description,
      subject: sample.subject,
      subjectName: sample.subjectName,
      subjectCode: sample.subjectCode,
      university: academicDefaults.university,
      department: academicDefaults.department,
      class: academicDefaults.class,
      semester: academicDefaults.semester,
      section: academicDefaults.section,
      createdBy: teacher._id,
      durationMinutes: sample.durationMinutes,
      totalMarks: sample.totalMarks,
      passingMarks: sample.passingMarks,
      negativeMarking: sample.negativeMarking,
      negativeMarkValue: sample.negativeMarkValue,
      startTime: new Date(now + (sample.startOffsetHours || 0) * 60 * 60 * 1000),
      endTime: new Date(now + sample.endOffsetDays * 24 * 60 * 60 * 1000),
      shuffleQuestions: sample.shuffleQuestions,
      shuffleOptions: sample.shuffleOptions,
      maxViolations: sample.maxViolations,
      attemptsAllowed: sample.attemptsAllowed,
      showCorrectAnswers: sample.showCorrectAnswers,
      isPublished: sample.isPublished,
      instructions: sample.instructions,
      questionsCount: sample.questions.length
    });

    await Question.insertMany(
      sample.questions.map((question, index) => ({
        quiz: quiz._id,
        text: question.text,
        options: question.options.map((text) => ({ text })),
        correctOptionIndex: question.correctOptionIndex,
        explanation: question.explanation,
        order: index
      }))
    );

    console.log(`Created quiz: ${quiz.title} (${sample.questions.length} questions)`);
  }
}

async function seed() {
  try {
    await connectDB();
    const teacher = await upsertUser(TEACHER);
    await upsertUser(ADMIN);
    await upsertUser(STUDENT);
    await seedQuizzes(teacher);

    console.log('\nSeed complete.');
    console.log(`Teacher login: ${TEACHER.email} / ${TEACHER.password}`);
    console.log(`Admin login:   ${ADMIN.email} / ${ADMIN.password}`);
    console.log(`Student login: ${STUDENT.email} / ${STUDENT.password}`);
  } catch (error) {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

seed();

