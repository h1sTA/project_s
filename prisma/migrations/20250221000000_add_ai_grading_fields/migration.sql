-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN "maxScore" INTEGER NOT NULL DEFAULT 100;

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN "needsTeacherReview" BOOLEAN NOT NULL DEFAULT false;
