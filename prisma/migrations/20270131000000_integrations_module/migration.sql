-- CreateTable
CREATE TABLE "int_connector_instances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secrets" TEXT,
    "status" TEXT NOT NULL DEFAULT 'INACTIVE',
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastTestAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestMessage" TEXT,
    "syncFrequencyMinutes" INTEGER,
    "conflictPolicy" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "int_connector_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_sync_jobs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT,
    "direction" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" TEXT,
    "totalItems" INTEGER,
    "okItems" INTEGER,
    "errorItems" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,
    "summary" JSONB,
    "params" JSONB,
    "requestedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_sync_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_sync_item_errors" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "reference" TEXT,
    "field" TEXT,
    "message" TEXT NOT NULL,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_sync_item_errors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_sync_mappings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "internalId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "int_sync_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_api_usage_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "apiKeyId" INTEGER,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_api_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_payment_batches" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT,
    "payrollRunId" INTEGER,
    "reference" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'SALARIES',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalAmount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "totalLines" INTEGER NOT NULL,
    "fileContentEnc" TEXT,
    "fileHash" TEXT,
    "fileGeneratedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT,
    "preparedById" INTEGER NOT NULL,
    "approvedById" INTEGER,
    "approvedAt" TIMESTAMP(3),
    "sentById" INTEGER,
    "sentAt" TIMESTAMP(3),
    "returnImportedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "int_payment_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_payment_batch_lines" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "ibanEnc" TEXT NOT NULL,
    "beneficiary" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rejectionReason" TEXT,

    CONSTRAINT "int_payment_batch_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_biometric_devices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT,
    "name" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "facilityId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'PUSH',
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Luanda',
    "tokenHash" TEXT NOT NULL,
    "tokenPreview" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastContactAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "int_biometric_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_biometric_user_maps" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "deviceUserId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_biometric_user_maps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_raw_attendance_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "deviceUserId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "type" TEXT,
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "unmatched" BOOLEAN NOT NULL DEFAULT false,
    "eventHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_raw_attendance_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_email_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT,
    "provider" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_email_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_email_suppressions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_email_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_calendar_feeds" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'MINE',
    "tokenHash" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_calendar_feeds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_lms_results" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "connectorId" TEXT,
    "externalUserId" TEXT NOT NULL,
    "externalCourseId" TEXT NOT NULL,
    "userId" INTEGER,
    "courseId" INTEGER,
    "status" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "completedAt" TIMESTAMP(3),
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "int_lms_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_connector_instances_tenantId_category_idx" ON "int_connector_instances"("tenantId", "category");

-- CreateIndex
CREATE INDEX "int_connector_instances_tenantId_status_idx" ON "int_connector_instances"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "int_sync_jobs_idempotencyKey_key" ON "int_sync_jobs"("idempotencyKey");

-- CreateIndex
CREATE INDEX "int_sync_jobs_tenantId_status_idx" ON "int_sync_jobs"("tenantId", "status");

-- CreateIndex
CREATE INDEX "int_sync_jobs_connectorId_status_idx" ON "int_sync_jobs"("connectorId", "status");

-- CreateIndex
CREATE INDEX "int_sync_jobs_tenantId_createdAt_idx" ON "int_sync_jobs"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "int_sync_item_errors_jobId_resolved_idx" ON "int_sync_item_errors"("jobId", "resolved");

-- CreateIndex
CREATE INDEX "int_sync_mappings_connectorId_entity_externalId_idx" ON "int_sync_mappings"("connectorId", "entity", "externalId");

-- CreateIndex
CREATE INDEX "int_sync_mappings_tenantId_idx" ON "int_sync_mappings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "int_sync_mappings_connectorId_entity_internalId_key" ON "int_sync_mappings"("connectorId", "entity", "internalId");

-- CreateIndex
CREATE INDEX "int_api_usage_logs_tenantId_createdAt_idx" ON "int_api_usage_logs"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "int_api_usage_logs_apiKeyId_createdAt_idx" ON "int_api_usage_logs"("apiKeyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "int_payment_batches_idempotencyKey_key" ON "int_payment_batches"("idempotencyKey");

-- CreateIndex
CREATE INDEX "int_payment_batches_tenantId_status_idx" ON "int_payment_batches"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "int_payment_batches_tenantId_reference_key" ON "int_payment_batches"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "int_payment_batch_lines_batchId_status_idx" ON "int_payment_batch_lines"("batchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "int_payment_batch_lines_batchId_userId_key" ON "int_payment_batch_lines"("batchId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "int_biometric_devices_tokenHash_key" ON "int_biometric_devices"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "int_biometric_devices_tenantId_serialNumber_key" ON "int_biometric_devices"("tenantId", "serialNumber");

-- CreateIndex
CREATE INDEX "int_biometric_user_maps_userId_idx" ON "int_biometric_user_maps"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "int_biometric_user_maps_deviceId_deviceUserId_key" ON "int_biometric_user_maps"("deviceId", "deviceUserId");

-- CreateIndex
CREATE UNIQUE INDEX "int_raw_attendance_events_eventHash_key" ON "int_raw_attendance_events"("eventHash");

-- CreateIndex
CREATE INDEX "int_raw_attendance_events_tenantId_processed_idx" ON "int_raw_attendance_events"("tenantId", "processed");

-- CreateIndex
CREATE INDEX "int_raw_attendance_events_deviceId_deviceUserId_idx" ON "int_raw_attendance_events"("deviceId", "deviceUserId");

-- CreateIndex
CREATE INDEX "int_email_logs_tenantId_createdAt_idx" ON "int_email_logs"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "int_email_suppressions_tenantId_email_key" ON "int_email_suppressions"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "int_calendar_feeds_tokenHash_key" ON "int_calendar_feeds"("tokenHash");

-- CreateIndex
CREATE INDEX "int_calendar_feeds_tenantId_userId_idx" ON "int_calendar_feeds"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "int_lms_results_tenantId_applied_idx" ON "int_lms_results"("tenantId", "applied");

-- AddForeignKey
ALTER TABLE "int_sync_item_errors" ADD CONSTRAINT "int_sync_item_errors_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "int_sync_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_payment_batch_lines" ADD CONSTRAINT "int_payment_batch_lines_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "int_payment_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_biometric_user_maps" ADD CONSTRAINT "int_biometric_user_maps_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "int_biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_raw_attendance_events" ADD CONSTRAINT "int_raw_attendance_events_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "int_biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

