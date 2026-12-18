import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { Request, Response } from 'express';
import { AppModule } from './app.module';
import { buildHelmet } from './common/security/security-headers';
import { enforceHttpsMiddleware } from './common/security/enforce-https';
import { parseAllowedOrigins } from './common/security/allowed-origins';
import { createSwaggerAuthMiddleware } from './common/security/swagger-auth.middleware';
import { csrfHeaderMiddleware } from './common/security/csrf-header-guard';
import { TOKEN_COOKIE } from './auth/token-cookie';
import { validateEnv } from './common/bootstrap/validate-env';
import {
  applyLargeBodyLimits,
  applyPublicUploadBodyLimits,
  applySmallBodyLimits,
  DEFAULT_BODY_LIMIT,
} from './common/bootstrap/body-limits';
import { runWithRequestContext } from './common/logging/request-context';
import { logIdentityMiddleware } from './common/logging/identity.middleware';
import { runWithRls } from './common/rls/rls-context';
import { initSentry } from './common/observability/sentry';
import { apiVersionMiddleware } from './common/versioning/api-version.middleware';

async function bootstrap() {
  validateEnv();
  initSentry();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);

  // Rede de segurança ao nível do processo — sem isto, uma promise não apanhada
  // ou uma excepção síncrona fora do pipeline do Nest morre sem log estruturado.
  process.on('unhandledRejection', (reason: unknown) => {
    logger.fatal({
      err: { message: reason instanceof Error ? reason.message : String(reason) },
      msg: 'unhandledRejection — encerrando processo',
    });
    process.exit(1);
  });
  process.on('uncaughtException', (err: Error) => {
    logger.fatal({
      err: { message: err.message, stack: err.stack },
      msg: 'uncaughtException — encerrando processo',
    });
    process.exit(1);
  });

  // ─── Security ────────────────────────────────────────────────────────────
  const isProd = process.env.NODE_ENV === 'production';

  // Versionamento (/v1/...): primeiro middleware, para tudo o resto ver o caminho canónico.
  app.use(apiVersionMiddleware());

  // Atrás da borda Caddy: X-Forwarded-* passam a alimentar req.secure/req.ip.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // HSTS coerente com o emitido pela borda (auditoria A-1, achado B5).
  app.use(buildHelmet());
  app.use(enforceHttpsMiddleware(isProd));
  app.use(compression());
  app.use(cookieParser());
  const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS, isProd);
  // Segunda camada de defesa CSRF, além de SameSite=Lax + CORS restrito
  // (ver csrf-header-guard.ts) — tem de correr depois do cookieParser.
  app.use(
    csrfHeaderMiddleware(TOKEN_COOKIE, {
      secret: process.env.JWT_SECRET,
      strict: process.env.CSRF_TOKEN_STRICT === 'true',
      isProd,
      allowedOrigins,
    }),
  );

  // Estabelece o contexto de correlação (reqId) para toda a cadeia do pedido —
  // middleware corre depois do pino-http (que já atribuiu req.id) e antes dos
  // guards/interceptors/filters, que o preenchem (userId) ou o consomem.
  app.use((req: Request, _res: Response, next: () => void) => {
    runWithRequestContext({ reqId: (req as Request & { id?: string }).id }, () => runWithRls(next));
  });
  // userId para correlação desde o início do pedido (logs pré-guard e rotas @Public com sessão).
  app.use(logIdentityMiddleware(process.env.JWT_SECRET));

  // Rotas públicas de autenticação nunca recebem ficheiros: corpo máx. 100 KB (antes do parser global).
  applySmallBodyLimits(app);

  // Avatar, thumbnail de curso, PDFs de lição e templates de certificado chegam como data URL
  // base64 no JSON: só essas rotas (ver LARGE_BODY_PREFIXES) aceitam até 8 MB; o resto fica em 1 MB.
  applyPublicUploadBodyLimits(app);
  applyLargeBodyLimits(app);
  app.useBodyParser('json', { limit: DEFAULT_BODY_LIMIT });

  // ─── CORS ────────────────────────────────────────────────────────────────
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // ─── Validation ──────────────────────────────────────────────────────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // ─── Swagger ─────────────────────────────────────────────────────────────
  // Em produção, /docs e /docs-json exigem Bearer token (SWAGGER_TOKEN).
  // Nota: NestJS guards não se aplicam a rotas do SwaggerModule (nível Express);
  // o middleware Express é registado antes do setup do Swagger.
  if (isProd) {
    app.use(['/docs', '/docs-json'], createSwaggerAuthMiddleware(process.env.SWAGGER_TOKEN));
  }

  const config = new DocumentBuilder()
    .setTitle('INNOVA - ACADEMIA CORPORATIVA e RH')
    .setDescription(
      [
        'API completa para plataforma de Academia Corporativa e Recursos Humanos.',
        '',
        '**Versões:** use o prefixo `/v1` em novas integrações (ex.: `/v1/public-api/courses`). Rotas sem prefixo equivalem à versão actual.',
        'Cada resposta traz `X-API-Version`; versões em fim de vida passam a trazer `Deprecation` e `Sunset`.',
        '',
        '**Integração externa:** a tag *Public API* aceita chave no cabeçalho `X-API-Key` (criada em Integrações → Chaves de API). Cada chave tem scopes (`read`, `write`, `admin`), IPs permitidos opcionais e um limite de pedidos por minuto; ao excedê-lo recebe `429` com `Retry-After` (cabeçalhos `X-RateLimit-*` em todas as respostas).',
        '',
        '**Webhooks:** o corpo é JSON `{event, data, timestamp}` e vai assinado em `X-Innova-Signature` (HMAC-SHA256 do corpo com o segredo do webhook); `X-Innova-Delivery` identifica a entrega para deduplicação. Falhas são repetidas com backoff exponencial.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addServer('/v1', 'Versão 1 (recomendado)')
    .addServer('/', 'Versão actual (sem prefixo)')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
    .addTag('Public API', 'API pública para integrações externas (autenticada por chave)')
    .addTag('Auth', 'Autenticação e autorização')
    .addTag('Users', 'Gestão de utilizadores')
    .addTag('Departments', 'Departamentos')
    .addTag('Units', 'Unidades organizacionais')
    .addTag('Roles & Permissions', 'Roles e permissões')
    .addTag('Positions', 'Posições organizacionais')
    .addTag('Courses', 'Gestão de cursos')
    .addTag('Learning Paths', 'Trilhas de aprendizagem')
    .addTag('Course Modules & Lessons', 'Módulos e lições')
    .addTag('Enrollments', 'Matrículas')
    .addTag('Assessments', 'Avaliações e quizzes')
    .addTag('Competencies', 'Competências')
    .addTag('Development Plans', 'Planos de desenvolvimento')
    .addTag('Performance Reviews', 'Avaliações de desempenho')
    .addTag('Succession Planning', 'Planeamento de sucessão')
    .addTag('Onboarding', 'Integração de novos colaboradores')
    .addTag('Leadership Programs', 'Programas de liderança')
    .addTag('Knowledge Base', 'Base de conhecimento')
    .addTag('Micro Learning', 'Micro-aprendizagem')
    .addTag('Live Classes', 'Aulas ao vivo')
    .addTag('Trainings', 'Treinamentos presenciais')
    .addTag('Gamification', 'Pontos, badges e ranking')
    .addTag('Analytics & Intelligence', 'Análise e inteligência')
    .addTag('Executive Reports', 'Relatórios executivos')
    .addTag('Notifications', 'Notificações e automações')
    .addTag('Audit Logs', 'Logs de auditoria')
    .addTag('AI Tutor', 'Tutor com Inteligência Artificial')
    .addTag('Instructors', 'Gestão de instrutores')
    .addTag('Events', 'Eventos corporativos')
    .addTag('Employees (HR)', 'Colaboradores RH (legado)')
    .addTag('Careers', 'Carreira e progressão')
    .addTag('API Integration (Integrações com Sistemas Externos)')
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (controllerKey: string, methodKey: string) =>
      `${controllerKey}_${methodKey}`,
    extraModels: [],
  });

  const schemas = document.components?.schemas ?? {};
  const seen = new Set<string>();
  for (const key of Object.keys(schemas)) {
    const baseName = key.replace(/_\d+$/, '');
    if (seen.has(baseName)) {
      delete schemas[key];
    } else {
      seen.add(baseName);
    }
  }

  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
    },
  });

  app.getHttpAdapter().get('/', (req: Request, res: Response) => {
    res.json({
      name: 'INNOVA API',
      version: '1.0',
      status: 'running',
      docs: `${req.protocol}://${req.get('host')}/docs`,
      timestamp: new Date().toISOString(),
    });
  });

  // SIGTERM (docker stop / rollout do K8s) passa a drenar pedidos em curso e a correr os
  // onModuleDestroy (Prisma, Redis, filas) em vez de matar o processo a meio.
  app.enableShutdownHooks();

  const port = process.env.PORT ?? 4000;
  await app.listen(port);

  logger.log(`INNOVA API running on: http://localhost:${port}`);
  logger.log(`Swagger docs available at: http://localhost:${port}/docs`);
}

bootstrap();
