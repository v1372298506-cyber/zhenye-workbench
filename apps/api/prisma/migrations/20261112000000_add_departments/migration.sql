BEGIN;

CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "headMemberId" TEXT,
    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Team" ADD COLUMN "departmentId" TEXT;
CREATE UNIQUE INDEX "Department_brand_name_key" ON "Department"("brand", "name");
CREATE INDEX "Team_departmentId_idx" ON "Team"("departmentId");
ALTER TABLE "Team" ADD CONSTRAINT "Team_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "ManagementReview_date_managerId_key";
CREATE UNIQUE INDEX "ManagementReview_date_managerId_teamId_key" ON "ManagementReview"("date", "managerId", "teamId");

COMMIT;
