# Módulo 19 — Integrações e Gestão de API (Integration Management)

> Plataforma INNOVA (LMS + HRM) · Backend NestJS + Prisma · Frontend Next.js (App Router) + TypeScript

---

## 0. Como usar este documento

Este módulo liga o INNOVA ao mundo exterior (ERP, bancos, e-mail, calendários, BI, relógios biométricos, outros LMS) e expõe uma API pública segura.

- Só **acrescenta**; não altera módulos existentes.
- Pontos `⚠️ CONFIRMAR` dependem de nomes reais do teu código ou de decisões tuas.
- **Numeração:** a lista que enviaste salta de 19.1 para 19.4 (não há 19.2 nem 19.3). Mantive a tua numeração. Se quiseres, posso acrescentar 19.2 e 19.3 (por exemplo, *Webhooks* e *Chaves e credenciais*), que já estão previstos dentro de 19.1 e 19.4 neste documento.

---

## 1. Regras de ouro (não quebrar a estrutura existente)

1. **Não renomear nem mover** ficheiros, pastas, tabelas ou campos existentes.
2. **Migrações só aditivas** (modelos novos, campos novos opcionais).
3. **Reutilizar** guards, decorators de tenant, interceptors, DTOs base, Audit Trail, notificações e armazenamento de ficheiros.
4. **Mesmo padrão** de módulo NestJS usado em `work-declaration`.
5. **Frontend**: componentes existentes e estilo **glassmorphism** do dashboard.
6. **Multi-tenancy**: tudo com `empresaId`; cada empresa só vê e usa as **suas** integrações.
7. **Integrações são opcionais e desligadas por defeito** (ativação em Administração 20.6). Quem não usar, não é afetado.
8. **Os módulos existentes não chamam sistemas externos diretamente.** Passam sempre por este módulo (camada única, auditável e com *retry*).
9. **Segredos** (tokens, palavras-passe, chaves) **encriptados** em repouso e nunca devolvidos pela API nem escritos em logs.
10. **Falha externa nunca derruba o INNOVA**: timeouts, tentativas repetidas e fila de erros.

---

## 2. Fase 0 — Verificação antes de programar

```bash
ls backend/src/modules
ls -R backend/src/modules/work-declaration
code backend/prisma/schema.prisma
code backend/package.json
```

| O que procurar | Nome no meu projeto |
|---|---|
| Modelo de empresa/tenant e colaborador | `____` |
| Módulo de assiduidade / marcação de ponto (existe?) | `____` |
| Módulo de salários / processamento (existe?) | `____` |
| Módulo de férias / eventos / calendário (existe?) | `____` |
| Serviço de e-mail atual (SMTP, Resend, SendGrid…) | `____` |
| Existe Redis / fila de tarefas (BullMQ)? | `____` |
| Existe `@nestjs/schedule` (tarefas agendadas)? | `____` |
| Existe Swagger / OpenAPI configurado? | `____` |
| Existe versionamento de API (`/v1`)? | `____` |
| Serviço de encriptação / cofre de segredos | `____` |

Ficheiros a colar aqui para alinhamento: `schema.prisma` (Empresa, Colaborador, Assiduidade, Salário), `package.json` do backend, um módulo de referência, `dashboard/page.tsx` e a Sidebar.

---

## 3. Visão geral

**Objetivo:** permitir que cada empresa cliente ligue o INNOVA aos seus sistemas e que programadores externos usem uma API pública controlada.

### 3.1 Dois sentidos de integração

| Sentido | Exemplos |
|---|---|
| **Saída (INNOVA → externo)** | Enviar ficheiro de pagamentos ao banco, lançamentos ao ERP, e-mails, eventos para calendário, datasets para BI, webhooks |
| **Entrada (externo → INNOVA)** | Marcações de ponto de relógios biométricos, importação de colaboradores do ERP, conclusão de cursos em LMS externo, chamadas à API pública |

### 3.2 Arquitetura em camadas

```
Módulos INNOVA (RH, LMS, Salários...)
        │  (eventos internos)
        ▼
IntegrationManager  ← orquestra, regista, repete, valida
        │
  ┌─────┴───────┬────────────┬───────────┐
Conector ERP  Conector Banco  Conector Email  ... (um por tipo/fornecedor)
        │
   Sistema externo
```

### 3.3 Interface comum de conector

Todos os conectores implementam o mesmo contrato, assim adicionar um fornecedor novo não altera o resto:

