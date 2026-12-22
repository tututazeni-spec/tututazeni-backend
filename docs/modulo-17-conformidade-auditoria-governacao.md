# Módulo 17 — Conformidade, Auditoria e Governação (Compliance & Governance)

> Plataforma INNOVA (LMS + HRM) · Backend NestJS + Prisma · Frontend Next.js (App Router) + TypeScript

---

## 0. Como usar este documento

Este módulo **só acrescenta**. Não altera nada que já existe.

Os pontos marcados com `⚠️ CONFIRMAR` dependem de nomes reais do teu código (tabelas, pastas, guards). Antes de programar, faz a **Fase 0** (secção 2) e ajusta os nomes. Se colares aqui os ficheiros indicados, eu corrijo este documento para ficar 100% igual ao teu projeto.

---

## 1. Regras de ouro (não quebrar a estrutura existente)

1. **Não renomear nem mover** ficheiros, pastas, tabelas ou campos existentes.
2. **Só migrações aditivas** no Prisma: novos modelos e novas relações opcionais. Nunca `DROP`, nunca mudar tipo de coluna existente.
3. **Reutilizar** o que já existe: guards de autenticação, decorators de tenant/empresa, interceptors, DTOs base, serviço de auditoria, serviço de notificações, serviço de exportação PDF/DOCX.
4. **Seguir o mesmo padrão** de módulo NestJS (module, controller, service, dto, entities) usado nos módulos atuais (ex.: `work-declaration`).
5. **Frontend**: usar apenas os componentes de UI existentes (Sidebar, Header, StatCard, Badge, etc.) e o estilo **glassmorphism** já aplicado no dashboard. Não criar um design novo.
6. **Multi-tenancy**: todo o registo novo tem `empresaId` (ou o nome real do campo) e todas as queries filtram por ele.
7. **Idiomas**: textos em PT/EN/FR, no mesmo sistema de i18n já usado.
8. **Módulo ligável/desligável** por plano de subscrição (se já existir feature flags/planos).

---

## 2. Fase 0 — Verificação antes de programar

Corre estes comandos na raiz do projeto e guarda os resultados.

### 2.1 Backend

```bash
# Lista de módulos existentes
ls backend/src
ls backend/src/modules        # ⚠️ CONFIRMAR se é "modules" ou diretamente em src

# Como o módulo work-declaration está organizado (modelo a copiar)
ls -R backend/src/modules/work-declaration

# Schema Prisma
code backend/prisma/schema.prisma
```

Procurar e anotar:

| O que procurar | Nome no meu projeto |
|---|---|
| Modelo de empresa/tenant | `____` |
| Modelo de utilizador | `____` |
| Modelo de colaborador/funcionário | `____` |
| Modelo de contrato | `____` |
| Modelo de curso / inscrição / certificado | `____` |
| Modelo/serviço de AuditLog existente | `____` |
| Guard de autenticação (JWT) | `____` |
| Guard/decorator de permissões (roles) | `____` |
| Decorator que obtém empresa/tenant | `____` |
| Serviço de notificações | `____` |
| Serviço de armazenamento de ficheiros | `____` |

### 2.2 Frontend

```bash
ls frontend/src/app
ls frontend/src/app/(dashboard)      # ⚠️ CONFIRMAR estrutura de rotas
ls frontend/src/components
code frontend/src/app/dashboard/page.tsx   # referência do estilo glassmorphism
```

Ficheiros a colar aqui para eu alinhar o módulo:

1. `schema.prisma` (ou só os modelos de Empresa, Utilizador, Colaborador, AuditLog)
2. Um módulo backend completo de referência (controller + service + module)
3. `dashboard/page.tsx`
4. O componente da Sidebar (onde se regista o menu)

---

## 3. Visão geral do módulo

**Objetivo:** dar às empresas clientes um centro único para cumprir obrigações legais, proteger dados pessoais, auditar operações de RH e gerir riscos e incidentes.

**Utilizadores:**

