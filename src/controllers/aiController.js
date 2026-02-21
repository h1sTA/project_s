// src/controllers/aiController.js
// Manual trigger for AI grading (e.g. re-run after fixing photo)

const { PrismaClient } = require('@prisma/client');
const { runAIPipeline } = require('../services/aiGradingService');

const prisma = new PrismaClient();

// POST /submissions/:submissionId/run-ai
// Teacher/Admin: start AI grading for this submission (202 Accepted)

const runAIGrading = async (req, res) => {
  try {
    const submissionId = parseInt(req.params.submissionId);
    const teacherId = req.user.userId;

    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { assignment: true },
    });

    if (!submission) {
      return res.status(404).json({ error: 'Submission not found.' });
    }

    if (submission.assignment.teacherId !== teacherId && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'You are not the teacher of this assignment.' });
    }

    setImmediate(() => {
      runAIPipeline(submissionId).catch((err) => console.error('[AI]', err));
    });

    return res.status(202).json({ message: 'AI grading started. Result will appear in the submission shortly.' });
  } catch (error) {
    console.error('[runAIGrading]', error);
    return res.status(500).json({ error: 'Internal server error.' });
  }
};

module.exports = { runAIGrading };