```ts
export interface Connector {
  readonly code: string;            // 'erp.phc', 'bank.bai', 'calendar.google'
  readonly category: 'ERP' | 'BANK' | 'EMAIL' | 'CALENDAR' | 'LMS' | 'BI' | 'BIOMETRIC';
  testConnection(config: ConnectorConfig): Promise<TestResult>;
  push?(job: SyncJob): Promise<SyncResult>;   // saída
  pull?(job: SyncJob): Promise<SyncResult>;   // entrada
  handleWebhook?(payload: unknown, headers: Record<string, string>): Promise<void>;
}
```

---

## 4. Estrutura de navegação (abas)

Rota principal: `/integracoes` (ajustar ao padrão de rotas existente).

| # | Aba | Rota sugerida |
|---|---|---|
| 19.1 | API Management | `/integracoes/api` |
| 19.4 | Gestão de conectores | `/integracoes/conectores` |
| 19.5 | Integração financeira (ERP) | `/integracoes/financeira` |
| 19.6 | Integração bancária | `/integracoes/bancaria` |
| 19.7 | Integração de e-mail | `/integracoes/email` |
| 19.8 | Integração de calendário | `/integracoes/calendario` |
| 19.9 | Integração LMS | `/integracoes/lms` |
| 19.10 | Integração BI | `/integracoes/bi` |
| 19.11 | Integração biométrica | `/integracoes/biometria` |
| 19.12 | Gestão de sincronização | `/integracoes/sincronizacao` |

Página inicial `/integracoes` = painel com `StatCard` (conectores ativos, sincronizações com erro, última sincronização, chamadas API hoje, pagamentos pendentes de envio).

---

## 5. Backend (NestJS + Prisma)

### 5.1 Estrutura de pastas

```
backend/src/modules/integrations/
├── integrations.module.ts
├── core/                       (IntegrationManager, interface Connector, registo, segredos)
├── api-management/   (19.1)    (chaves, âmbitos, limites, webhooks, uso, docs)
├── connectors/       (19.4)    (catálogo, configuração por empresa, teste)
├── providers/
│   ├── erp/          (19.5)
│   ├── bank/         (19.6)
│   ├── email/        (19.7)
│   ├── calendar/     (19.8)
│   ├── lms/          (19.9)
│   ├── bi/           (19.10)
│   └── biometric/    (19.11)
├── sync/             (19.12)   (jobs, fila, validação, conflitos, logs)
└── dashboard/
```

Registar `IntegrationsModule` em `app.module.ts` (uma linha em `imports`).

### 5.2 Convenções de API

- Rotas internas: `/integrations/<submodulo>` com os mesmos guards do resto.
- **API pública para terceiros:** `/api/v1/...`, autenticada por **chave de API** (ver 19.1), documentada em Swagger/OpenAPI.
- Mesmo formato de resposta, paginação e erros dos módulos atuais.
- Toda a escrita e todo o uso de credenciais → Audit Trail (módulo 17.7).

### 5.3 Modelos Prisma (novos)

Ajustar nomes de relações aos reais. Campos comuns: `id`, `empresaId`, `criadoEm`, `atualizadoEm`.

