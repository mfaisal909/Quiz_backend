import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdf } from 'pdf-to-img';
import { createWorker } from 'tesseract.js';
import QuestionExtraction from '../models/QuestionExtraction.js';
import Quiz from '../models/Quiz.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const tesseractCacheDir = path.resolve(currentDir, '../../.tesseract-cache');

const PAGE_MARKER = /---\s*PAGE\s+\d+\s*---/gi;
const QUESTION_START = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)\-:]\s*(.*)$/i;
const ANSWER_HEADING = /^\s*(answer\s*key|answers?|correct\s*answers?|answer\s*sheet)\b/i;
const ANSWER_INSTRUCTION =
  /\b(answer\s+(all|the following|each|these|every|questions?)|choose|select|circle|write|on\s+the\s+(final|last)\s+page)\b/i;

function normalizeText(value = '') {
  return String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanInline(value = '') {
  return String(value)
    .replace(PAGE_MARKER, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–—]+/, '')
    .replace(/[\s,;:.\-–—]+$/, '')
    .trim();
}

function buildTextFromContent(items) {
  let output = '';
  let lastY = null;

  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const y = Math.round(item.transform?.[5] ?? 0);

    if (lastY !== null && Math.abs(y - lastY) > 2) {
      output += '\n';
    } else if (item.hasEOL) {
      output += '\n';
    }

    output += item.str;
    if (item.hasEOL) output += '\n';
    lastY = y;
  }

  return output;
}

async function extractTextLayer(buffer) {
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
      pages.push(`\n--- PAGE ${pageNumber} ---\n${buildTextFromContent(content.items)}`);
    }
    return { text: normalizeText(pages.join('\n')), pages: document.numPages };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

async function extractOcrText(filePath, onProgress = () => {}) {
  await fs.mkdir(tesseractCacheDir, { recursive: true });

  const document = await pdf(filePath, { scale: 2 });
  const worker = await createWorker('eng', 1, { cachePath: tesseractCacheDir });
  const pages = [];

  try {
    let current = 0;
    for await (const image of document) {
      current += 1;
      const { data } = await worker.recognize(image);
      pages.push(`\n--- PAGE ${current} ---\n${data.text}`);
      await onProgress({ current, total: document.length });
    }
  } finally {
    await worker.terminate().catch(() => {});
  }

  return { text: normalizeText(pages.join('\n')), pages: pages.length };
}

function splitAnswerSection(input) {
  const text = normalizeText(input);
  const lines = text.split('\n');

  let headingIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (!ANSWER_HEADING.test(lines[index]) || ANSWER_INSTRUCTION.test(lines[index])) continue;
    const candidateText = lines.slice(index).join('\n');
    if (parseAnswerKey(candidateText).size === 0) continue;
    headingIndex = index;
    break;
  }

  if (headingIndex >= 0) {
    return {
      body: lines.slice(0, headingIndex).join('\n'),
      answerText: lines.slice(headingIndex).join('\n')
    };
  }

  const compactPatterns = [
    /(?:\b(?:Q(?:uestion)?\s*)?\d{1,3}\s*[.)\-:]\s*\(?(?:option\s*)?[A-D]\)?\s*){3,}/i,
    /(?:\b(?:Q(?:uestion)?\s*)?\d{1,3}\s*\(\s*[A-D]\)\s*){3,}/i,
    /(?:\bQ(?:uestion)?\s*\d{1,3}\s*\(?(?:option\s*)?[A-D]\)?\s*){3,}/i
  ];
  const match = compactPatterns.map((pattern) => pattern.exec(text)).find(Boolean);
  if (match) {
    return {
      body: text.slice(0, match.index),
      answerText: text.slice(match.index)
    };
  }

  return { body: text, answerText: '' };
}

function parseAnswerKey(answerText = '') {
  const answers = new Map();
  if (!answerText) return answers;

  const pattern =
    /(?:(?:Q(?:uestion)?|Q\.)\s*)?(\d{1,3})\s*[.)\-:=|]?\s*\(?(?:option\s*)?([A-D8])\)?/gi;
  let match;
  while ((match = pattern.exec(answerText))) {
    const number = Number(match[1]);
    const letter = match[2].toUpperCase() === '8' ? 'B' : match[2].toUpperCase();
    const index = 'ABCD'.indexOf(letter);
    if (number > 0 && number <= 1000 && index >= 0) {
      answers.set(number, index);
    }
  }
  return answers;
}

