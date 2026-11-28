import fs from 'fs';
import path from 'path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdfText, parseStudentListFromText } from './src/utils/pdfStudentList.js';

const filePath = process.argv[2];
const text = await extractPdfText(filePath);
console.log('TEXT:', JSON.stringify(text));
const students = parseStudentListFromText(text);
console.log('STUDENTS:', JSON.stringify(students));