| Perfil | Acesso |
|---|---|
| Administrador da empresa | Total |
| Responsável de Conformidade / DPO | Total (exceto configuração de planos) |
| Gestor de RH | Políticas, legislação, auditoria RH, retenção (leitura/escrita) |
| Auditor (interno/externo) | Só leitura + exportação, com acesso temporário |
| Colaborador | Ver políticas, aceitar políticas, gerir os seus consentimentos, reportar incidentes |

**Enquadramento legal de referência (Angola)** — `⚠️ CONFIRMAR com jurista antes de publicar`:

- Lei de Proteção de Dados Pessoais (Lei n.º 22/11)
- Lei Geral do Trabalho (legislação laboral em vigor)
- Regulamentação da Agência de Proteção de Dados (APD)
- Para SADC/CPLP: preparar campo `jurisdicao` para suportar outras leis no futuro

---

## 4. Estrutura de navegação (abas)

Rota principal: `/conformidade` (ajustar ao padrão de rotas existente, ex.: `/dashboard/conformidade`).

| # | Aba | Rota sugerida |
|---|---|---|
| 17.1 | Gestão de conformidade | `/conformidade/obrigacoes` |
| 17.2 | Gestão de políticas | `/conformidade/politicas` |
| 17.3 | Legislação laboral | `/conformidade/legislacao-laboral` |
| 17.4 | Gestão de privacidade | `/conformidade/privacidade` |
| 17.5 | Gestão de consentimentos | `/conformidade/consentimentos` |
| 17.6 | Auditoria de RH | `/conformidade/auditorias` |
| 17.7 | Audit Trail | `/conformidade/audit-trail` |
| 17.8 | Gestão de riscos | `/conformidade/riscos` |
| 17.9 | Retenção documental | `/conformidade/retencao` |
| 17.10 | Gestão de incidentes | `/conformidade/incidentes` |

Página inicial `/conformidade` = **painel resumo** com `StatCard` (obrigações em atraso, políticas por aceitar, riscos altos, incidentes abertos, pedidos de titulares pendentes).

---

## 5. Backend (NestJS + Prisma)

### 5.1 Estrutura de pastas

Seguir o mesmo padrão de `work-declaration`:

```
backend/src/modules/compliance/
├── compliance.module.ts
├── obligations/        (17.1)
├── policies/           (17.2)
├── labor-law/          (17.3)
├── privacy/            (17.4)
├── consents/           (17.5)
├── hr-audits/          (17.6)
├── audit-trail/        (17.7)
├── risks/              (17.8)
├── retention/          (17.9)
├── incidents/          (17.10)
└── dashboard/          (resumo do módulo)
```

Cada submódulo tem: `*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`.

Registar `ComplianceModule` em `app.module.ts` (**uma única linha nova** em `imports`).

### 5.2 Convenções de API

- Prefixo: `/compliance/<submodulo>` (ajustar ao prefixo global existente).
- Mesmos guards, mesmo formato de resposta, mesma paginação e mesmo tratamento de erros dos outros módulos.
- Swagger: mesmas tags/decorators já usados.
- Todas as ações de escrita geram registo no **Audit Trail** (ver 17.7).

### 5.3 Modelos Prisma (apenas novos)

Ajustar nomes de relações (`Empresa`, `Colaborador`, `Utilizador`) aos reais. Campos comuns em todos: `id`, `empresaId`, `criadoEm`, `atualizadoEm`, `criadoPorId`.

