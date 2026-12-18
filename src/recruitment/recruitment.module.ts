// src/recruitment/recruitment.module.ts
// Módulo Recrutamento e Aquisição de Talentos (docs/recrutamento.md).
// Fase 1: base (definições, perfis, auditoria). As abas entram uma a uma nas fases seguintes,
// cada uma como sub-módulo/controller/service dentro desta pasta.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { RecruitmentAuditService } from './recruitment-audit.service';
import { RecruitmentSettingsController } from './settings/recruitment-settings.controller';
import { RecruitmentSettingsService } from './settings/recruitment-settings.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [RecruitmentSettingsController],
  providers: [RecruitmentAuditService, RecruitmentSettingsService],
  exports: [RecruitmentAuditService, RecruitmentSettingsService],
})
export class RecruitmentModule {}
