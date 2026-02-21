// src/services/aiGradingService.js
// AI pipeline: Layer 1 (Vision/OCR) + Layer 2 (Logic Evaluator)

const OpenAI = require('openai');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OCR_CONFIDENCE_THRESHOLD = 0.7;
const EVALUATOR_CONFIDENCE_THRESHOLD = 0.8;

// ─── System prompts (strict JSON + confidence) ─────────────────────────────────

const SYSTEM_PROMPT_OCR = `You are an OCR system for handwritten student work. Your ONLY output must be a single valid JSON object, no other text, no markdown.
Output format: {"text": "<full transcribed text from the image>", "confidence": <number between 0.0 and 1.0>}
- "text": exact text you see (Russian/math symbols). If unreadable, put empty string or best guess.
- "confidence": how confident you are that the transcription is correct (0.0 = unreadable, 1.0 = certain).
Return ONLY the JSON object, no code block, no explanation.`;

const SYSTEM_PROMPT_EVALUATOR = `You are an automatic grader for school homework (Russian language or math). Your ONLY output must be a single valid JSON object, no other text, no markdown.
Output format: {"score": <number>, "feedback": "<short comment for the student>", "confidence": <number between 0.0 and 1.0>}
- "score": grade from 0 to maxScore (maxScore will be provided). Must be a number.
- "feedback": brief constructive feedback in Russian.
- "confidence": how confident you are in this grade (0.0 = guess, 1.0 = certain).
Return ONLY the JSON object. No code block, no explanation.`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function parseJsonFromResponse(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  const codeBlock = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlock) s = codeBlock[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function getOpenAIClient() {
  if (!OPENAI_API_KEY) return null;
  return new OpenAI({ apiKey: OPENAI_API_KEY });
}

// ─── Layer 1: Vision & OCR ───────────────────────────────────────────────────
// Returns { text, confidence }. On error or invalid JSON: confidence = 0, text = "".

async function visionOCR(imageUrl) {
  const client = getOpenAIClient();
  if (!client) {
    return { text: '', confidence: 0 };
  }
  try {
    const response = await client.chat.completions.create({
      model: 'gpt-4o',
      max_tokens: 1024,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT_OCR },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Transcribe all text from this image. Return only the JSON object.' },
            { type: 'image_url', image_url: { url: imageUrl } },
          ],
        },
      ],
    });
    const content = response.choices?.[0]?.message?.content;
    const parsed = parseJsonFromResponse(content);
    if (!parsed || typeof parsed.confidence !== 'number') {
      return { text: parsed?.text ?? '', confidence: 0 };
    }
    const confidence = Math.max(0, Math.min(1, parsed.confidence));
    const text = typeof parsed.text === 'string' ? parsed.text : '';
    return { text, confidence };
  } catch (err) {
    console.error('[visionOCR]', err);
    return { text: '', confidence: 0 };
  }
}

// ─── Layer 2: Logic Evaluator ─────────────────────────────────────────────────
// Returns { score, feedback, confidence }. On error: confidence = 0.

async function logicEvaluator(text, maxScore) {
  const client = getOpenAIClient();
  if (!client) {
    return { score: 0, feedback: '', confidence: 0 };
  }
  const normalizedMax = Math.max(1, Math.min(100, Number(maxScore) || 100));
  try {
    const response = await client.chat.completions.create({
      model: 'gpt-4o',
      max_tokens: 512,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT_EVALUATOR },
        {
          role: 'user',
          content: `maxScore: ${normalizedMax}. Student's work (transcribed):\n\n${text}\n\nReturn only the JSON object with score (0 to ${normalizedMax}), feedback (in Russian), and confidence.`,
        },
      ],
    });
    const content = response.choices?.[0]?.message?.content;
    const parsed = parseJsonFromResponse(content);
    if (!parsed || typeof parsed.confidence !== 'number') {
      return { score: 0, feedback: '', confidence: 0 };
    }
    const confidence = Math.max(0, Math.min(1, parsed.confidence));
    let score = Number(parsed.score);
    if (Number.isNaN(score) || score < 0) score = 0;
    if (score > normalizedMax) score = normalizedMax;
    const feedback = typeof parsed.feedback === 'string' ? parsed.feedback : '';
    return { score, feedback, confidence };
  } catch (err) {
    console.error('[logicEvaluator]', err);
    return { score: 0, feedback: '', confidence: 0 };
  }
}

// ─── Full pipeline: load submission → Layer 1 → (optional) Layer 2 → update DB ─

async function runAIPipeline(submissionId) {
  try {
    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { assignment: true },
    });
    if (!submission?.fileUrl) {
      console.error('[runAIPipeline] Submission not found or no fileUrl:', submissionId);
      return;
    }

    if (!OPENAI_API_KEY) {
      await prisma.submission.update({
        where: { id: submissionId },
        data: { needsTeacherReview: true },
      });
      return;
    }

    const maxScore = Math.max(1, Math.min(100, submission.assignment?.maxScore ?? 100));

    // Layer 1: Vision & OCR
    const { text, confidence: ocrConfidence } = await visionOCR(submission.fileUrl);

    if (ocrConfidence < OCR_CONFIDENCE_THRESHOLD) {
      await prisma.submission.update({
        where: { id: submissionId },
        data: {
          needsTeacherReview: true,
          feedback: 'Текст неразборчив. Требуется проверка учителя.',
        },
      });
      return;
    }

    // Layer 2: Logic Evaluator
    const { score, feedback, confidence: evalConfidence } = await logicEvaluator(text, maxScore);

    if (evalConfidence >= EVALUATOR_CONFIDENCE_THRESHOLD) {
      await prisma.submission.update({
        where: { id: submissionId },
        data: {
          score,
          feedback: feedback || null,
          needsTeacherReview: false,
        },
      });
    } else {
      await prisma.submission.update({
        where: { id: submissionId },
        data: { needsTeacherReview: true },
      });
    }
  } catch (err) {
    console.error('[runAIPipeline]', submissionId, err);
    try {
      await prisma.submission.update({
        where: { id: submissionId },
        data: { needsTeacherReview: true },
      });
    } catch (e) {
      console.error('[runAIPipeline] update failed', e);
    }
  }
}

module.exports = { visionOCR, logicEvaluator, runAIPipeline };