```prisma
// ---------- 17.1 Conformidade ----------
model ComplianceObligation {
  id            String   @id @default(uuid())
  empresaId     String
  titulo        String
  descricao     String?
  categoria     String            // LABORAL, FISCAL, PRIVACIDADE, SEGURANCA, OUTRA
  fonteLegal    String?           // lei/artigo
  jurisdicao    String   @default("AO")
  frequencia    String?           // UNICA, MENSAL, TRIMESTRAL, ANUAL
  prazo         DateTime?
  estado        String   @default("PENDENTE") // PENDENTE, EM_CURSO, CUMPRIDA, ATRASADA
  responsavelId String?
  evidencias    Json?             // lista de ficheiros/links
  criadoEm      DateTime @default(now())
  atualizadoEm  DateTime @updatedAt
  @@index([empresaId, estado])
}

// ---------- 17.2 Políticas ----------
model CompliancePolicy {
  id            String   @id @default(uuid())
  empresaId     String
  titulo        String
  categoria     String
  estado        String   @default("RASCUNHO") // RASCUNHO, EM_REVISAO, PUBLICADA, ARQUIVADA
  versaoAtual   Int      @default(1)
  exigeAceite   Boolean  @default(true)
  publicoAlvo   Json?    // departamentos/cargos
  criadoEm      DateTime @default(now())
  atualizadoEm  DateTime @updatedAt
  versoes       CompliancePolicyVersion[]
  @@index([empresaId, estado])
}

model CompliancePolicyVersion {
  id           String   @id @default(uuid())
  policyId     String
  versao       Int
  conteudo     String   // HTML/Markdown
  ficheiroUrl  String?
  publicadaEm  DateTime?
  publicadaPor String?
  policy       CompliancePolicy @relation(fields: [policyId], references: [id])
  aceites      CompliancePolicyAcceptance[]
  @@unique([policyId, versao])
}

model CompliancePolicyAcceptance {
  id            String   @id @default(uuid())
  versionId     String
  colaboradorId String
  aceiteEm      DateTime @default(now())
  ip            String?
  version       CompliancePolicyVersion @relation(fields: [versionId], references: [id])
  @@unique([versionId, colaboradorId])
}

// ---------- 17.3 Legislação laboral ----------
model LaborLawItem {
  id            String   @id @default(uuid())
  empresaId     String?  // null = catálogo global mantido pela INNOVA
  titulo        String
  referencia    String   // ex.: "Art. X"
  resumo        String
  jurisdicao    String   @default("AO")
  tema          String   // FERIAS, HORARIO, RESCISAO, SALARIO, SEGURANCA...
  vigenteDesde  DateTime?
  estado        String   @default("VIGENTE") // VIGENTE, REVOGADA, EM_ALTERACAO
  ligacaoModulo String?  // ex.: "FERIAS", "CONTRATOS" (liga ao módulo de RH)
}

// ---------- 17.4 Privacidade ----------
model PrivacyRecordActivity {          // Registo de atividades de tratamento
  id            String   @id @default(uuid())
  empresaId     String
  atividade     String
  finalidade    String
  baseLegal     String            // CONSENTIMENTO, CONTRATO, OBRIGACAO_LEGAL, INTERESSE_LEGITIMO
  categoriasDados Json
  titulares     String            // colaboradores, candidatos, clientes
  destinatarios Json?
  transferenciaInternacional Boolean @default(false)
  paisDestino   String?
  prazoConservacao String?
  medidasSeguranca String?
}

model PrivacyRequest {                 // Pedidos dos titulares
  id            String   @id @default(uuid())
  empresaId     String
  titularId     String?
  tipo          String            // ACESSO, RETIFICACAO, ELIMINACAO, OPOSICAO, PORTABILIDADE
  estado        String   @default("RECEBIDO") // RECEBIDO, EM_ANALISE, CONCLUIDO, RECUSADO
  recebidoEm    DateTime @default(now())
  prazoResposta DateTime?
  respostaEm    DateTime?
  notas         String?
}

// ---------- 17.5 Consentimentos ----------
model ConsentPurpose {
  id          String  @id @default(uuid())
  empresaId   String
  codigo      String            // ex.: BIOMETRIA_ISIS, FOTO_PERFIL
  titulo      String
  descricao   String
  obrigatorio Boolean @default(false)
  ativo       Boolean @default(true)
  @@unique([empresaId, codigo])
}

model ConsentRecord {
  id            String   @id @default(uuid())
  empresaId     String
  purposeId     String
  colaboradorId String
  estado        String            // CONCEDIDO, REVOGADO
  concedidoEm   DateTime?
  revogadoEm    DateTime?
  versaoTexto   Int      @default(1)
  ip            String?
  canal         String?           // WEB, MOBILE
  @@index([empresaId, colaboradorId])
}

// ---------- 17.6 Auditoria de RH ----------
model HrAudit {
  id          String   @id @default(uuid())
  empresaId   String
  titulo      String
  tipo        String            // INTERNA, EXTERNA
  ambito      String            // ex.: contratos, férias, salários
  auditor     String?
  inicio      DateTime?
  fim         DateTime?
  estado      String   @default("PLANEADA") // PLANEADA, EM_CURSO, CONCLUIDA
  constatacoes HrAuditFinding[]
}

model HrAuditFinding {
  id          String   @id @default(uuid())
  auditId     String
  gravidade   String            // BAIXA, MEDIA, ALTA, CRITICA
  descricao   String
  recomendacao String?
  responsavelId String?
  prazo       DateTime?
  estado      String   @default("ABERTA") // ABERTA, EM_CORRECAO, FECHADA
  audit       HrAudit  @relation(fields: [auditId], references: [id])
}

// ---------- 17.7 Audit Trail ----------
// ⚠️ CONFIRMAR: se já existe AuditLog (usado no work-declaration), REUTILIZAR
// e só acrescentar campos opcionais. Só criar este modelo se não existir.
model ComplianceAuditTrail {
  id          String   @id @default(uuid())
  empresaId   String
  utilizadorId String?
  acao        String            // CREATE, UPDATE, DELETE, VIEW, EXPORT, LOGIN...
  entidade    String            // nome do modelo
  entidadeId  String?
  antes       Json?
  depois      Json?
  ip          String?
  userAgent   String?
  hashAnterior String?          // encadeamento para provar que não foi adulterado
  hash        String?
  criadoEm    DateTime @default(now())
  @@index([empresaId, entidade, criadoEm])
}

// ---------- 17.8 Riscos ----------
model ComplianceRisk {
  id            String   @id @default(uuid())
  empresaId     String
  titulo        String
  descricao     String?
  categoria     String            // LEGAL, OPERACIONAL, PRIVACIDADE, REPUTACAO...
  probabilidade Int               // 1-5
  impacto       Int               // 1-5
  nivel         String            // calculado: BAIXO, MEDIO, ALTO, CRITICO
  estado        String   @default("IDENTIFICADO") // IDENTIFICADO, EM_MITIGACAO, ACEITE, FECHADO
  responsavelId String?
  planoMitigacao String?
  revisaoEm     DateTime?
}

// ---------- 17.9 Retenção ----------
model RetentionRule {
  id          String   @id @default(uuid())
  empresaId   String
  tipoDocumento String          // CONTRATO, RECIBO, CERTIFICADO, CV...
  prazoMeses  Int
  baseLegal   String?
  acaoFinal   String   @default("ELIMINAR") // ELIMINAR, ANONIMIZAR, ARQUIVAR
  ativo       Boolean  @default(true)
}

model RetentionJobLog {
  id          String   @id @default(uuid())
  empresaId   String
  ruleId      String
  executadoEm DateTime @default(now())
  totalAfetados Int
  resultado   String
}

model LegalHold {                       // suspende eliminação (litígio/auditoria)
  id          String   @id @default(uuid())
  empresaId   String
  motivo      String
  entidade    String?
  entidadeId  String?
  ativoDesde  DateTime @default(now())
  ativoAte    DateTime?
}

// ---------- 17.10 Incidentes ----------
model ComplianceIncident {
  id            String   @id @default(uuid())
  empresaId     String
  titulo        String
  descricao     String
  tipo          String            // VIOLACAO_DADOS, INCUMPRIMENTO_POLITICA, FRAUDE, OUTRO
  gravidade     String            // BAIXA, MEDIA, ALTA, CRITICA
  estado        String   @default("ABERTO") // ABERTO, EM_INVESTIGACAO, CONTIDO, RESOLVIDO, FECHADO
  detetadoEm    DateTime
  reportadoPorId String?
  anonimo       Boolean  @default(false)
  responsavelId String?
  notificarAutoridade Boolean @default(false)
  autoridadeNotificadaEm DateTime?
  acoesCorretivas String?
  fechadoEm     DateTime?
}
```