```prisma
// ---------- 19.1 API Management ----------
model ApiKey {
  id          String   @id @default(uuid())
  empresaId   String
  nome        String
  prefixo     String            // primeiros caracteres visíveis, ex.: "inv_live_ab12"
  hashChave   String            // só o hash fica guardado (a chave completa é mostrada UMA vez)
  ambito      Json              // lista de âmbitos: ["colaboradores:read", "cursos:read"]
  limitePorMinuto Int  @default(60)
  ipsPermitidos Json?
  expiraEm    DateTime?
  estado      String   @default("ATIVA") // ATIVA, REVOGADA, EXPIRADA
  ultimoUsoEm DateTime?
  criadoPor   String?
  criadoEm    DateTime @default(now())
  @@index([empresaId, estado])
}
model ApiUsageLog {
  id          String   @id @default(uuid())
  empresaId   String
  apiKeyId    String?
  metodo      String
  rota        String
  estadoHttp  Int
  duracaoMs   Int
  ip          String?
  criadoEm    DateTime @default(now())
  @@index([empresaId, criadoEm])
}
model WebhookEndpoint {
  id          String   @id @default(uuid())
  empresaId   String
  url         String
  eventos     Json              // ["colaborador.criado", "curso.concluido"]
  segredo     String            // para assinatura HMAC (guardado encriptado)
  ativo       Boolean  @default(true)
  @@index([empresaId])
}
model WebhookDelivery {
  id          String   @id @default(uuid())
  endpointId  String
  evento      String
  payload     Json
  estadoHttp  Int?
  tentativas  Int      @default(0)
  proximaTentativaEm DateTime?
  estado      String   @default("PENDENTE") // PENDENTE, ENTREGUE, FALHOU
  criadoEm    DateTime @default(now())
}

// ---------- 19.4 Conectores ----------
model ConnectorInstance {
  id          String   @id @default(uuid())
  empresaId   String
  codigo      String            // 'erp.phc', 'bank.bai', 'calendar.google'
  categoria   String            // ERP, BANK, EMAIL, CALENDAR, LMS, BI, BIOMETRIC
  nome        String
  configuracao Json             // parâmetros NÃO secretos (URLs, formatos, mapeamentos)
  segredos    String?           // JSON encriptado (tokens, passwords)
  estado      String   @default("INATIVO") // INATIVO, ATIVO, ERRO
  ultimoTesteEm DateTime?
  ultimoTesteOk Boolean?
  criadoEm    DateTime @default(now())
  atualizadoEm DateTime @updatedAt
  @@index([empresaId, categoria])
}

// ---------- 19.6 Bancária ----------
model PaymentBatch {
  id          String   @id @default(uuid())
  empresaId   String
  conectorId  String?
  referencia  String            // ex.: "SALARIOS-2026-12"
  tipo        String   @default("SALARIOS")
  estado      String   @default("RASCUNHO") // RASCUNHO, APROVADO, ENVIADO, CONFIRMADO, PARCIAL, REJEITADO
  totalValor  Decimal  @db.Decimal(18, 2)
  moeda       String   @default("AOA")
  totalLinhas Int
  ficheiroUrl String?
  aprovadoPor String?
  aprovadoEm  DateTime?
  enviadoEm   DateTime?
  linhas      PaymentBatchLine[]
  @@index([empresaId, estado])
}
model PaymentBatchLine {
  id          String   @id @default(uuid())
  batchId     String
  colaboradorId String
  iban        String            // guardar encriptado se possível
  valor       Decimal  @db.Decimal(18, 2)
  estado      String   @default("PENDENTE") // PENDENTE, PAGO, REJEITADO
  motivoRejeicao String?
  batch       PaymentBatch @relation(fields: [batchId], references: [id])
}

// ---------- 19.11 Biometria ----------
model BiometricDevice {
  id          String   @id @default(uuid())
  empresaId   String
  conectorId  String?
  nome        String
  marca       String            // ZKTECO, HIKVISION, SUPREMA, OUTRA
  numeroSerie String
  localizacaoId String?         // liga a Administração 20.4
  modo        String            // PUSH (relógio envia), PULL (INNOVA consulta), AGENTE_LOCAL
  fusoHorario String?
  ultimoContactoEm DateTime?
  estado      String   @default("OFFLINE")
  @@unique([empresaId, numeroSerie])
}
model BiometricUserMap {          // liga ID no relógio ↔ colaborador
  id          String   @id @default(uuid())
  empresaId   String
  deviceId    String
  idNoDispositivo String
  colaboradorId String
  @@unique([deviceId, idNoDispositivo])
}
model RawAttendanceEvent {        // marcações em bruto, nunca editadas
  id          String   @id @default(uuid())
  empresaId   String
  deviceId    String
  idNoDispositivo String
  momento     DateTime
  tipo        String?           // ENTRADA, SAIDA, DESCONHECIDO
  processado  Boolean  @default(false)
  hashEvento  String   @unique  // evita duplicados
  criadoEm    DateTime @default(now())
  @@index([empresaId, processado])
}

// ---------- 19.12 Sincronização ----------
model SyncJob {
  id          String   @id @default(uuid())
  empresaId   String
  conectorId  String
  direcao     String            // PUSH, PULL
  entidade    String            // COLABORADORES, PAGAMENTOS, EVENTOS, MARCACOES...
  gatilho     String            // MANUAL, AGENDADO, EVENTO, WEBHOOK
  estado      String   @default("PENDENTE") // PENDENTE, EM_CURSO, CONCLUIDO, PARCIAL, FALHOU
  chaveIdempotencia String? @unique
  totalItens  Int?
  itensOk     Int?
  itensErro   Int?
  tentativas  Int      @default(0)
  iniciadoEm  DateTime?
  concluidoEm DateTime?
  erro        String?
  criadoEm    DateTime @default(now())
  @@index([empresaId, estado])
}
model SyncItemError {
  id          String   @id @default(uuid())
  jobId       String
  referencia  String?           // id do registo
  campo       String?
  mensagem    String
  resolvido   Boolean  @default(false)
}
model SyncMapping {               // mapeamento de campos e de IDs externos
  id          String   @id @default(uuid())
  empresaId   String
  conectorId  String
  entidade    String
  idInterno   String
  idExterno   String
  @@unique([conectorId, entidade, idInterno])
}
```

