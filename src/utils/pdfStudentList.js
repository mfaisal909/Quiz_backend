import fs from 'fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export function normalizeRollNumber(value) {
  return String(value).trim().toUpperCase();
}

function isRollToken(token) {
  const cleaned = String(token || '').replace(/[.,:;|]/g, '').trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 30) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(cleaned)) return false;
  return /[0-9]/.test(cleaned);
}

export function parseStudentListFromText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const students = [];
  const seen = new Set();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const tokens = trimmed.split(/\s+/);
    let rollIndex = -1;
    for (let index = 0; index < tokens.length; index += 1) {
      if (isRollToken(tokens[index])) {
        rollIndex = index;
        break;
      }
    }

    if (rollIndex === -1) {
      const cleanedLine = trimmed.replace(/[.,:;|]/g, '').trim();
      if (isRollToken(cleanedLine)) {
        tokens.splice(0, tokens.length, cleanedLine);
        rollIndex = 0;
      } else {
        continue;
      }
    }

    const rollNumber = normalizeRollNumber(tokens[rollIndex].replace(/[.,:;|]/g, ''));
    if (seen.has(rollNumber)) continue;
    seen.add(rollNumber);

    const nameTokens = tokens.filter((_token, index) => index !== rollIndex);
    let name = nameTokens.join(' ').replace(/[-:|,.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name || name.length < 2) {
      name = `Student ${rollNumber}`;
    }

    students.push({ name, rollNumber });
  }

  if (students.length === 0) {
    const matches = String(text || '').match(/[A-Za-z0-9][A-Za-z0-9_-]{1,29}/g) || [];
    for (const match of matches) {
      if (!isRollToken(match)) continue;
      const rollNumber = normalizeRollNumber(match);
      if (seen.has(rollNumber)) continue;
      seen.add(rollNumber);
      students.push({ name: `Student ${rollNumber}`, rollNumber });
    }
  }

  return students;
}

export async function extractPdfText(filePath) {
  const buffer = await fs.readFile(filePath);
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true
  });
  const document = await loadingTask.promise;
  try {
    const pages = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      let output = '';
      let lastY = null;
      for (const item of content.items) {
        if (!item || typeof item.str !== 'string') continue;
        const y = Math.round(item.transform?.[5] ?? 0);
        if (lastY !== null && Math.abs(y - lastY) > 2) output += '\n';
        else if (item.hasEOL) output += '\n';
        output += item.str;
        if (item.hasEOL) output += '\n';
        lastY = y;
      }
      pages.push(output);
    }
    return pages.join('\n');
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