**Migração (segura, só adiciona):**

```bash
cd backend
npx prisma format
npx prisma migrate dev --name add_compliance_module
npx prisma generate
```

> Antes de correr, faz **backup/commit** do projeto. Se o `migrate dev` indicar que vai apagar ou alterar algo existente, **para** e revê o schema.

---

## 6. Integração com os outros módulos

Regra: o módulo de Conformidade **lê e liga-se** aos outros. Não duplica dados.

| Módulo existente | Ligação com Conformidade |
|---|---|
| **Colaboradores / RH** | Políticas atribuídas por cargo/departamento; consentimentos e pedidos de titulares ligados ao colaborador; auditoria de RH sobre dados do colaborador |
| **Contratos** | Obrigações laborais (prazos de renovação, período experimental); retenção de contratos; alertas de contratos fora de conformidade |
| **Férias / Assiduidade / Horários** | Legislação laboral (17.3) liga a regras de férias e horário; auditoria verifica cumprimento |
| **Declarações de trabalho (work-declaration)** | Reutilizar o audit log, a verificação por QR e a exportação PDF/DOCX para relatórios de conformidade |
| **Salários / Processamento** | Dados financeiros marcados como sensíveis; retenção de recibos; auditoria de acessos |
| **LMS (Cursos, Inscrições, Certificados)** | Formações obrigatórias de conformidade (privacidade, código de conduta) com inscrição automática; certificado serve de evidência da obrigação |
| **Tutora Isis (AI-Tutor)** | Consentimento específico para foto/voz/biometria (`BIOMETRIA_ISIS`); bloquear funcionalidade se não houver consentimento; Isis pode responder dúvidas sobre políticas |
| **Documentos / Armazenamento** | Evidências, versões de políticas e relatórios usam o serviço de ficheiros existente; retenção aplica-se aos documentos |
| **Notificações / E-mail** | Alertas de prazos, políticas por aceitar, incidentes, pedidos de titulares |
| **Dashboard (Pessoal / Gestor / Executivo)** | Novos `StatCard` de conformidade nos três níveis (só consumir um endpoint de resumo) |
| **Utilizadores / Permissões** | Novas permissões `compliance.*` adicionadas ao sistema de roles existente |
| **Relatórios / Exportação** | Exportação em PDF/DOCX/CSV com o serviço existente |