**Migração:**

```bash
cd backend
npx prisma format
npx prisma migrate dev --name add_integrations_module
npx prisma generate
```

> Faz commit/backup antes. Se o Prisma avisar que vai apagar ou alterar algo existente, **para** e revê o schema.

### 5.4 Infraestrutura necessária

| Necessidade | Solução sugerida | Nota |
|---|---|---|
| Tarefas agendadas | `@nestjs/schedule` | Simples, sem Redis |
| Fila com tentativas repetidas | BullMQ + Redis | `⚠️ CONFIRMAR` se aceitas o custo extra no Railway; alternativa inicial: tabela `SyncJob` + *cron* |
| Encriptação de segredos | AES-256-GCM com chave em variável de ambiente (`INTEGRATIONS_ENC_KEY`) | Nunca no repositório |
| Documentação da API | `@nestjs/swagger` | Mesmas tags do resto |
| Limites de pedidos | `@nestjs/throttler` | Por chave de API |

---

## 6. Integração com os outros módulos

| Módulo | Ligação com Integrações |
|---|---|
| **Colaboradores / RH** | Importar/atualizar colaboradores a partir de ERP; mapeamento de IDs externos; API pública de leitura |
| **Salários / Processamento** | Gerar lote de pagamentos (19.6); enviar lançamentos contabilísticos ao ERP (19.5) |
| **Assiduidade / Horários** | Marcações biométricas (19.11) viram registos de assiduidade; regras de tolerância vêm das configurações do módulo |
| **Férias / Eventos** | Sincronização com calendário (19.8) |
| **LMS** | Importar/exportar cursos e conclusões de LMS externos (19.9); eventos `curso.concluido` para webhooks |
| **Tutora Isis** | Fornecedor de voz e avatar configurável como "conector" (ElevenLabs/VoiceStudio/Simli), reutilizando o mesmo cofre de segredos e teste de ligação |
| **Notificações** | Canal de e-mail passa a usar o conector configurado (19.7) |
| **Dashboards / Relatórios** | Datasets para BI (19.10); StatCards de estado das integrações |
| **Conformidade (módulo 17)** | Audit Trail de todo o uso de credenciais e envio de dados; consentimento para biometria; registo de transferências internacionais (ex.: servidores na África do Sul, ERP na nuvem); retenção de logs de integração; incidentes de segurança de API |
| **Administração (módulo 20)** | Ativação por empresa (20.6), *feature flags*, localizações das instalações (relógios), monitorização do estado dos conectores (20.12), importação/exportação reutiliza o validador |
| **Subscrição / Stripe** | Integrações e limites de API conforme o plano |
| **Permissões** | Novas permissões `integrations.*` |

### 6.1 Eventos internos (reutilizar o mecanismo existente, ex. `EventEmitter2`)

| Evento emitido | Reação |
|---|---|
| `colaborador.criado/atualizado` | Webhook; *push* ao ERP, se configurado |
| `folha.aprovada` | Propor criação de lote de pagamentos |
| `curso.concluido` | Webhook; *push* ao LMS/ERP, se configurado |
| `ferias.aprovadas` | Criar evento no calendário |
| `marcacao.recebida` | Normalizar e criar registo de assiduidade |

---

## 7. Detalhe por aba

### 19.1 API Management — Gestão centralizada de APIs

- **Função:** chaves de API por empresa, âmbitos (*scopes*), limites de pedidos, webhooks, métricas de uso, documentação interativa.
- **Backend:**
  - `/integrations/api/keys` (criar, listar, revogar, rodar chave)
  - `/integrations/api/webhooks` (CRUD + reenvio manual de entregas)
  - `/integrations/api/usage` (estatísticas)
  - Guard `ApiKeyGuard` para as rotas `/api/v1/*`
