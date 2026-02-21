// src/controllers/assignmentController.js

const { PrismaClient } = require('@prisma/client');
const { runAIPipeline } = require('../services/aiGradingService');

const prisma = new PrismaClient();

// ─── STUDENT: Submit an Assignment ───────────────────────────────────────────
// POST /assignments/:assignmentId/submit
// Body: { fileUrl: string }

const submitAssignment = async (req, res) => {
  try {
    const studentId = req.user.userId;
    const assignmentId = parseInt(req.params.assignmentId);
    const { fileUrl } = req.body;

    if (!fileUrl) {
      return res.status(400).json({ error: 'fileUrl is required.' });
    }

    // Make sure the assignment exists and the deadline hasn't passed
    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
    });

    if (!assignment) {
      return res.status(404).json({ error: 'Assignment not found.' });
    }

    if (new Date() > assignment.deadline) {
      return res.status(400).json({ error: 'The deadline for this assignment has passed.' });
    }

    // Upsert: allow re-submission before the deadline (replaces prior submission)
    const submission = await prisma.submission.upsert({
      where: {
        assignmentId_studentId: { assignmentId, studentId },
      },
      update: {
        fileUrl,
        submittedAt: new Date(),
      },
      create: {
        fileUrl,
        assignmentId,
        studentId,
      },
    });

    // Run AI grading pipeline asynchronously (do not block response)
    setImmediate(() => {
      runAIPipeline(submission.id).catch((err) => console.error('[AI]', err));
    });

    return res.status(201).json({ message: 'Assignment submitted successfully.', submission });
  } catch (error) {
    console.error('[submitAssignment]', error);
    return res.status(500).json({ error: 'Internal server error.' });
  }
};

// ─── TEACHER: Grade a Submission ─────────────────────────────────────────────
// PATCH /submissions/:submissionId/grade
// Body: { score: float, feedback?: string }

const gradeSubmission = async (req, res) => {
  try {
    const teacherId = req.user.userId;
    const submissionId = parseInt(req.params.submissionId);
    const { score, feedback } = req.body;

    if (score === undefined || score === null) {
      return res.status(400).json({ error: 'score is required.' });
    }

    if (typeof score !== 'number' || score < 0 || score > 100) {
      return res.status(400).json({ error: 'score must be a number between 0 and 100.' });
    }

    // Fetch the submission and verify ownership through the assignment's teacher
    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { assignment: true },
    });

    if (!submission) {
      return res.status(404).json({ error: 'Submission not found.' });
    }

    // Ensure the grading teacher owns the assignment
    if (submission.assignment.teacherId !== teacherId) {
      return res.status(403).json({ error: 'You are not the teacher of this assignment.' });
    }

    const gradedSubmission = await prisma.submission.update({
      where: { id: submissionId },
      data: {
        score,
        feedback: feedback ?? null,
      },
    });

    return res.status(200).json({ message: 'Submission graded successfully.', submission: gradedSubmission });
  } catch (error) {
    console.error('[gradeSubmission]', error);
    return res.status(500).json({ error: 'Internal server error.' });
  }
};

module.exports = { submitAssignment, gradeSubmission };
