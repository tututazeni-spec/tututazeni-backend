-- CreateEnum
CREATE TYPE "AttScheduleType" AS ENUM ('FIXED', 'FLEXIBLE', 'SHIFTS', 'PART_TIME', 'EXEMPT');

-- CreateEnum
CREATE TYPE "AttAssignmentScope" AS ENUM ('COMPANY', 'DEPARTMENT', 'TEAM', 'POSITION', 'LOCATION', 'USER');

-- CreateEnum
CREATE TYPE "AttHolidayKind" AS ENUM ('NATIONAL', 'LOCAL', 'COMPANY', 'BRIDGE', 'CLOSURE');

-- CreateEnum
CREATE TYPE "AttEntryType" AS ENUM ('CLOCK_IN', 'BREAK_START', 'BREAK_END', 'CLOCK_OUT');

-- CreateEnum
CREATE TYPE "AttEntrySource" AS ENUM ('WEB', 'MOBILE', 'QR', 'DEVICE', 'IMPORT', 'MANUAL');

-- CreateEnum
CREATE TYPE "AttRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttDayStatus" AS ENUM ('PRESENT', 'LATE', 'EARLY_LEAVE', 'JUSTIFIED_ABSENCE', 'UNJUSTIFIED_ABSENCE', 'DAY_OFF', 'HOLIDAY', 'LEAVE', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "AttShiftKind" AS ENUM ('MORNING', 'AFTERNOON', 'NIGHT', 'OFF', 'ON_CALL');

-- CreateEnum
CREATE TYPE "AttShiftStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttShiftSource" AS ENUM ('MANUAL', 'ROTATION', 'ROSTER', 'SWAP');

-- CreateEnum
CREATE TYPE "AttSwapStatus" AS ENUM ('PENDING_PEER', 'PENDING_MANAGER', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttOvertimeStatus" AS ENUM ('PENDING', 'PENDING_HR', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttOvertimeOrigin" AS ENUM ('REQUESTED', 'DETECTED');

-- CreateEnum
CREATE TYPE "AttOvertimeDayType" AS ENUM ('WORKDAY', 'REST_DAY', 'HOLIDAY', 'NIGHT');

-- CreateEnum
CREATE TYPE "AttCompensationTarget" AS ENUM ('PAYMENT', 'TIME_BANK');

-- CreateEnum
CREATE TYPE "AttLedgerType" AS ENUM ('CREDIT', 'DEBIT', 'ADJUSTMENT', 'EXPIRATION');

-- CreateEnum
CREATE TYPE "AttLedgerSource" AS ENUM ('OVERTIME', 'REST_DAY_WORK', 'LATENESS', 'COMPENSATION_LEAVE', 'MANUAL', 'EXPIRY', 'YEAR_TRANSITION');

-- CreateEnum
CREATE TYPE "AttRosterStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AttSlotStatus" AS ENUM ('ASSIGNED', 'OPEN');

-- CreateEnum
CREATE TYPE "AttAvailabilityKind" AS ENUM ('AVAILABLE', 'PREFERRED', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "AttAlertKind" AS ENUM ('RECURRENT_LATE', 'CONSECUTIVE_ABSENCE', 'MISSING_ENTRY', 'SUSPICIOUS_ENTRY', 'OVERTIME_EXCESS', 'REST_VIOLATION', 'TIMEBANK_EXPIRING', 'TIMEBANK_LIMIT');

-- CreateEnum
CREATE TYPE "AttAlertStatus" AS ENUM ('NEW', 'IN_REVIEW', 'RESOLVED', 'IGNORED');

-- CreateEnum
CREATE TYPE "AttPeriodStatus" AS ENUM ('CLOSED', 'REOPENED');

-- CreateTable
CREATE TABLE "att_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Luanda',
    "dailyNormalMinutes" INTEGER NOT NULL DEFAULT 480,
    "weeklyNormalMinutes" INTEGER NOT NULL DEFAULT 2640,
    "minRestBetweenShiftsMin" INTEGER NOT NULL DEFAULT 660,
    "maxConsecutiveDays" INTEGER NOT NULL DEFAULT 6,
    "nightStart" TEXT NOT NULL DEFAULT '20:00',
    "nightEnd" TEXT NOT NULL DEFAULT '06:00',
    "nightPremiumPct" DECIMAL(5,2) NOT NULL DEFAULT 25,
    "overtimeRates" JSONB,
    "overtimeDailyLimitMin" INTEGER NOT NULL DEFAULT 120,
    "overtimeWeeklyLimitMin" INTEGER NOT NULL DEFAULT 0,
    "overtimeMonthlyLimitMin" INTEGER NOT NULL DEFAULT 0,
    "overtimeAnnualLimitMin" INTEGER NOT NULL DEFAULT 7200,
    "overtimeHrThresholdMin" INTEGER NOT NULL DEFAULT 0,
    "overtimeWarnPct" INTEGER NOT NULL DEFAULT 80,
    "overtimeOverLimitPolicy" TEXT NOT NULL DEFAULT 'REINFORCED',
    "enabledMethods" TEXT[] DEFAULT ARRAY['WEB', 'MOBILE']::TEXT[],
    "geoEnabled" BOOLEAN NOT NULL DEFAULT false,
    "geoRequired" BOOLEAN NOT NULL DEFAULT false,
    "duplicateWindowSeconds" INTEGER NOT NULL DEFAULT 60,
    "lateToleranceMinutes" INTEGER NOT NULL DEFAULT 10,
    "earlyLeaveToleranceMin" INTEGER NOT NULL DEFAULT 0,
    "roundingMinutes" INTEGER NOT NULL DEFAULT 0,
    "requireConsent" BOOLEAN NOT NULL DEFAULT true,
    "retentionDays" INTEGER NOT NULL DEFAULT 1825,
    "timeBankEnabled" BOOLEAN NOT NULL DEFAULT true,
    "timeBankMinBalanceMin" INTEGER NOT NULL DEFAULT -480,
    "timeBankMaxBalanceMin" INTEGER NOT NULL DEFAULT 4800,
    "timeBankAllowNegative" BOOLEAN NOT NULL DEFAULT false,
    "timeBankExpiryDays" INTEGER NOT NULL DEFAULT 365,
    "timeBankExpiryPolicy" TEXT NOT NULL DEFAULT 'LOSE',
    "timeBankFactors" JSONB,
    "swapMinNoticeHours" INTEGER NOT NULL DEFAULT 24,
    "publishMinNoticeHours" INTEGER NOT NULL DEFAULT 72,
    "alertLateCount" INTEGER NOT NULL DEFAULT 3,
    "alertLateWindowDays" INTEGER NOT NULL DEFAULT 30,
    "alertAbsenceConsecutive" INTEGER NOT NULL DEFAULT 2,
    "alertTimeBankExpiryDays" INTEGER NOT NULL DEFAULT 30,
    "alertUnusualStartHour" INTEGER NOT NULL DEFAULT 5,
    "alertUnusualEndHour" INTEGER NOT NULL DEFAULT 23,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_holidays" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "AttHolidayKind" NOT NULL DEFAULT 'NATIONAL',
    "location" TEXT,
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_schedules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "AttScheduleType" NOT NULL DEFAULT 'FIXED',
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "toleranceMinutes" INTEGER,
    "roundingMinutes" INTEGER,
    "breakDeductionMode" TEXT NOT NULL DEFAULT 'NONE',
    "minDailyMinutes" INTEGER,
    "minWeeklyMinutes" INTEGER,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_schedule_days" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "isWorkday" BOOLEAN NOT NULL DEFAULT true,
    "startTime" TEXT,
    "endTime" TEXT,
    "breakStart" TEXT,
    "breakEnd" TEXT,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "breakPaid" BOOLEAN NOT NULL DEFAULT false,
    "expectedMinutes" INTEGER NOT NULL DEFAULT 0,
    "flexStartFrom" TEXT,
    "flexStartTo" TEXT,

    CONSTRAINT "att_schedule_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_schedule_assignments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "scope" "AttAssignmentScope" NOT NULL,
    "scopeRefId" INTEGER,
    "scopeRefTxt" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "reason" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_schedule_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_clock_devices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TERMINAL',
    "location" TEXT,
    "apiKeyHash" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_clock_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_time_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" "AttEntryType" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "localDate" DATE NOT NULL,
    "source" "AttEntrySource" NOT NULL DEFAULT 'WEB',
    "deviceId" TEXT,
    "note" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "locationLabel" TEXT,
    "outsideLocation" BOOLEAN NOT NULL DEFAULT false,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "suspicious" BOOLEAN NOT NULL DEFAULT false,
    "correctsId" TEXT,
    "isVoid" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_time_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_correction_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'ADD',
    "entryId" TEXT,
    "proposedType" "AttEntryType",
    "proposedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "status" "AttRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "resultEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_correction_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_days" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "status" "AttDayStatus" NOT NULL,
    "scheduleId" TEXT,
    "expectedMinutes" INTEGER NOT NULL DEFAULT 0,
    "workedMinutes" INTEGER NOT NULL DEFAULT 0,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyLeaveMinutes" INTEGER NOT NULL DEFAULT 0,
    "overtimeMinutes" INTEGER NOT NULL DEFAULT 0,
    "balanceMinutes" INTEGER NOT NULL DEFAULT 0,
    "firstIn" TIMESTAMP(3),
    "lastOut" TIMESTAMP(3),
    "hasPending" BOOLEAN NOT NULL DEFAULT false,
    "justificationId" TEXT,
    "unpaidAbsence" BOOLEAN NOT NULL DEFAULT false,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "att_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_justification_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "requiresAttachment" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "att_justification_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_justifications" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ABSENCE',
    "typeId" TEXT,
    "reason" TEXT NOT NULL,
    "attachments" TEXT[],
    "status" "AttRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_justifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_period_closes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "departmentId" INTEGER,
    "status" "AttPeriodStatus" NOT NULL DEFAULT 'CLOSED',
    "closedById" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "summary" JSONB,
    "payrollSynced" BOOLEAN NOT NULL DEFAULT false,
    "reopenReason" TEXT,
    "reopenedById" INTEGER,
    "reopenedAt" TIMESTAMP(3),
    "reopenApprovedById" INTEGER,

    CONSTRAINT "att_period_closes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_shift_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#0F1F3D',
    "kind" "AttShiftKind" NOT NULL DEFAULT 'MORNING',
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "crossesMidnight" BOOLEAN NOT NULL DEFAULT false,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "nightPremiumPct" DECIMAL(5,2),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_shift_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_shift_rotations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pattern" JSONB NOT NULL,
    "cycleLength" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_shift_rotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_shift_rotation_members" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rotationId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "offset" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "att_shift_rotation_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_shift_assignments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "templateId" TEXT,
    "status" "AttShiftStatus" NOT NULL DEFAULT 'DRAFT',
    "source" "AttShiftSource" NOT NULL DEFAULT 'MANUAL',
    "rotationId" TEXT,
    "note" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_shift_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_shift_swap_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requesterId" INTEGER NOT NULL,
    "peerId" INTEGER NOT NULL,
    "requesterDate" DATE NOT NULL,
    "peerDate" DATE NOT NULL,
    "note" TEXT,
    "status" "AttSwapStatus" NOT NULL DEFAULT 'PENDING_PEER',
    "peerRespondedAt" TIMESTAMP(3),
    "managerId" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_shift_swap_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_overtime_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "minutes" INTEGER NOT NULL,
    "origin" "AttOvertimeOrigin" NOT NULL DEFAULT 'REQUESTED',
    "dayType" "AttOvertimeDayType" NOT NULL DEFAULT 'WORKDAY',
    "target" "AttCompensationTarget" NOT NULL DEFAULT 'PAYMENT',
    "reason" TEXT NOT NULL,
    "project" TEXT,
    "status" "AttOvertimeStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" INTEGER,
    "rate" DECIMAL(5,2),
    "estimatedCost" DECIMAL(14,2),
    "managerId" INTEGER,
    "managerDecidedAt" TIMESTAMP(3),
    "hrRequired" BOOLEAN NOT NULL DEFAULT false,
    "hrId" INTEGER,
    "hrDecidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "history" JSONB,
    "ledgerId" TEXT,
    "payrollCloseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_overtime_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_time_bank_ledger" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "type" "AttLedgerType" NOT NULL,
    "minutes" INTEGER NOT NULL,
    "source" "AttLedgerSource" NOT NULL,
    "refType" TEXT,
    "refId" TEXT,
    "approvedById" INTEGER,
    "note" TEXT,
    "expiresAt" DATE,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_time_bank_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_time_bank_compensations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "reason" TEXT,
    "status" "AttRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "ledgerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_time_bank_compensations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_coverage_rules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "postName" TEXT NOT NULL,
    "weekdays" INTEGER[],
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "minPeople" INTEGER NOT NULL DEFAULT 1,
    "idealPeople" INTEGER,
    "maxPeople" INTEGER,
    "requiredSkills" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_coverage_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_rosters" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "departmentId" INTEGER,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "AttRosterStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "publishedAt" TIMESTAMP(3),
    "publishedById" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "att_rosters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_roster_slots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "postName" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "shiftTemplateId" TEXT,
    "userId" INTEGER,
    "status" "AttSlotStatus" NOT NULL DEFAULT 'ASSIGNED',
    "note" TEXT,

    CONSTRAINT "att_roster_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_roster_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedById" INTEGER,

    CONSTRAINT "att_roster_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_availability" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "kind" "AttAvailabilityKind" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_availability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_alerts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER,
    "kind" "AttAlertKind" NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'WARNING',
    "date" DATE NOT NULL,
    "message" TEXT NOT NULL,
    "data" JSONB,
    "dedupKey" TEXT NOT NULL,
    "status" "AttAlertStatus" NOT NULL DEFAULT 'NEW',
    "resolvedById" INTEGER,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "att_settings_tenantId_key" ON "att_settings"("tenantId");

-- CreateIndex
CREATE INDEX "att_holidays_tenantId_date_idx" ON "att_holidays"("tenantId", "date");

-- CreateIndex
CREATE INDEX "att_schedules_tenantId_archived_idx" ON "att_schedules"("tenantId", "archived");

-- CreateIndex
CREATE INDEX "att_schedule_days_tenantId_idx" ON "att_schedule_days"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "att_schedule_days_scheduleId_weekday_key" ON "att_schedule_days"("scheduleId", "weekday");

-- CreateIndex
CREATE INDEX "att_schedule_assignments_tenantId_scope_scopeRefId_idx" ON "att_schedule_assignments"("tenantId", "scope", "scopeRefId");

-- CreateIndex
CREATE INDEX "att_schedule_assignments_scheduleId_idx" ON "att_schedule_assignments"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "att_clock_devices_apiKeyHash_key" ON "att_clock_devices"("apiKeyHash");

-- CreateIndex
CREATE INDEX "att_clock_devices_tenantId_active_idx" ON "att_clock_devices"("tenantId", "active");

-- CreateIndex
CREATE INDEX "att_time_entries_tenantId_userId_localDate_idx" ON "att_time_entries"("tenantId", "userId", "localDate");

-- CreateIndex
CREATE INDEX "att_time_entries_tenantId_localDate_idx" ON "att_time_entries"("tenantId", "localDate");

-- CreateIndex
CREATE INDEX "att_time_entries_correctsId_idx" ON "att_time_entries"("correctsId");

-- CreateIndex
CREATE INDEX "att_correction_requests_tenantId_status_idx" ON "att_correction_requests"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_correction_requests_tenantId_userId_date_idx" ON "att_correction_requests"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_days_tenantId_date_status_idx" ON "att_days"("tenantId", "date", "status");

-- CreateIndex
CREATE INDEX "att_days_tenantId_userId_date_idx" ON "att_days"("tenantId", "userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "att_days_tenantId_userId_date_key" ON "att_days"("tenantId", "userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "att_justification_types_tenantId_code_key" ON "att_justification_types"("tenantId", "code");

-- CreateIndex
CREATE INDEX "att_justifications_tenantId_status_idx" ON "att_justifications"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_justifications_tenantId_userId_date_idx" ON "att_justifications"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_period_closes_tenantId_startDate_endDate_idx" ON "att_period_closes"("tenantId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "att_shift_templates_tenantId_active_idx" ON "att_shift_templates"("tenantId", "active");

-- CreateIndex
CREATE INDEX "att_shift_rotations_tenantId_active_idx" ON "att_shift_rotations"("tenantId", "active");

-- CreateIndex
CREATE INDEX "att_shift_rotation_members_tenantId_userId_idx" ON "att_shift_rotation_members"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "att_shift_rotation_members_rotationId_idx" ON "att_shift_rotation_members"("rotationId");

-- CreateIndex
CREATE INDEX "att_shift_assignments_tenantId_date_status_idx" ON "att_shift_assignments"("tenantId", "date", "status");

-- CreateIndex
CREATE UNIQUE INDEX "att_shift_assignments_tenantId_userId_date_key" ON "att_shift_assignments"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_shift_swap_requests_tenantId_status_idx" ON "att_shift_swap_requests"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_shift_swap_requests_requesterId_idx" ON "att_shift_swap_requests"("requesterId");

-- CreateIndex
CREATE INDEX "att_shift_swap_requests_peerId_idx" ON "att_shift_swap_requests"("peerId");

-- CreateIndex
CREATE INDEX "att_overtime_requests_tenantId_status_idx" ON "att_overtime_requests"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_overtime_requests_tenantId_userId_date_idx" ON "att_overtime_requests"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_time_bank_ledger_tenantId_userId_date_idx" ON "att_time_bank_ledger"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_time_bank_ledger_tenantId_expiresAt_idx" ON "att_time_bank_ledger"("tenantId", "expiresAt");

-- CreateIndex
CREATE INDEX "att_time_bank_compensations_tenantId_status_idx" ON "att_time_bank_compensations"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_time_bank_compensations_tenantId_userId_date_idx" ON "att_time_bank_compensations"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_coverage_rules_tenantId_departmentId_active_idx" ON "att_coverage_rules"("tenantId", "departmentId", "active");

-- CreateIndex
CREATE INDEX "att_rosters_tenantId_status_idx" ON "att_rosters"("tenantId", "status");

-- CreateIndex
CREATE INDEX "att_roster_slots_rosterId_date_idx" ON "att_roster_slots"("rosterId", "date");

-- CreateIndex
CREATE INDEX "att_roster_slots_tenantId_userId_date_idx" ON "att_roster_slots"("tenantId", "userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "att_roster_versions_rosterId_version_key" ON "att_roster_versions"("rosterId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "att_availability_tenantId_userId_date_key" ON "att_availability"("tenantId", "userId", "date");

-- CreateIndex
CREATE INDEX "att_alerts_tenantId_status_kind_idx" ON "att_alerts"("tenantId", "status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "att_alerts_tenantId_dedupKey_key" ON "att_alerts"("tenantId", "dedupKey");

-- AddForeignKey
ALTER TABLE "att_schedule_days" ADD CONSTRAINT "att_schedule_days_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "att_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_schedule_assignments" ADD CONSTRAINT "att_schedule_assignments_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "att_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_shift_rotation_members" ADD CONSTRAINT "att_shift_rotation_members_rotationId_fkey" FOREIGN KEY ("rotationId") REFERENCES "att_shift_rotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_roster_slots" ADD CONSTRAINT "att_roster_slots_rosterId_fkey" FOREIGN KEY ("rosterId") REFERENCES "att_rosters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_roster_versions" ADD CONSTRAINT "att_roster_versions_rosterId_fkey" FOREIGN KEY ("rosterId") REFERENCES "att_rosters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