- **Frontend:** lista de chaves (só o prefixo visível), modal "chave criada — copia agora, não voltará a ser mostrada", gráficos de uso, tabela de entregas de webhooks com estado.
- **Regras:**
  - Chave guardada **só como hash**; mostrada **uma única vez**.
  - Âmbitos mínimos necessários (princípio do menor privilégio): `colaboradores:read`, `cursos:read`, `inscricoes:write`, etc.
  - Webhooks assinados com HMAC SHA-256 (cabeçalho `X-INNOVA-Signature`), com *retry* exponencial (ex.: 1 min, 5 min, 30 min, 2 h, 12 h) e desativação automática após falhas repetidas.
  - Versionamento `/api/v1`; nunca alterar uma versão publicada de forma incompatível.
  - Rate limit por chave; resposta `429` com `Retry-After`.
  - Dados pessoais só nos âmbitos explicitamente autorizados.
- **Ligações:** Conformidade (Audit Trail, incidentes), Administração (monitorização), Subscrição.

### 19.4 Gestão de conectores — Conectores para aplicações empresariais

- **Função:** catálogo de conectores disponíveis, configuração por empresa, botão **Testar ligação**, ativar/desativar.
- **Backend:** `/integrations/connectors/catalog`, `/integrations/connectors/instances`, `POST /:id/test`, `POST /:id/activate`.
- **Frontend:** galeria de cartões (glassmorphism) por categoria; assistente de configuração (passos: escolher → credenciais → mapeamentos → testar → ativar); estado com `Badge`.
- **Regras:**
  - Segredos encriptados; campo de segredo nunca devolvido (mostra "••••••" e permite substituir).
  - Autenticação OAuth2 onde existir (Google, Microsoft): fluxo de autorização com `state` e renovação automática de tokens.
  - Só um conector ativo por categoria quando faz sentido (ex.: um canal de e-mail principal).
  - Conector com erro repetido passa a `ERRO` e notifica o administrador.
- **Ligações:** todas as abas 19.x, Administração 20.6, Isis (fornecedores de voz).

### 19.5 Integração financeira — ERP e sistemas financeiros

- **Função:** enviar lançamentos de salários, encargos e custos de formação; importar plano de contas, centros de custo e colaboradores.
- **Fornecedores a considerar:** `⚠️ CONFIRMAR com os teus clientes` (ex.: PHC, Primavera, SAP, Sage, Odoo) — começar por **um** e usar importação/exportação por ficheiro como alternativa universal.
- **Estratégia em níveis:**
  1. **Nível 1 (rápido):** exportação de ficheiros CSV/XLSX/XML num formato configurável.
  2. **Nível 2:** conector por API do ERP escolhido.
- **Backend:** `/integrations/finance/postings` (lançamentos), `/integrations/finance/cost-centers` (importação); `SyncMapping` liga departamento/centro de custo INNOVA ↔ conta/centro no ERP.
- **Frontend:** ecrã de mapeamento (departamento → centro de custo; rubrica salarial → conta contabilística); pré-visualização do lançamento antes de enviar.
- **Regras:** lançamento **idempotente** (não duplicar se reenviado); valores `Decimal`, nunca `float`; período fechado não aceita alterações; aprovação humana antes do envio.
- **Ligações:** Salários, Departamentos (20.2), Conformidade (auditoria), Sincronização (19.12).

### 19.6 Integração bancária — Pagamentos salariais

- **Função:** gerar o **lote de pagamentos de salários**, enviá-lo ao banco e processar o retorno/confirmação.
- **Realidade a validar:** cada banco angolano (ex.: BAI, BFA, BIC, Atlântico, Standard Bank) tem formato e canal próprios (ficheiro de transferências em lote, portal empresarial, SFTP ou API). `⚠️ CONFIRMAR com o banco do cliente` antes de programar.
- **Estratégia em níveis:**
  1. **Nível 1:** gerar ficheiro de transferências no formato do banco para o cliente carregar no seu portal (funciona com qualquer banco).
  2. **Nível 2:** envio direto por SFTP/API onde o banco permitir.
  3. **Nível 3:** leitura do ficheiro de retorno para marcar pagos/rejeitados.
- **Backend:** `/integrations/bank/batches` (criar a partir de folha aprovada), `POST /:id/approve`, `POST /:id/generate-file`, `POST /:id/send`, `POST /:id/import-return`.
- **Frontend:** lista de lotes com estados; detalhe com linhas; botão aprovar; descarregar ficheiro; carregar retorno; resumo de rejeições.
- **Regras (críticas):**
  - **Dupla aprovação** (quem prepara ≠ quem aprova), com permissão dedicada.
  - Validar IBAN e totais antes de gerar; soma das linhas = total do lote.
  - Um lote aprovado é **imutável**; correções criam novo lote.
  - IBAN e ficheiros bancários encriptados e com retenção controlada; acesso restrito e auditado.
  - Chave de idempotência para impedir **pagamento duplicado**.