### 6.1 Audit Trail transversal

1. Se já existe interceptor/serviço de auditoria, **reutilizar** e chamar o mesmo serviço nos novos submódulos.
2. Se não existe, criar `AuditTrailInterceptor` no módulo de conformidade e aplicá-lo **opt-in** com decorator `@Audited('Entidade')`, sem alterar controllers antigos.
3. O Audit Trail deve ser **só de acrescentar** (sem editar nem apagar).

### 6.2 Eventos entre módulos

Se o projeto já usa `EventEmitter2` ou outro mecanismo, usar o mesmo:

| Evento emitido por outro módulo | Reação em Conformidade |
|---|---|
| `colaborador.criado` | Atribuir políticas obrigatórias e pedir consentimentos |
| `colaborador.desligado` | Iniciar contagem de retenção |
| `contrato.a_expirar` | Criar/atualizar obrigação laboral |
| `curso.concluido` | Marcar evidência da obrigação de formação |

---

## 7. Detalhe por aba

### 17.1 Gestão de conformidade — Acompanhamento de obrigações legais e regulamentares

- **Função:** registar obrigações, prazos, responsáveis e evidências.
- **Backend:** CRUD `/compliance/obligations`; job diário que marca `ATRASADA` e envia alertas.
- **Frontend:** tabela com filtros (categoria, estado, prazo), calendário de prazos, `Badge` de estado, painel lateral com evidências.
- **Regras:** não fechar obrigação sem pelo menos 1 evidência (configurável).
- **Ligações:** Contratos, Salários, Notificações, Dashboard.

