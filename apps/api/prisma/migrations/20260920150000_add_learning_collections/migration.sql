-- 学习库合集：仅保存策展索引和私有 OSS 封面 key，正文与媒体仍不进入数据库。

CREATE TABLE "LearningCollection" (
    "id" TEXT NOT NULL,
    "brandScope" "ResourceBrandScope" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "coverKey" TEXT,
    "createdBy" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LearningCollection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LearningCollectionItem" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LearningCollectionItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LearningCollection_brandScope_sort_updatedAt_idx" ON "LearningCollection"("brandScope", "sort", "updatedAt");
CREATE INDEX "LearningCollectionItem_collectionId_position_idx" ON "LearningCollectionItem"("collectionId", "position");
CREATE INDEX "LearningCollectionItem_resourceId_idx" ON "LearningCollectionItem"("resourceId");
CREATE UNIQUE INDEX "LearningCollectionItem_collectionId_resourceId_key" ON "LearningCollectionItem"("collectionId", "resourceId");

ALTER TABLE "LearningCollectionItem" ADD CONSTRAINT "LearningCollectionItem_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "LearningCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