- **Ligações:** Salários, Colaboradores (IBAN), Conformidade (Audit Trail, risco financeiro), 19.12.

### 19.7 Integração de e-mail — Serviços de e-mail

- **Função:** configurar o canal de envio (SMTP, SendGrid, Resend, Microsoft Graph, Gmail API) por empresa ou global; remetente, domínio, testes.
- **Backend:** `/integrations/email/providers`, `POST /:id/test-send`, registo de entregas (enviado, falhou, aberto, se o fornecedor o permitir).
- **Frontend:** escolha do fornecedor, formulário de credenciais, verificação de domínio (SPF/DKIM — instruções), botão "Enviar e-mail de teste", histórico de envios.
- **Regras:** o serviço de notificações existente passa a delegar ao conector **só quando configurado** (senão mantém o comportamento atual); limite diário; lista de supressão (bounces/descadastramentos); modelos vêm de Administração 20.9.
- **Ligações:** Notificações, Modelos (20.9), Conformidade (consentimento para comunicações, quando aplicável).

### 19.8 Integração de calendário — Eventos e reuniões

- **Função:** sincronizar com Google Calendar e Microsoft Outlook/365: férias aprovadas, sessões de formação, avaliações, entrevistas.
- **Backend:** OAuth2 por utilizador ou por empresa; `/integrations/calendar/accounts`, `/integrations/calendar/sync`; alternativa universal: **feed ICS** assinável (`/integrations/calendar/ics/:token`).
- **Frontend:** botão "Ligar o meu calendário", escolha do calendário de destino, estado da sincronização.
- **Regras:** sincronização **unidirecional** primeiro (INNOVA → calendário); bidirecional só numa fase posterior; guardar `idExterno` em `SyncMapping` para atualizar/cancelar em vez de duplicar; não enviar dados sensíveis no título (ex.: "Ausente" em vez do motivo); respeitar fuso horário.
- **Ligações:** Férias, LMS (sessões presenciais), Recrutamento/Avaliações, Localizações (20.4).

### 19.9 Integração LMS — Plataformas de aprendizagem externas

- **Função:** consumir ou publicar conteúdos e resultados de outras plataformas (ex.: Moodle, conteúdos de bibliotecas externas).
- **Padrões:** **SCORM** (conteúdos), **xAPI/Tin Can** (registos de atividade), **LTI** (lançar ferramentas externas). `⚠️ CONFIRMAR` quais são prioritários para os teus clientes.
- **Backend:** `/integrations/lms/catalog` (importar cursos), `/integrations/lms/results` (conclusões/notas), receção por webhook.
- **Frontend:** importar curso externo para o catálogo; mapear utilizadores externos ↔ colaboradores; ver conclusões sincronizadas.
- **Regras:** o certificado final continua a ser emitido pelo INNOVA (modelos 20.9); evitar duplicar inscrições (usar `SyncMapping`); respeitar licenças de conteúdo.
- **Ligações:** LMS, Certificados, Colaboradores, Dashboards de formação.

### 19.10 Integração BI — Power BI, Tableau e outras

- **Função:** disponibilizar dados analíticos às ferramentas de BI de forma segura.
- **Abordagem recomendada (por ordem de simplicidade):**
  1. **Endpoints REST/OData de leitura** com chave de API própria (`bi:read`), com dados já agregados.
  2. **Exportação agendada** (CSV/Parquet para armazenamento).
  3. **Vistas de leitura** numa base de dados de réplica, com utilizador só de leitura (`⚠️ CONFIRMAR` suporte no Supabase/plano).
- **Backend:** `/integrations/bi/datasets` (catálogo de conjuntos de dados: assiduidade, formação, rotatividade, custos), `/api/v1/bi/<dataset>`.
- **Frontend:** lista de datasets com descrição e campos; botão "Copiar URL do conector"; guia passo a passo para ligar Power BI/Tableau.
- **Regras:** **minimização de dados** — preferir dados agregados/anonimizados; campos pessoais só com permissão explícita; filtro automático por `empresaId`; limites de volume e de frequência; acesso registado no Audit Trail.
- **Ligações:** Dashboards, Relatórios, Conformidade (privacidade), Subscrição (plano que inclui BI).

