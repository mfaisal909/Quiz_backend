import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import ApiError from '../utils/ApiError.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export const uploadsDir = path.resolve(currentDir, '../../uploads');
export const pdfDir = path.join(uploadsDir, 'pdfs');
export const csvDir = path.join(uploadsDir, 'csv');

fs.mkdirSync(pdfDir, { recursive: true });
fs.mkdirSync(csvDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, pdfDir),
  filename: (_req, file, callback) => {
    const safeBase = path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-zA-Z0-9-_]+/g, '-')
      .slice(0, 60);
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    callback(null, `${safeBase || 'document'}-${unique}.pdf`);
  }
});

function fileFilter(_req, file, callback) {
  const isPdfMime = file.mimetype === 'application/pdf';
  const isPdfExtension = path.extname(file.originalname).toLowerCase() === '.pdf';
  if (!isPdfMime || !isPdfExtension) {
    return callback(new ApiError(400, 'Only PDF files are accepted.'));
  }
  return callback(null, true);
}

const pdfUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }
});

const csvStorage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, csvDir),
  filename: (_req, file, callback) => {
    const safeBase = path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-zA-Z0-9-_]+/g, '-')
      .slice(0, 60);
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    callback(null, `${safeBase || 'students'}-${unique}.csv`);
  }
});

function csvFileFilter(_req, file, callback) {
  const ext = path.extname(file.originalname).toLowerCase();
  const isCsv = ext === '.csv' || ext === '.txt';
  const isExcel = ext === '.xlsx' || ext === '.xls';
  const isPdf = ext === '.pdf';
  const mime = file.mimetype.includes('csv') || file.mimetype.includes('text') || file.mimetype.includes('spreadsheet') || file.mimetype.includes('excel') || file.mimetype.includes('pdf');
  if (!isCsv && !isExcel && !isPdf && !mime) {
    return callback(new ApiError(400, 'Only CSV (.csv), Excel (.xlsx, .xls), or PDF (.pdf) files are accepted.'));
  }
  return callback(null, true);
}

const csvUpload = multer({
  storage: csvStorage,
  fileFilter: csvFileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});

export const uploadPdf = pdfUpload.single('pdf');
export const uploadRegisteredStudentsCsv = csvUpload.single('csv');
export const uploadRegisteredStudentsPdf = pdfUpload.single('registeredStudentsPdf');
export const uploadAuthorizedStudentsFile = csvUpload.single('file');
export const uploadStudentListPdf = pdfUpload.single('studentListPdf');
export const uploadExtractionPdfs = pdfUpload.fields([
  { name: 'pdf', maxCount: 1 },
  { name: 'answerKeyPdf', maxCount: 1 }
]);
