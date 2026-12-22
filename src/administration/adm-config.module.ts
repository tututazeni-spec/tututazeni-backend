// src/administration/adm-config.module.ts
// Porta de entrada leve para OUTROS módulos lerem os parâmetros do módulo 20 (AdmConfigService).
// Só depende do Prisma: importar este módulo não puxa o resto da Administração (evita ciclos).
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AdmContextService } from './adm-context.service';
import { AdmConfigService } from './settings/adm-config.service';

@Module({
  imports: [PrismaModule],
  providers: [AdmContextService, AdmConfigService],
  exports: [AdmContextService, AdmConfigService],
})
export class AdmConfigModule {}
