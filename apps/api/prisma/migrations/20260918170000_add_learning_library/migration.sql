-- 学习库第一版：稿件、版本、收藏与审计。
-- 正文与媒体不进数据库，只保留业务索引与对象存储 object key。

-- CreateEnum
CREATE TYPE "ResourceBrandScope" AS ENUM ('ZHENYAN', 'YEMEI', 'SHARED');
-- CreateEnum
CREATE TYPE "ResourceStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'CHANGES_REQUESTED', 'PUBLISHED', 'ARCHIVED');
-- CreateEnum
CREATE TYPE "ResourceCategory" AS ENUM ('PRIVATE_MESSAGE', 'CONTENT_SHARING', 'DAILY_LEAD_TOP', 'CONSULTATION_FEEDBACK');
-- CreateEnum
CREATE TYPE "ResourceForm" AS ENUM ('TEXT', 'IMAGE_TEXT', 'VIDEO');

-- CreateTable
CREATE TABLE "LearningResource" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "teamId" TEXT,
    "brandScope" "ResourceBrandScope" NOT NULL,
    "category" "ResourceCategory" NOT NULL,
    "form" "ResourceForm" NOT NULL,
    "status" "ResourceStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedRevisionId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "statisticDate" TEXT,
    "reviewerId" TEXT,
    "reviewNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LearningResource_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "LearningResourceRevision" (
    "id" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "ResourceStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bodyKey" TEXT,
    "coverKey" TEXT,
    "mediaKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mediaMimeTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "statisticDate" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewerId" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LearningResourceRevision_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "LearningResourceFavorite" (
    "id" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningResourceFavorite_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "LearningResourceAudit" (
    "id" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "revisionId" TEXT,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL DEFAULT '',
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningResourceAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LearningResource_brandScope_status_publishedAt_idx" ON "LearningResource"("brandScope", "status", "publishedAt");
-- CreateIndex
CREATE INDEX "LearningResource_category_publishedAt_idx" ON "LearningResource"("category", "publishedAt");
-- CreateIndex
CREATE INDEX "LearningResource_authorId_status_idx" ON "LearningResource"("authorId", "status");
-- CreateIndex
CREATE INDEX "LearningResource_status_updatedAt_idx" ON "LearningResource"("status", "updatedAt");
-- CreateIndex
CREATE INDEX "LearningResourceRevision_resourceId_status_idx" ON "LearningResourceRevision"("resourceId", "status");
-- CreateIndex
CREATE INDEX "LearningResourceRevision_status_submittedAt_idx" ON "LearningResourceRevision"("status", "submittedAt");
-- CreateIndex
CREATE UNIQUE INDEX "LearningResourceRevision_resourceId_version_key" ON "LearningResourceRevision"("resourceId", "version");
-- CreateIndex
CREATE INDEX "LearningResourceFavorite_userId_createdAt_idx" ON "LearningResourceFavorite"("userId", "createdAt");
-- CreateIndex
CREATE UNIQUE INDEX "LearningResourceFavorite_resourceId_userId_key" ON "LearningResourceFavorite"("resourceId", "userId");
-- CreateIndex
CREATE INDEX "LearningResourceAudit_resourceId_createdAt_idx" ON "LearningResourceAudit"("resourceId", "createdAt");
-- CreateIndex
CREATE INDEX "LearningResourceAudit_actorId_createdAt_idx" ON "LearningResourceAudit"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "LearningResourceRevision" ADD CONSTRAINT "LearningResourceRevision_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "LearningResource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
