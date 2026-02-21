// src/app.js  —  Entry point
require('dotenv').config();  // MUST be first
const express = require('express');

const { register, login } = require('./controllers/authController');
const { submitAssignment, gradeSubmission } = require('./controllers/assignmentController');
const { runAIGrading } = require('./controllers/aiController');
const { authenticate, authorize } = require('./middleware/authMiddleware');

const app = express();
app.use(express.json());

// ─── Auth Routes (public) ─────────────────────────────────────────────────────
app.post('/auth/register', register);
app.post('/auth/login',    login);

// ─── Assignment Routes ────────────────────────────────────────────────────────

// Student submits to an assignment
app.post(
  '/assignments/:assignmentId/submit',
  authenticate,
  authorize('STUDENT'),
  submitAssignment
);

// Teacher grades a submission
app.patch(
  '/submissions/:submissionId/grade',
  authenticate,
  authorize('TEACHER', 'ADMIN'),
  gradeSubmission
);

// Teacher/Admin: trigger AI grading for a submission (re-run)
app.post(
  '/submissions/:submissionId/run-ai',
  authenticate,
  authorize('TEACHER', 'ADMIN'),
  runAIGrading
);

// ─── Start Server ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