### 19.11 Integração biométrica — Dispositivos de assiduidade

- **Função:** receber marcações de relógios de ponto (impressão digital, facial, cartão) e convertê-las em registos de assiduidade.
- **Fabricantes comuns:** ZKTeco, Hikvision, Suprema. `⚠️ CONFIRMAR modelo(s) que os teus clientes têm` — o protocolo muda por marca.
- **Modos de ligação:**
  | Modo | Quando usar |
  |---|---|
  | **PUSH** | O relógio envia as marcações para a internet (ex.: protocolo *push* do fabricante) → endpoint do INNOVA |
  | **PULL** | O INNOVA consulta o relógio (só se este tiver IP acessível) |
  | **Agente local** | Pequeno programa na rede do cliente lê o relógio e envia ao INNOVA por HTTPS (mais fiável com redes fechadas) |
- **Backend:**
  - `/integrations/biometric/devices` (registar relógio, número de série, localização)
  - `/integrations/biometric/user-map` (ID no relógio ↔ colaborador)
  - Endpoint de receção autenticado por token do dispositivo
  - Processador que transforma `RawAttendanceEvent` em registos do módulo de assiduidade
- **Frontend:** lista de dispositivos com estado (online/offline, último contacto); ecrã de mapeamento de utilizadores; marcações sem correspondência para resolver.
- **Regras:**
  - Marcações em bruto **nunca se editam**; correções fazem-se no módulo de assiduidade, com justificação e auditoria.
  - Deduplicação por `hashEvento`; tolerância a relógios desajustados (fuso e hora).
  - **O INNOVA não guarda modelos biométricos (impressão digital/rosto)**: só o ID do utilizador e a marcação. Os modelos ficam no dispositivo.
  - Informação e consentimento/base legal do tratamento biométrico, tratados com o módulo 17 (dados sensíveis).
  - Token por dispositivo, revogável; tráfego só por HTTPS.
- **Ligações:** Assiduidade, Horários, Colaboradores, Localizações (20.4), Conformidade (17.4/17.5), Monitorização (20.12).

### 19.12 Gestão de sincronização — Sincronização e validação de dados

- **Função:** painel único de todas as execuções de integração: o que correu, o que falhou, repetir, resolver conflitos.
- **Backend:** `/integrations/sync/jobs`, `POST /:id/retry`, `/integrations/sync/errors`, `/integrations/sync/mappings`; agendamento por conector (frequência configurável).
- **Frontend:** tabela de jobs com filtros (conector, estado, data), detalhe com itens falhados e motivo, botão "Repetir só os falhados", ecrã de conflitos.
- **Regras:**
  - **Idempotência:** `chaveIdempotencia` evita processar duas vezes o mesmo pedido.
  - **Validação antes de gravar** (reutilizar o validador da importação 20.10).
  - **Política de conflitos configurável:** "o INNOVA manda", "o externo manda" ou "revisão manual".
  - Tentativas com espera crescente; após N falhas → estado `FALHOU` e alerta ao administrador.
  - Bloqueio por conector para não correr duas sincronizações em simultâneo.
  - Logs sem segredos nem dados pessoais desnecessários; retenção limitada (ligação a 17.9).
- **Ligações:** todas as abas 19.x, Administração 20.10 e 20.12, Notificações, Conformidade.

---

## 8. Frontend (Next.js App Router + TypeScript)

### 8.1 Estrutura

```
src/app/<grupo-existente>/integracoes/
├── page.tsx
├── layout.tsx
├── api/page.tsx
├── conectores/page.tsx
├── financeira/page.tsx
├── bancaria/page.tsx
├── email/page.tsx
├── calendario/page.tsx
├── lms/page.tsx
├── bi/page.tsx
├── biometria/page.tsx
└── sincronizacao/page.tsx

src/components/integracoes/
src/types/integracoes.ts
src/services/integracoes.ts      (⚠️ CONFIRMAR onde ficam os serviços atuais)
```

### 8.2 Regras de UI

1. Reutilizar `Sidebar`, `Header`, `StatCard`, `Badge` e demais componentes.
2. Abas e cartões com o **glassmorphism** do `dashboard/page.tsx`.
3. Estados: loading, vazio, erro, **"sem integração configurada"** (com botão "Configurar").
4. Campos de segredo: tipo password, nunca pré-preenchidos, com botão "Substituir".
5. TypeScript estrito, sem `any`.
6. i18n PT/EN/FR.
7. Responsivo e compatível com a app móvel.
8. Confirmação em ações de impacto (enviar pagamentos, revogar chave, desativar conector).

