// src/recruitment/talent-pool/talent-pool.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { RECRUITMENT_ADMIN_ROLES } from '../recruitment.constants';
import { TalentPoolService } from './talent-pool.service';
import {
  AddMemberDto,
  BulkAnonymizeDto,
  CampaignDto,
  CreatePoolDto,
  MemberQueryDto,
  ReferralDto,
  UpdatePoolDto,
} from './talent-pool.dto';

@ApiTags('Recruitment — Banco de talentos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/talent-pool')
export class TalentPoolController {
  constructor(private readonly pool: TalentPoolService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('retention')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Consentimentos a expirar/expirados (alerta de retenção)' })
  retention(@CurrentUser() user: CurrentUserData) {
    return this.pool.retention(user);
  }

  @Post('retention/:candidateId/ask-renewal')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Pedir ao candidato a renovação do consentimento' })
  askRenewal(@CurrentUser() user: CurrentUserData, @Param('candidateId') candidateId: string) {
    return this.pool.askRenewal(user, candidateId);
  }

  @Post('retention/purge')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({
    summary: 'Anonimizar candidatos com consentimento expirado e sem candidaturas activas',
  })
  purge(@CurrentUser() user: CurrentUserData, @Body() dto: BulkAnonymizeDto) {
    return this.pool.purgeExpired(user, dto.candidateIds);
  }

  @Get('internal-mobility')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Vagas internas abertas (mobilidade/promoção, módulo Carreira)' })
  internal(@CurrentUser() user: CurrentUserData) {
    return this.pool.internalMobility(user);
  }

  @Get('referrals/mine')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'As minhas indicações (programa de referral)' })
  myReferrals(@CurrentUser() user: CurrentUserData) {
    return this.pool.myReferrals(user);
  }

  @Post('referrals')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({
    summary: 'Indicar alguém para oportunidades (só nome e e-mail; convite por e-mail)',
  })
  refer(@CurrentUser() user: CurrentUserData, @Body() dto: ReferralDto) {
    return this.pool.refer(user, dto);
  }

  @Get()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Listar bancos de talentos' })
  list(@CurrentUser() user: CurrentUserData) {
    return this.pool.listPools(user);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar banco de talentos' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePoolDto) {
    return this.pool.createPool(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Editar banco de talentos' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePoolDto,
  ) {
    return this.pool.updatePool(user, id, dto);
  }

  @Delete(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Eliminar banco de talentos (os candidatos mantêm-se)' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.pool.deletePool(user, id);
  }

  @Get(':id/skills')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Competências dos membros do banco (opções do filtro)' })
  skills(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.pool.listSkills(user, id);
  }

  @Get(':id/members')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Membros (pesquisa por competências, local, nome)' })
  members(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Query() query: MemberQueryDto,
  ) {
    return this.pool.listMembers(user, id, query);
  }

  @Post(':id/members')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Adicionar candidato (exige consentimento válido)' })
  addMember(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddMemberDto,
  ) {
    return this.pool.addMember(user, id, dto);
  }

  @Delete(':id/members/:memberId')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Remover membro' })
  removeMember(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.pool.removeMember(user, id, memberId);
  }

  @Post(':id/campaign')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Campanha de reengajamento por e-mail (só consentimento válido)' })
  campaign(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CampaignDto,
  ) {
    return this.pool.campaign(user, id, dto);
  }
}
