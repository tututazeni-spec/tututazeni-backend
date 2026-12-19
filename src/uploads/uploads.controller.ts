// src/uploads/uploads.controller.ts
// Upload genérico. O autor pode ver os metadados e pré-visualizar enquanto o ficheiro não foi
// associado a um registo; depois disso o download passa pelo módulo dono do registo (que aplica
// as suas próprias regras de acesso).
import { Body, Controller, Get, Param, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CurrentUserData } from '../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../auth/enums/role.enum';
import { UploadThrottle } from '../common/security/upload-throttle';
import { safeDownloadHeaders } from '../common/files/safe-download';
import { UploadsService } from './uploads.service';
import { UploadFileDto } from './uploads.dto';

@ApiTags('Uploads')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('uploads')
export class UploadsController {
  constructor(private readonly svc: UploadsService) {}

  @Post()
  @UploadThrottle()
  @ApiOperation({ summary: 'Carregar um ficheiro (validado pelos bytes, com antivírus e SHA-256)' })
  upload(@CurrentUser() user: CurrentUserData, @Body() dto: UploadFileDto) {
    return this.svc.upload(user, dto);
  }

  @Get(':id/meta')
  meta(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.metaForUploader(user, id);
  }

  @Get(':id/content')
  @ApiOperation({ summary: 'Pré-visualização pelo autor, só antes de associado a um registo' })
  async content(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.contentForUploader(user, id);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }
}