### 8.3 Menu lateral

Um único item novo: "Integrações" → `/integracoes`, com permissão `integrations.view`.

---

## 9. Permissões (RBAC)

| Permissão | Descrição |
|---|---|
| `integrations.view` | Ver o módulo |
| `integrations.api.manage` | Chaves de API e webhooks |
| `integrations.connectors.manage` | Configurar conectores |
| `integrations.finance.manage` | ERP e lançamentos |
| `integrations.bank.prepare` | Preparar lotes de pagamento |
| `integrations.bank.approve` | Aprovar/enviar lotes (**diferente** de quem prepara) |
| `integrations.email.manage` | Canal de e-mail |
| `integrations.calendar.manage` | Calendário |
| `integrations.bi.manage` | Datasets de BI |
| `integrations.biometric.manage` | Dispositivos biométricos |
| `integrations.sync.manage` | Repetir/resolver sincronizações |

---

## 10. Segurança

- Segredos: AES-256-GCM, chave fora do repositório; rotação possível.
- Chaves de API: só hash; revogação imediata; expiração opcional; restrição por IP opcional.
- Webhooks de entrada: validar assinatura e *timestamp* (evita repetição maliciosa).
- Webhooks de saída: assinar com HMAC; bloquear destinos internos (proteção SSRF: recusar `localhost`, IPs privados).
- Limitar tamanho de *payloads* e taxa de pedidos.
- Nenhum segredo em logs, erros ou respostas.
- Teste automático de isolamento: uma chave da empresa A nunca acede a dados da empresa B.
- Integrações com dados pessoais fora de Angola (ex.: ERP/BI na nuvem) registadas como transferência internacional no módulo 17.4.

---

## 11. Plano de implementação (por fases)

| Fase | Entregas |
|---|---|
| **0** | Verificação e ajuste de nomes; decidir Redis/BullMQ ou *cron* simples |
| **1** | Migração aditiva, `IntegrationsModule`, núcleo (`Connector`, cofre de segredos, `IntegrationManager`), permissões, menu, painel |
| **2** | 19.4 Conectores (catálogo, configuração, teste) + 19.12 Sincronização (jobs, logs, *retry*) |
| **3** | 19.1 API Management (chaves, âmbitos, limites, Swagger, webhooks) |
| **4** | 19.7 E-mail (o mais simples; valida a arquitetura) |
| **5** | 19.11 Biometria (impacto direto em assiduidade) |
| **6** | 19.6 Bancária — Nível 1 (ficheiro de pagamentos) + dupla aprovação |
| **7** | 19.5 Financeira — Nível 1 (exportação) → Nível 2 (API do ERP prioritário) |
| **8** | 19.8 Calendário (unidirecional) + 19.10 BI |
| **9** | 19.9 LMS externos + 19.6 Nível 2/3 + testes de segurança e isolamento |

---

## 12. Checklist de aceitação

- [ ] Nada existente foi renomeado, movido ou removido
- [ ] Migração só aditiva
- [ ] Integrações desligadas por defeito; empresas sem integrações funcionam como hoje
- [ ] Segredos encriptados e nunca expostos
- [ ] Chaves de API guardadas só como hash
- [ ] Webhooks assinados, com *retry* e proteção SSRF
- [ ] Pagamentos: dupla aprovação, idempotência, lote aprovado imutável
- [ ] Marcações biométricas em bruto imutáveis; sem guardar modelos biométricos
- [ ] Sincronizações idempotentes, com relatório de erros e repetição
- [ ] Audit Trail de uso de credenciais e envio de dados
- [ ] Isolamento por `empresaId` testado
- [ ] UI só com componentes existentes e glassmorphism; PT/EN/FR
- [ ] Testado em web e mobile
- [ ] Formatos bancários e contratos com fornecedores confirmados antes de produção

---

## 13. Próximos passos

1. Fazer a Fase 0 e colar os ficheiros indicados na secção 2.
2. Dizeres-me: qual **ERP**, qual **banco** e qual **marca de relógio biométrico** os teus primeiros clientes usam (define a ordem dos conectores).
3. Eu ajusto este documento aos nomes reais e gero a Fase 1 (só os trechos a alterar nos ficheiros existentes + ficheiros novos completos).
