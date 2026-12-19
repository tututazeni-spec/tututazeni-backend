// ============================================================
// INNOVA PLATFORM — AVALIAÇÃO 360º — MODULE
// src/modules/evaluation360/evaluation360.module.ts
// ============================================================

import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Evaluation360Service } from './evaluation360.service';
import { NineBoxMatrixService } from './nine-box-matrix.service';
import { NineBoxConfigService } from './nine-box-config.service';
import { PerformanceReviewService } from './performance-review.service';
import { PerformanceEntryService } from './performance-entry.service';
import { NineBoxRecalcService } from './nine-box-recalc.service';
import { Evaluation360Controller } from './evaluation360.controller';
import { Evaluation360EventListeners } from './evaluation360.events';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditModule } from '../audit/audit.module';
import { CompetenciesModule } from '../competencies/competencies.module';

@Module({
  imports: [
    PrismaModule,
    NotificationsModule,
    AuditModule,
    CompetenciesModule,
    EventEmitterModule.forRoot({ wildcard: true, delimiter: '.' }),
  ],
  controllers: [Evaluation360Controller],
  providers: [
    Evaluation360Service,
    NineBoxMatrixService,
    NineBoxConfigService,
    NineBoxRecalcService,
    PerformanceReviewService,
    PerformanceEntryService,
    Evaluation360EventListeners,
  ],
  exports: [Evaluation360Service],
})
export class Evaluation360Module {}

// ============================================================
// INNOVA PLATFORM — AVALIAÇÃO 360º — EVENT LISTENERS
// src/modules/evaluation360/evaluation360.events.ts
// ============================================================

// (ver ficheiro separado evaluation360.events.ts)