function parseAnswersFromText(input = '') {
  const text = normalizeText(input);
  if (!text) return new Map();

  const { answerText } = splitAnswerSection(text);
  const sectionAnswers = parseAnswerKey(answerText);
  if (sectionAnswers.size > 0) return sectionAnswers;

  return parseAnswerKey(text);
}

function splitQuestionBlocks(input) {
  const body = input.replace(PAGE_MARKER, '\n');
  const lines = body.split('\n');
  const blocks = [];
  let current = null;

  for (const line of lines) {
    const match = line.match(QUESTION_START);
    if (match) {
      if (current) blocks.push(current);
      current = { number: Number(match[1]), text: match[2] || '' };
    } else if (current) {
      current.text += `\n${line}`;
    }
  }
  if (current) blocks.push(current);

  if (blocks.length >= 2) return blocks;

  const normalized = normalizeText(body).replace(/\n+/g, ' ');
  const pattern = /(?:^|\s)(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)\-:]\s+/gi;
  const matches = Array.from(normalized.matchAll(pattern));
  if (matches.length < 2) return blocks;

  return matches.map((match, index) => {
    const start = match.index + match[0].length;
    const end = matches[index + 1]?.index ?? normalized.length;
    return {
      number: Number(match[1]),
      text: normalized.slice(start, end)
    };
  });
}

function findOptionMarkers(input) {
  const found = [];

  const addMarker = (letter, start, end, atLineStart) => {
    const before = input.slice(0, start);
    const lineStart =
      atLineStart ||
      before.lastIndexOf('\n') === -1 ||
      before.slice(before.lastIndexOf('\n') + 1).trim() === '';

    found.push({ letter, start, end, atLineStart: lineStart });
  };

  const punctuated = /(^|[\s(])(?:\(([A-Da-d])\)|([A-Da-d])\s*[.)\-:]\s*)/g;
  let match;
  while ((match = punctuated.exec(input))) {
    const markerStart = match.index + match[1].length;
    addMarker(
      (match[2] || match[3]).toUpperCase(),
      markerStart,
      punctuated.lastIndex,
      true
    );
  }

  const unpunctuatedLine = /(^|\n)([ \t]*)([A-D])(?=[^\s])/g;
  while ((match = unpunctuatedLine.exec(input))) {
    const markerStart = match.index + match[1].length + match[2].length;
    addMarker(match[3], markerStart, markerStart + 1, true);
  }

  found.sort((a, b) => a.start - b.start || b.end - a.end);

  const markers = [];
  for (const marker of found) {
    const previous = markers[markers.length - 1];
    if (previous && previous.start === marker.start) {
      if (marker.end > previous.end) markers[markers.length - 1] = marker;
      continue;
    }
    markers.push(marker);
  }

  return markers;
}

function chooseOptionSequence(markers) {
  const candidates = [];

  for (let index = 0; index < markers.length; index += 1) {
    if (markers[index].letter !== 'A') continue;
    const sequence = [markers[index]];
    let expected = 1;

    for (let next = index + 1; next < markers.length && expected < 4; next += 1) {
      if (markers[next].letter === 'ABCD'[expected]) {
        sequence.push(markers[next]);
        expected += 1;
      }
    }

    if (sequence.length >= 2) candidates.push(sequence);
  }

  if (!candidates.length) return null;

  const lineStart = candidates.find((sequence) => sequence[0].atLineStart);
  if (lineStart) return lineStart;

  return candidates.sort((a, b) => b.length - a.length)[0];
}

function extractInlineAnswer(input) {
  const pattern = /(?:correct\s*answer|answer|ans)\s*[:\-]?\s*\(?([A-D])\)?/i;
  const match = pattern.exec(input);
  if (!match) return null;
  return {
    index: 'ABCD'.indexOf(match[1].toUpperCase()),
    start: match.index,
    end: match.index + match[0].length
  };
}

