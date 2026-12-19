// src/uploads/uploads.module.ts
// Upload genérico reutilizável: outros módulos importam este e usam `UploadsService`
// (claim/readForOwner/storeGenerated). Para mudar o armazenamento (ex.: objeto/S3) só este serviço muda.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  imports: [PrismaModule, CommonAuditModule],
  controllers: [UploadsController],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