### 17.2 Gestão de políticas — Criação, publicação e atualização

- **Função:** ciclo RASCUNHO → REVISÃO → PUBLICADA → ARQUIVADA, com versões.
- **Backend:** CRUD `/compliance/policies`, `POST /:id/publish`, `POST /:id/versions`, `POST /:id/accept`.
- **Frontend:** editor de texto simples (usar o editor que já existe, se houver), histórico de versões, lista de quem aceitou / quem falta.
- **Regras:** nova versão publicada obriga novo aceite; versão publicada é **imutável**.
- **Ligações:** Colaboradores (atribuição), Notificações, LMS (formação associada), Isis.

### 17.3 Gestão de legislação laboral — Obrigações laborais aplicáveis

- **Função:** catálogo de normas por tema, com resumo e ligação aos módulos afetados.
- **Backend:** `/compliance/labor-law`; catálogo global (`empresaId = null`) + itens próprios da empresa.
- **Frontend:** pesquisa por tema/artigo, ficha com resumo, botão "Gerar obrigação" (cria item em 17.1).
- **Regras:** só administradores INNOVA editam o catálogo global; empresas só leem e adicionam os seus.
- **Ligações:** 17.1, Férias, Contratos, Horários.

### 17.4 Gestão de privacidade — Proteção e tratamento de dados pessoais

- **Função:** registo de atividades de tratamento, pedidos de titulares, avaliação de transferências internacionais (alojamento na África do Sul).
- **Backend:** `/compliance/privacy/activities`, `/compliance/privacy/requests`.
- **Frontend:** duas sub-secções: "Registo de tratamentos" e "Pedidos dos titulares" com contador de prazo.
- **Regras:** pedido de eliminação consulta retenção e *legal holds* antes de executar; resposta dentro do prazo configurado.
- **Papéis:** a empresa cliente é a responsável pelo tratamento; a INNOVA trata os dados por conta dela (ficar refletido nos textos e na UI).
- **Ligações:** Colaboradores, 17.5, 17.9, 17.10.

### 17.5 Gestão de consentimentos — Registo quando aplicável

- **Função:** finalidades de consentimento, concessão/revogação, prova (data, IP, versão do texto).
- **Backend:** `/compliance/consents/purposes`, `/compliance/consents/records`, endpoint `GET /me` para o colaborador.
- **Frontend:** área do colaborador "Os meus consentimentos" com interruptores; área do gestor com taxa de consentimento por finalidade.
- **Regras:** só se aplica onde a base legal é consentimento (não usar para dados necessários ao contrato); revogar é tão fácil como conceder; guardar histórico, nunca apagar.
- **Ligações:** Isis (biometria/voz/foto), Perfil do colaborador, Audit Trail.

### 17.6 Auditoria de RH — Internas e externas

- **Função:** planear auditorias, registar constatações e acompanhar correções.
- **Backend:** `/compliance/hr-audits`, `/compliance/hr-audits/:id/findings`.
- **Frontend:** lista de auditorias, detalhe com constatações por gravidade, exportação do relatório (PDF/DOCX).
- **Regras:** auditor externo recebe acesso **temporário e só de leitura**; constatação crítica gera automaticamente um risco (17.8).
- **Ligações:** Colaboradores, Contratos, Salários, Audit Trail, 17.8.

### 17.7 Audit Trail — Histórico detalhado das operações

- **Função:** quem fez o quê, quando, de onde, valor antes/depois.
- **Backend:** `GET /compliance/audit-trail` com filtros (utilizador, entidade, ação, período), exportação CSV/PDF.
- **Frontend:** tabela com filtros, vista "antes/depois" (diff), exportação.
- **Regras:** imutável; sem endpoints de edição/eliminação; dados sensíveis mascarados nos campos `antes/depois`; opcional: encadeamento por hash para provar integridade; a própria consulta do Audit Trail também é registada.
- **Ligações:** todos os módulos (reutilizar o serviço de auditoria existente).