function parseQuestionBlock(block) {
  const inlineAnswer = extractInlineAnswer(block.text);
  let working = block.text;
  if (inlineAnswer) {
    working = `${working.slice(0, inlineAnswer.start)} ${working.slice(inlineAnswer.end)}`;
  }

  const markers = findOptionMarkers(working);
  const sequence = chooseOptionSequence(markers);

  if (!sequence) {
    return {
      number: block.number,
      text: cleanInline(working),
      options: [],
      correctOptionIndex: inlineAnswer?.index ?? null,
      explanation: '',
      warnings: ['Could not detect answer options A-D.']
    };
  }

  const text = cleanInline(working.slice(0, sequence[0].start));
  const options = [];
  let starredIndex = null;

  for (let index = 0; index < sequence.length; index += 1) {
    const start = sequence[index].end;
    const end = sequence[index + 1]?.start ?? working.length;
    let optionText = cleanInline(working.slice(start, end));
    const starred = /^\*+/.test(optionText) || /\*+$/.test(optionText);

    if (starred && starredIndex === null) starredIndex = index;
    optionText = optionText.replace(/^\*+/, '').replace(/\*+$/, '').trim();
    options.push(optionText);
  }

  const warnings = [];
  if (!text) warnings.push('Question text is empty.');
  if (options.length !== 4) warnings.push(`Expected 4 options but found ${options.length}.`);
  if (options.some((option) => !option)) warnings.push('One or more options are empty.');

  const correctOptionIndex =
    inlineAnswer?.index ?? starredIndex ?? null;

  if (correctOptionIndex === null) warnings.push('No correct answer was detected.');
  if (correctOptionIndex !== null && correctOptionIndex >= options.length) {
    warnings.push('Detected correct answer is outside the available options.');
  }

  return {
    number: block.number,
    text,
    options,
    correctOptionIndex:
      correctOptionIndex !== null && correctOptionIndex < options.length
        ? correctOptionIndex
        : null,
    explanation: '',
    warnings
  };
}

export function parseQuestions(input, { answerMap: suppliedAnswerMap = new Map() } = {}) {
  const text = normalizeText(input);
  const { body, answerText } = splitAnswerSection(text);
  const embeddedAnswerMap = parseAnswerKey(answerText);
  const externalAnswerMap =
    suppliedAnswerMap instanceof Map ? suppliedAnswerMap : new Map(Object.entries(suppliedAnswerMap || {}));
  const blocks = splitQuestionBlocks(body);
  const questions = [];
  const seen = new Set();

  for (const block of blocks) {
    if (seen.has(block.number)) continue;
    seen.add(block.number);

    const question = parseQuestionBlock(block);
    if (!question.text && question.options.length === 0) continue;

    const externalAnswer = externalAnswerMap.get(block.number);
    if (
      Number.isInteger(externalAnswer) &&
      externalAnswer >= 0 &&
      externalAnswer < question.options.length
    ) {
      question.correctOptionIndex = externalAnswer;
      question.warnings = question.warnings.filter((warning) => !warning.includes('No correct answer'));
    } else if (question.correctOptionIndex === null && embeddedAnswerMap.has(block.number)) {
      const embeddedAnswer = embeddedAnswerMap.get(block.number);
      if (embeddedAnswer >= 0 && embeddedAnswer < question.options.length) {
        question.correctOptionIndex = embeddedAnswer;
        question.warnings = question.warnings.filter((warning) => !warning.includes('No correct answer'));
      }
    }

    questions.push(question);
  }

  return {
    questions,
    answerKeyFound: embeddedAnswerMap.size > 0 || externalAnswerMap.size > 0
  };
}

function buildStats(questions, answerKeyFound, extra = {}) {
  const warningsCount = questions.reduce((total, question) => total + question.warnings.length, 0);
  return {
    questionCount: questions.length,
    answeredCount: questions.filter((question) => question.correctOptionIndex !== null).length,
    answerKeyFound,
    warningsCount,
    ...extra
  };
}

export async function extractAnswerKeyFromPdf(
  filePath,
  { onProgress = () => {}, forceOcr = false } = {}
) {
  const buffer = await fs.readFile(filePath);
  const textLayer = forceOcr ? { text: '', pages: 0 } : await extractTextLayer(buffer);
  const textAnswers = parseAnswersFromText(textLayer.text);
  const needsOcr = forceOcr || textAnswers.size === 0;

  if (!needsOcr) {
    return {
      text: textLayer.text,
      pages: textLayer.pages,
      source: 'text',
      answers: textAnswers,
      answerKeyFound: textAnswers.size > 0
    };
  }

  const ocr = await extractOcrText(filePath, onProgress);
  const ocrAnswers = parseAnswersFromText(ocr.text);

  if (ocrAnswers.size >= textAnswers.size) {
    return {
      text: ocr.text,
      pages: ocr.pages,
      source: 'ocr',
      answers: ocrAnswers,
      answerKeyFound: ocrAnswers.size > 0
    };
  }

  return {
    text: textLayer.text,
    pages: textLayer.pages,
    source: 'text',
    answers: textAnswers,
    answerKeyFound: textAnswers.size > 0
  };
}

