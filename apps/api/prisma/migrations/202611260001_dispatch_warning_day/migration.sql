CREATE TABLE "DispatchWarningDay" (
    "sourceDate" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "rows" JSONB NOT NULL,
    "pendingCount" INTEGER NOT NULL,
    "retryable" BOOLEAN NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DispatchWarningDay_pkey" PRIMARY KEY ("sourceDate", "teamId")
);