### 17.8 Gestão de riscos — Identificação e acompanhamento

- **Função:** registo de riscos com matriz probabilidade × impacto.
- **Backend:** `/compliance/risks`; nível calculado no servidor: `pontuação = probabilidade × impacto` → 1–4 BAIXO, 5–9 MÉDIO, 10–16 ALTO, 17–25 CRÍTICO.
- **Frontend:** matriz de calor 5×5 (cores do tema existente), lista com filtros, ficha com plano de mitigação.
- **Regras:** risco ALTO/CRÍTICO exige responsável e data de revisão.
- **Ligações:** 17.6, 17.10, Dashboard Executivo.

### 17.9 Retenção documental — Prazos de conservação e eliminação

- **Função:** regras por tipo de documento, execução agendada, registo do que foi eliminado/anonimizado.
- **Backend:** `/compliance/retention/rules`, `/compliance/retention/logs`, `/compliance/retention/legal-holds`; job agendado (usar `@nestjs/schedule` se já estiver no projeto).
- **Frontend:** tabela de regras, pré-visualização "o que será eliminado", registo de execuções.
- **Regras:** nunca eliminar com *legal hold* ativo; eliminação em duas fases (marcar → eliminar após período de segurança); registar tudo no Audit Trail.
- **Ligações:** Documentos, Contratos, Salários, Certificados LMS, 17.4.

### 17.10 Gestão de incidentes — Registo e tratamento

- **Função:** reportar, investigar, conter, resolver e aprender.
- **Backend:** `/compliance/incidents`, mudança de estado com histórico, campo de notificação à autoridade.
- **Frontend:** formulário de reporte (com opção anónima), lista Kanban por estado (usar o estilo das tabs glassmorphism), cronologia do incidente.
- **Regras:** incidente do tipo violação de dados mostra aviso para avaliar notificação à autoridade (`⚠️ CONFIRMAR prazo legal com jurista`); incidente grave gera risco em 17.8 e alerta o DPO.
- **Ligações:** 17.4, 17.7, 17.8, Notificações.

---

## 8. Frontend (Next.js App Router + TypeScript)

### 8.1 Estrutura de ficheiros

Seguir a estrutura de rotas que já existe (⚠️ CONFIRMAR se há grupo `(dashboard)`):

```
src/app/<grupo-existente>/conformidade/
├── page.tsx                  (painel resumo)
├── layout.tsx                (barra de abas, se o padrão existente usar)
├── obrigacoes/page.tsx
├── politicas/page.tsx
├── legislacao-laboral/page.tsx
├── privacidade/page.tsx
├── consentimentos/page.tsx
├── auditorias/page.tsx
├── audit-trail/page.tsx
├── riscos/page.tsx
├── retencao/page.tsx
└── incidentes/page.tsx

src/components/conformidade/   (componentes específicos do módulo)
src/types/conformidade.ts      (interfaces TypeScript)
src/services/conformidade.ts   (chamadas à API — ⚠️ CONFIRMAR onde ficam os serviços atuais)
```

### 8.2 Regras de UI

1. **Reutilizar** `Sidebar`, `Header`, `StatCard`, `Badge` e restantes componentes existentes.
2. **Abas** com o mesmo estilo glassmorphism do `dashboard/page.tsx` (copiar as classes, não inventar novas).
3. Cores de estado com `Badge` existente: sucesso (cumprida/resolvido), aviso (pendente/em curso), erro (atrasada/crítico).
4. Tipar tudo (`interface`), sem `any`.
5. Estados de **loading**, **vazio** e **erro** iguais aos das outras páginas.
6. Responsivo e compatível com a versão mobile.
7. Textos via sistema de i18n (PT/EN/FR).

### 8.3 Menu lateral