export async function extractQuestionsFromPdf(
  filePath,
  { onProgress = () => {}, forceOcr = false, answerMap = new Map() } = {}
) {
  const buffer = await fs.readFile(filePath);
  const textLayer = forceOcr ? { text: '', pages: 0 } : await extractTextLayer(buffer);
  const textParsed = parseQuestions(textLayer.text, { answerMap });
  const lettersPerPage =
    textLayer.pages > 0
      ? textLayer.text.replace(/[^a-z0-9]/gi, '').length / textLayer.pages
      : 0;

  const needsOcr =
    forceOcr || textParsed.questions.length === 0 || lettersPerPage < 40;

  if (!needsOcr) {
    return {
      text: textLayer.text,
      pages: textLayer.pages,
      source: 'text',
      ...textParsed
    };
  }

  const ocr = await extractOcrText(filePath, onProgress);
  const ocrParsed = parseQuestions(ocr.text, { answerMap });

  if (ocrParsed.questions.length >= textParsed.questions.length) {
    return {
      text: ocr.text,
      pages: ocr.pages,
      source: 'ocr',
      ...ocrParsed
    };
  }

  return {
    text: textLayer.text,
    pages: textLayer.pages,
    source: 'text',
    ...textParsed
  };
}

export async function runExtractionJob(extractionId) {
  const extraction = await QuestionExtraction.findById(extractionId);
  if (!extraction) return;

  try {
    extraction.status = 'processing';
    extraction.error = undefined;
    extraction.progress = { current: 0, total: 0 };
    await extraction.save();

    const answerKey = extraction.answerKeyFilePath
      ? await extractAnswerKeyFromPdf(extraction.answerKeyFilePath)
      : { text: '', pages: 0, source: null, answers: new Map(), answerKeyFound: false };

    const result = await extractQuestionsFromPdf(extraction.filePath, {
      answerMap: answerKey.answers,
      onProgress: async ({ current, total }) => {
        extraction.progress = { current, total };
        await extraction.save().catch(() => {});
      }
    });

    const answerKeySource = answerKey.answerKeyFound
      ? answerKey.source
      : result.answerKeyFound
        ? 'embedded'
        : null;
    const answeredCount = result.questions.filter(
      (question) => question.correctOptionIndex !== null
    ).length;

    extraction.status = 'ready';
    extraction.source = result.source;
    extraction.pages = result.pages;
    extraction.rawText = result.text;
    extraction.answerKeyPages = answerKey.pages || 0;
    extraction.answerKeySource = answerKeySource;
    extraction.answerKeyRawText = answerKey.text || '';
    extraction.questions = result.questions.map((question) => ({
      ...question,
      options: question.options.map((text) => ({ text }))
    }));
    extraction.stats = buildStats(result.questions, result.answerKeyFound, {
      answerKeySource,
      answerKeyAnswerCount: answerKey.answers?.size || 0,
      answerKeyMatchedCount: answeredCount
    });
    extraction.progress = { current: result.pages, total: result.pages };
    await extraction.save();

    await Quiz.findByIdAndUpdate(extraction.quiz, {
      extractionStatus: 'ready',
      extractionValidated: false,
      latestExtraction: extraction._id
    });
  } catch (error) {
    extraction.status = 'failed';
    extraction.error = error?.message || 'Unable to extract questions from this PDF.';
    await extraction.save().catch(() => {});

    await Quiz.findByIdAndUpdate(extraction.quiz, {
      extractionStatus: 'failed',
      extractionValidated: false,
      latestExtraction: extraction._id
    }).catch(() => {});
  }
}

export {
  splitAnswerSection,
  parseAnswerKey,
  splitQuestionBlocks,
  findOptionMarkers,
  parseAnswersFromText
};
