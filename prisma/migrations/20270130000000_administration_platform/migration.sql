-- AlterTable
ALTER TABLE "Unit" ADD COLUMN     "facilityId" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "managerId" INTEGER,
ADD COLUMN     "parentId" INTEGER;

-- AlterTable
ALTER TABLE "tenant_configs" ADD COLUMN     "accountStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "parentTenantId" TEXT;

-- CreateTable
CREATE TABLE "adm_geo_countries" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bloc" TEXT,

    CONSTRAINT "adm_geo_countries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_geo_provinces" (
    "id" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "adm_geo_provinces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_geo_cities" (
    "id" TEXT NOT NULL,
    "provinceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "adm_geo_cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_facilities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "cityId" TEXT,
    "address" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "capacity" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_platform_settings" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "group" TEXT NOT NULL,
    "updatedById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_module_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_module_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_form_definitions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "module" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "schema" JSONB NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "adm_form_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_form_submissions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "submittedBy" INTEGER,
    "answers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adm_form_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_custom_field_definitions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "options" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_custom_field_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_custom_field_values" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_custom_field_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_doc_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'pt',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "variables" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adm_doc_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_doc_template_versions" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adm_doc_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_data_transfer_jobs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "mode" TEXT,
    "totalRows" INTEGER,
    "okRows" INTEGER,
    "errorRows" INTEGER,
    "errors" JSONB,
    "payload" JSONB,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "adm_data_transfer_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_releases" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'STABLE',
    "notes" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "publishedAt" TIMESTAMP(3),
    "minAppVersion" TEXT,
    "maintenanceStart" TIMESTAMP(3),
    "maintenanceEnd" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adm_releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adm_feature_flags" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "rollout" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adm_feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "adm_geo_countries_code_key" ON "adm_geo_countries"("code");

-- CreateIndex
CREATE INDEX "adm_geo_provinces_countryId_idx" ON "adm_geo_provinces"("countryId");

-- CreateIndex
CREATE UNIQUE INDEX "adm_geo_provinces_countryId_name_key" ON "adm_geo_provinces"("countryId", "name");

-- CreateIndex
CREATE INDEX "adm_geo_cities_provinceId_idx" ON "adm_geo_cities"("provinceId");

-- CreateIndex
CREATE UNIQUE INDEX "adm_geo_cities_provinceId_name_key" ON "adm_geo_cities"("provinceId", "name");

-- CreateIndex
CREATE INDEX "adm_facilities_tenantId_idx" ON "adm_facilities"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "adm_facilities_tenantId_name_key" ON "adm_facilities"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "adm_platform_settings_key_key" ON "adm_platform_settings"("key");

-- CreateIndex
CREATE UNIQUE INDEX "adm_module_settings_tenantId_module_key_key" ON "adm_module_settings"("tenantId", "module", "key");

-- CreateIndex
CREATE INDEX "adm_form_definitions_tenantId_module_idx" ON "adm_form_definitions"("tenantId", "module");

-- CreateIndex
CREATE UNIQUE INDEX "adm_form_definitions_rootId_version_key" ON "adm_form_definitions"("rootId", "version");

-- CreateIndex
CREATE INDEX "adm_form_submissions_tenantId_formId_idx" ON "adm_form_submissions"("tenantId", "formId");

-- CreateIndex
CREATE UNIQUE INDEX "adm_custom_field_definitions_tenantId_entity_key_key" ON "adm_custom_field_definitions"("tenantId", "entity", "key");

-- CreateIndex
CREATE INDEX "adm_custom_field_values_tenantId_entityId_idx" ON "adm_custom_field_values"("tenantId", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "adm_custom_field_values_definitionId_entityId_key" ON "adm_custom_field_values"("definitionId", "entityId");

-- CreateIndex
CREATE INDEX "adm_doc_templates_tenantId_kind_idx" ON "adm_doc_templates"("tenantId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "adm_doc_templates_tenantId_code_locale_key" ON "adm_doc_templates"("tenantId", "code", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "adm_doc_template_versions_templateId_version_key" ON "adm_doc_template_versions"("templateId", "version");

-- CreateIndex
CREATE INDEX "adm_data_transfer_jobs_tenantId_status_idx" ON "adm_data_transfer_jobs"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "adm_releases_version_key" ON "adm_releases"("version");

-- CreateIndex
CREATE UNIQUE INDEX "adm_feature_flags_key_tenantId_key" ON "adm_feature_flags"("key", "tenantId");

-- AddForeignKey
ALTER TABLE "adm_geo_provinces" ADD CONSTRAINT "adm_geo_provinces_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "adm_geo_countries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adm_geo_cities" ADD CONSTRAINT "adm_geo_cities_provinceId_fkey" FOREIGN KEY ("provinceId") REFERENCES "adm_geo_provinces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adm_form_submissions" ADD CONSTRAINT "adm_form_submissions_formId_fkey" FOREIGN KEY ("formId") REFERENCES "adm_form_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adm_doc_template_versions" ADD CONSTRAINT "adm_doc_template_versions_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "adm_doc_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