Adicionar **um único item** na Sidebar ("Conformidade e Governação") apontando para `/conformidade`, no ficheiro onde os itens do menu já são definidos, e protegido pela permissão `compliance.view`.

Exemplo de interfaces (`src/types/conformidade.ts`):

```ts
export type NivelRisco = 'BAIXO' | 'MEDIO' | 'ALTO' | 'CRITICO';
export type EstadoObrigacao = 'PENDENTE' | 'EM_CURSO' | 'CUMPRIDA' | 'ATRASADA';

export interface Obrigacao {
  id: string;
  titulo: string;
  categoria: string;
  prazo?: string;
  estado: EstadoObrigacao;
  responsavelId?: string;
}

export interface Risco {
  id: string;
  titulo: string;
  probabilidade: number;
  impacto: number;
  nivel: NivelRisco;
}
```

---

## 9. Permissões (RBAC)

Acrescentar ao sistema de permissões existente (sem mudar as atuais):

| Permissão | Descrição |
|---|---|
| `compliance.view` | Ver o módulo |
| `compliance.manage` | Criar/editar obrigações, riscos, políticas |
| `compliance.publish_policy` | Publicar políticas |
| `compliance.privacy` | Gerir privacidade e pedidos de titulares |
| `compliance.audit.read` | Ver Audit Trail e auditorias |
| `compliance.audit.export` | Exportar Audit Trail |
| `compliance.incident.manage` | Tratar incidentes |
| `compliance.retention.manage` | Gerir retenção e *legal holds* |

Todos os colaboradores podem: ver políticas atribuídas, aceitá-las, gerir os seus consentimentos e reportar incidentes.

---

## 10. Segurança e privacidade do próprio módulo

- Dados sensíveis (salários, biometria, BI) **mascarados** no Audit Trail.
- Encriptação em trânsito (HTTPS) e em repouso (Supabase/armazenamento).
- Limitação de taxa (rate limit) nos endpoints de pedidos de titulares e incidentes anónimos.
- Incidentes anónimos: não guardar IP nem identificador do utilizador.
- Acesso de auditor externo com utilizador temporário e data de expiração.

---

## 11. Plano de implementação (por fases)

| Fase | Entregas | Resultado |
|---|---|---|
| **0** | Verificação (secção 2) e ajuste de nomes | Documento alinhado ao código real |
| **1** | Schema Prisma + migração + `ComplianceModule` vazio + permissões + item no menu + página `/conformidade` com painel resumo | Base pronta, nada existente alterado |
| **2** | 17.7 Audit Trail (reutilizando o existente) | Rastreabilidade em todo o módulo |
| **3** | 17.2 Políticas + 17.5 Consentimentos | Valor imediato para colaboradores |
| **4** | 17.1 Obrigações + 17.3 Legislação laboral | Cumprimento legal |
| **5** | 17.4 Privacidade + 17.9 Retenção | Conformidade com a lei de dados |
| **6** | 17.8 Riscos + 17.10 Incidentes + 17.6 Auditorias | Governação completa |
| **7** | Integração com dashboards, notificações, exportações, testes finais | Módulo fechado |

---

## 12. Checklist de aceitação

- [ ] Nenhum ficheiro/tabela/campo existente foi renomeado ou removido
- [ ] Migração é só aditiva
- [ ] Todos os registos têm `empresaId` e todas as queries filtram por ele
- [ ] Guards e permissões iguais ao resto da plataforma
- [ ] Audit Trail regista todas as escritas do módulo
- [ ] UI usa só componentes existentes e o estilo glassmorphism
- [ ] Textos em PT/EN/FR
- [ ] Exportação PDF/DOCX funciona nos relatórios
- [ ] Testado em web e mobile
- [ ] Textos legais revistos por jurista angolano

---

## 13. Próximos passos

1. Fazer a Fase 0 e colar os ficheiros indicados na secção 2.
2. Eu ajusto este documento aos nomes reais e gero o código da Fase 1 (apenas os trechos a alterar nos ficheiros existentes, mais os ficheiros novos completos).
