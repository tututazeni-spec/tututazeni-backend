# Módulo 20 — Administração da Plataforma Empresarial e Gestão

> Plataforma INNOVA (LMS + HRM) · Backend NestJS + Prisma · Frontend Next.js (App Router) + TypeScript

---

## 0. Como usar este documento

Este módulo é a **base de configuração** de toda a plataforma. Como outros módulos dependem dele, a regra principal é: **estender o que já existe, nunca recriar**.

- Já existem, quase de certeza, modelos de **Empresa**, **Departamento** e talvez **Cargo/Localização** no teu schema. Antes de criar qualquer modelo, faz a Fase 0 (secção 2).
- Pontos marcados com `⚠️ CONFIRMAR` dependem de nomes reais do teu código.
- Se colares os ficheiros pedidos na secção 2, eu ajusto este documento aos nomes reais.

---

## 1. Regras de ouro (não quebrar a estrutura existente)

1. **Não renomear nem mover** ficheiros, pastas, tabelas ou campos existentes.
2. **Migrações só aditivas**: modelos novos e campos novos **opcionais** (`?`) em modelos existentes. Nunca `DROP`, nunca mudar o tipo de uma coluna existente.
3. Se `Empresa` e `Departamento` já existem, **acrescentar campos opcionais** em vez de criar modelos paralelos.
4. **Reutilizar** guards, decorators de tenant, interceptors, DTOs base, serviço de auditoria, notificações e exportação PDF/DOCX.
5. **Mesmo padrão** de módulo NestJS usado em `work-declaration` (module, controller, service, dto).
6. **Frontend**: só componentes existentes (Sidebar, Header, StatCard, Badge…) e o estilo **glassmorphism** do dashboard.
7. **Multi-tenancy**: tudo com `empresaId`, exceto o que for **global da plataforma** (ver secção 3).
8. **Idiomas**: PT/EN/FR no sistema de i18n atual.
9. **Todas as escritas** deste módulo vão para o Audit Trail (módulo 17.7).
10. **Retrocompatibilidade**: se uma configuração nova não existir, o sistema comporta-se **como hoje** (valores por defeito iguais ao comportamento atual).

---

## 2. Fase 0 — Verificação antes de programar

```bash
# Backend
ls backend/src
ls -R backend/src/modules/work-declaration
code backend/prisma/schema.prisma

# Frontend
ls frontend/src/app
ls frontend/src/components
code frontend/src/app/dashboard/page.tsx
```

Anotar:

| O que procurar | Nome no meu projeto |
|---|---|
| Modelo de empresa/tenant | `____` |
| Modelo de departamento | `____` |
| Modelo de cargo / unidade / filial / localização (se existirem) | `____` |
| Modelo de utilizador e roles | `____` |
| Onde ficam as configurações atuais (tabela, `.env`, ficheiro) | `____` |
| Serviço de armazenamento de ficheiros | `____` |
| Serviço de e-mail / templates atuais | `____` |
| Gerador de certificados e de PDF/DOCX | `____` |
| Sistema de i18n | `____` |
| Endpoint de health check (se existir) | `____` |

Ficheiros a colar aqui para alinhamento: `schema.prisma` (Empresa, Departamento, Utilizador, AuditLog), um módulo de referência (controller+service+module), `dashboard/page.tsx` e a Sidebar.

---

## 3. Visão geral

**Objetivo:** permitir que a INNOVA e as empresas clientes configurem a plataforma sem programar: estrutura organizacional, parâmetros, formulários, campos, modelos, dados e estado técnico.

### 3.1 Dois níveis de administração

| Nível | Quem | Âmbito |
|---|---|---|
| **Plataforma** (global) | Super Admin INNOVA (EVOS e equipa) | Configurações globais, versões, monitorização, catálogo de modelos |
| **Empresa** (tenant) | Administrador da empresa cliente | A sua empresa, departamentos, unidades, formulários, campos, modelos, importação |

Regra de dados: `empresaId = null` significa **global da plataforma** (herdado por todas as empresas). Uma empresa pode **sobrepor** (override) um valor global sem o alterar.

### 3.2 Ordem de resolução de configurações

```
valor da empresa  →  valor global da plataforma  →  valor por defeito no código
```

---

## 4. Estrutura de navegação (abas)

Rota principal: `/administracao` (ajustar ao padrão de rotas existente).

| # | Aba | Rota sugerida | Nível |
|---|---|---|---|
| 20.1 | Gestão de empresas | `/administracao/empresas` | Plataforma + Empresa |
| 20.2 | Gestão de departamentos | `/administracao/departamentos` | Empresa |
| 20.3 | Unidades organizacionais | `/administracao/unidades` | Empresa |
| 20.4 | Gestão de localizações | `/administracao/localizacoes` | Empresa (+ catálogo global) |
| 20.5 | Configurações globais | `/administracao/configuracoes-globais` | Plataforma |
| 20.6 | Configurações por módulo | `/administracao/configuracoes-modulos` | Empresa |
| 20.7 | Gestão de formulários | `/administracao/formularios` | Empresa |
| 20.8 | Campos personalizados | `/administracao/campos-personalizados` | Empresa |
| 20.9 | Gestão de modelos | `/administracao/modelos` | Empresa (+ catálogo global) |
| 20.10 | Importação e exportação | `/administracao/importacao-exportacao` | Empresa |
| 20.11 | Gestão de versões | `/administracao/versoes` | Plataforma |
| 20.12 | Monitorização da plataforma | `/administracao/monitorizacao` | Plataforma |

Página inicial `/administracao` = painel com `StatCard` (empresas ativas, departamentos, utilizadores, importações recentes, estado dos serviços, versão atual).

As abas 20.5, 20.11 e 20.12 só aparecem para **Super Admin**.

---

## 5. Backend (NestJS + Prisma)

### 5.1 Estrutura de pastas

```
backend/src/modules/administration/
├── administration.module.ts
├── companies/          (20.1)
├── departments/        (20.2)
├── org-units/          (20.3)
├── locations/          (20.4)
├── global-settings/    (20.5)
├── module-settings/    (20.6)
├── forms/              (20.7)
├── custom-fields/      (20.8)
├── templates/          (20.9)
├── data-transfer/      (20.10)
├── releases/           (20.11)
├── monitoring/         (20.12)
└── dashboard/
```

Registar `AdministrationModule` em `app.module.ts` (uma linha em `imports`).

> Se já existirem módulos `companies` ou `departments` no teu backend, **não criar duplicados**: acrescentar endpoints novos nesses módulos, seguindo o padrão deles.

### 5.2 Convenções de API

- Prefixo `/administration/<submodulo>` (ajustar ao prefixo global).
- Mesmos guards, paginação, formato de resposta e erros dos módulos existentes.
- Toda a escrita → Audit Trail.
- Eliminação lógica (`ativo=false` / `eliminadoEm`) em vez de apagar, para não quebrar ligações com outros módulos.

### 5.3 Modelos Prisma

#### A) Extensões a modelos existentes (campos opcionais)

```prisma
// ⚠️ CONFIRMAR nomes. Acrescentar SÓ estes campos, todos opcionais.
model Empresa {
  // ... campos existentes ...
  nif              String?
  setor            String?
  paisSede         String?
  fusoHorario      String?   @default("Africa/Luanda")
  moedaBase        String?   @default("AOA")
  idiomaPadrao     String?   @default("pt")
  logoUrl          String?
  estadoConta      String?   @default("ATIVA") // ATIVA, SUSPENSA, ENCERRADA
  empresaMaeId     String?   // grupos de empresas / subsidiárias
}

model Departamento {
  // ... campos existentes ...
  codigo           String?
  paiId            String?   // hierarquia opcional
  responsavelId    String?
  centroCusto      String?
  ativo            Boolean?  @default(true)
}
```

#### B) Modelos novos

```prisma
// ---------- 20.3 Unidades organizacionais ----------
model OrgUnit {
  id            String   @id @default(uuid())
  empresaId     String
  codigo        String?
  nome          String
  tipo          String            // SEDE, FILIAL, DELEGACAO, UNIDADE, EQUIPA
  paiId         String?           // hierarquia
  responsavelId String?
  localizacaoId String?
  ativo         Boolean  @default(true)
  criadoEm      DateTime @default(now())
  atualizadoEm  DateTime @updatedAt
  @@index([empresaId, tipo])
}

// ---------- 20.4 Localizações ----------
model GeoCountry {                 // catálogo global
  id      String @id @default(uuid())
  codigo  String @unique           // ISO: AO, PT, ZA, MZ...
  nome    String
  bloco   String?                  // SADC, CPLP
}
model GeoProvince {
  id        String @id @default(uuid())
  countryId String
  nome      String
  @@index([countryId])
}
model GeoCity {
  id         String @id @default(uuid())
  provinceId String
  nome       String
  @@index([provinceId])
}
model Facility {                   // instalações da empresa
  id          String   @id @default(uuid())
  empresaId   String
  nome        String
  tipo        String             // ESCRITORIO, ARMAZEM, FABRICA, SALA_FORMACAO
  cityId      String?
  morada      String?
  latitude    Float?
  longitude   Float?
  capacidade  Int?
  ativo       Boolean  @default(true)
  @@index([empresaId])
}

// ---------- 20.5 Configurações globais ----------
model PlatformSetting {
  id          String   @id @default(uuid())
  chave       String   @unique    // ex.: "auth.sessionMinutes"
  valor       Json
  tipo        String              // STRING, NUMBER, BOOLEAN, JSON
  grupo       String              // SEGURANCA, EMAIL, LOCALIZACAO, ARMAZENAMENTO
  descricao   String?
  sensivel    Boolean  @default(false)
  atualizadoPor String?
  atualizadoEm DateTime @updatedAt
}

// ---------- 20.6 Configurações por módulo ----------
model ModuleSetting {
  id         String   @id @default(uuid())
  empresaId  String
  modulo     String              // ex.: "LMS", "FERIAS", "ASSIDUIDADE"
  chave      String
  valor      Json
  atualizadoEm DateTime @updatedAt
  @@unique([empresaId, modulo, chave])
}
model ModuleActivation {           // liga/desliga módulos por empresa
  id         String  @id @default(uuid())
  empresaId  String
  modulo     String
  ativo      Boolean @default(true)
  @@unique([empresaId, modulo])
}

// ---------- 20.7 Formulários ----------
model FormDefinition {
  id         String   @id @default(uuid())
  empresaId  String
  nome       String
  modulo     String?             // onde é usado: RECRUTAMENTO, ONBOARDING, AVALIACAO...
  estado     String   @default("RASCUNHO") // RASCUNHO, PUBLICADO, ARQUIVADO
  versaoAtual Int     @default(1)
  esquema    Json                // lista de campos, secções, regras (ver 7.7)
  criadoEm   DateTime @default(now())
  submissoes FormSubmission[]
  @@index([empresaId, modulo])
}
model FormSubmission {
  id           String   @id @default(uuid())
  empresaId    String
  formId       String
  versao       Int
  submetidoPor String?
  respostas    Json
  criadoEm     DateTime @default(now())
  form         FormDefinition @relation(fields: [formId], references: [id])
}

// ---------- 20.8 Campos personalizados ----------
model CustomFieldDefinition {
  id         String   @id @default(uuid())
  empresaId  String
  entidade   String              // COLABORADOR, CURSO, CONTRATO, DEPARTAMENTO...
  chave      String              // identificador técnico, ex.: "numero_cartao_refeicao"
  rotulo     String
  tipo       String              // TEXTO, NUMERO, DATA, LISTA, BOOLEANO, FICHEIRO
  opcoes     Json?
  obrigatorio Boolean @default(false)
  sensivel   Boolean  @default(false)  // liga com privacidade (módulo 17)
  ordem      Int      @default(0)
  ativo      Boolean  @default(true)
  @@unique([empresaId, entidade, chave])
}
model CustomFieldValue {
  id          String   @id @default(uuid())
  empresaId   String
  definitionId String
  entidadeId  String
  valor       Json
  @@index([empresaId, definitionId, entidadeId])
}

// ---------- 20.9 Modelos ----------
model DocTemplate {
  id         String   @id @default(uuid())
  empresaId  String?             // null = modelo global INNOVA
  tipo       String              // DOCUMENTO, EMAIL, CERTIFICADO
  codigo     String              // ex.: "CERT_CONCLUSAO_CURSO"
  nome       String
  idioma     String   @default("pt")
  assunto    String?             // para email
  corpo      String              // HTML com {{variaveis}}
  variaveis  Json?               // lista de variáveis permitidas
  estado     String   @default("ATIVO")
  versaoAtual Int     @default(1)
  @@unique([empresaId, codigo, idioma])
}
model DocTemplateVersion {
  id         String   @id @default(uuid())
  templateId String
  versao     Int
  corpo      String
  criadoEm   DateTime @default(now())
  criadoPor  String?
  @@unique([templateId, versao])
}

// ---------- 20.10 Importação / exportação ----------
model DataTransferJob {
  id         String   @id @default(uuid())
  empresaId  String
  direcao    String              // IMPORT, EXPORT
  entidade   String              // COLABORADORES, DEPARTAMENTOS, CURSOS...
  formato    String              // CSV, XLSX, JSON
  estado     String   @default("PENDENTE") // PENDENTE, VALIDANDO, EM_CURSO, CONCLUIDO, FALHOU
  ficheiroUrl String?
  resultadoUrl String?           // relatório de erros / ficheiro exportado
  totalLinhas Int?
  linhasOk    Int?
  linhasErro  Int?
  mapeamento  Json?
  criadoPor   String?
  criadoEm    DateTime @default(now())
  concluidoEm DateTime?
  @@index([empresaId, estado])
}

// ---------- 20.11 Versões ----------
model PlatformRelease {
  id            String   @id @default(uuid())
  versao        String   @unique   // 1.4.0 (semver)
  canal         String   @default("STABLE") // STABLE, BETA
  notas         Json                // lista por idioma
  estado        String   @default("PLANEADA") // PLANEADA, PUBLICADA, REVERTIDA
  publicadaEm   DateTime?
  versaoMinimaApp String?           // força atualização do mobile
  janelaManutencaoInicio DateTime?
  janelaManutencaoFim    DateTime?
}
model FeatureFlag {
  id         String  @id @default(uuid())
  chave      String
  empresaId  String?               // null = global
  ativo      Boolean @default(false)
  percentagem Int?                 // rollout gradual
  @@unique([chave, empresaId])
}

// ---------- 20.12 Monitorização ----------
model ServiceHealthCheck {
  id         String   @id @default(uuid())
  servico    String              // API, DB, STORAGE, EMAIL, IA, PAGAMENTOS
  estado     String              // OK, DEGRADADO, FORA
  latenciaMs Int?
  detalhe    String?
  verificadoEm DateTime @default(now())
  @@index([servico, verificadoEm])
}
model PlatformErrorLog {
  id         String   @id @default(uuid())
  empresaId  String?
  origem     String              // BACKEND, FRONTEND, MOBILE, JOB
  nivel      String              // WARN, ERROR, FATAL
  mensagem   String
  stack      String?
  rota       String?
  utilizadorId String?
  criadoEm   DateTime @default(now())
  @@index([nivel, criadoEm])
}
```

**Migração:**

```bash
cd backend
npx prisma format
npx prisma migrate dev --name add_administration_module
npx prisma generate
```

> Faz commit/backup antes. Se o Prisma avisar que vai **apagar ou alterar** algo existente, **para** e revê o schema.

---

## 6. Integração com os outros módulos

| Módulo | Ligação com Administração |
|---|---|
| **Colaboradores / RH** | Departamento, unidade e localização do colaborador; campos personalizados no perfil; importação em massa de colaboradores |
| **Contratos / Cargos** | Campos personalizados em contratos; modelos de contrato (20.9) |
| **Férias, Assiduidade, Horários** | Configurações por módulo (20.6): regras de aprovação, dias, tolerâncias |
| **LMS** | Configurações do LMS; modelos de certificado (20.9); formulários de avaliação (20.7); locais de formação (instalações) |
| **Tutora Isis** | Ativar/desativar Isis por empresa; escolher fornecedor de voz (ElevenLabs/VoiceStudio) por configuração; idioma/sotaque padrão |
| **Declarações de trabalho** | Modelos de declaração (PT/EN/FR) geridos em 20.9 |
| **Conformidade (módulo 17)** | Audit Trail das alterações; campos marcados `sensivel` entram no registo de privacidade; retenção aplica-se a importações/exportações; consentimento antes de exportar dados pessoais |
| **Integrações (módulo 19)** | Ativação de conectores por empresa; ficheiros importados/exportados passam pelo mesmo motor de validação |
| **Notificações / E-mail** | Modelos de e-mail e remetente configuráveis |
| **Dashboards** | StatCards de administração; filtros por departamento/unidade/localização |
| **Subscrição / Stripe** | `ModuleActivation` e `FeatureFlag` respeitam o plano contratado |
| **Utilizadores e permissões** | Novas permissões `admin.*` acrescentadas às roles existentes |

### 6.1 Serviço central de configuração

Criar um `SettingsService` único que resolve `empresa → global → defeito`. Os outros módulos passam a **perguntar** a este serviço, mas **só quando for conveniente**: nenhum módulo antigo é obrigado a mudar já. Migração gradual, módulo a módulo.

```ts
// Exemplo de uso (módulo de férias, quando for adaptado)
const dias = await this.settings.get<number>(empresaId, 'FERIAS', 'diasAnuais', 22);
```

### 6.2 Cache

Guardar configurações em cache (memória ou Redis, se já existir) com invalidação ao gravar. Não introduzir Redis só por isto.

---

## 7. Detalhe por aba

### 20.1 Gestão de empresas — Configuração de organizações e entidades

- **Função:** dados da empresa, logótipo, fuso, moeda, idioma, estado da conta, grupos de empresas (empresa-mãe/subsidiárias).
- **Backend:** `/administration/companies`. Super Admin: criar/suspender/listar todas. Admin da empresa: editar só a sua.
- **Frontend:** ficha da empresa em abas (Dados gerais, Regional, Marca, Módulos ativos); Super Admin vê lista com filtros e estado.
- **Regras:** não eliminar empresa (só suspender/encerrar); validar NIF; mudar `moedaBase` só se não existirem movimentos financeiros; `empresaId` nunca é editável.
- **Ligações:** Subscrição, Utilizadores, todos os módulos.

### 20.2 Gestão de departamentos — Criação e configuração

- **Função:** CRUD, hierarquia, responsável, centro de custo, ativar/desativar.
- **Backend:** `/administration/departments` (reaproveitar o módulo existente, se houver).
- **Frontend:** vista em árvore + tabela; arrastar para reorganizar (opcional); contagem de colaboradores.
- **Regras:** impedir ciclos na hierarquia; não desativar departamento com colaboradores ativos sem escolher destino; código único por empresa.
- **Ligações:** Colaboradores, Dashboard Gestor, Avaliações, Formações por departamento.

### 20.3 Gestão de unidades organizacionais — Filiais, delegações e unidades

- **Função:** estrutura física/legal (sede, filiais, delegações) com hierarquia.
- **Backend:** `/administration/org-units`.
- **Frontend:** organograma simples (árvore) e lista; ligação a localização.
- **Regras:** apenas uma sede por empresa; sem ciclos; unidade inativa mantém histórico.
- **Diferença para 20.2:** departamento = função (RH, Finanças); unidade = local/estrutura (Filial Benguela). Um colaborador pode ter ambos.
- **Ligações:** Colaboradores, Assiduidade, Relatórios por filial.

### 20.4 Gestão de localizações — Países, províncias, cidades e instalações

- **Função:** catálogo geográfico (Angola e províncias já carregados; preparado para SADC/CPLP) + instalações da empresa.
- **Backend:** `/administration/locations/countries|provinces|cities|facilities`. Catálogo geográfico é global (só Super Admin edita); instalações são por empresa.
- **Frontend:** seletores em cascata país → província → cidade reutilizáveis noutros módulos; lista de instalações com mapa (opcional).
- **Regras:** carregar as 21 províncias de Angola por *seed*; `bloco` (SADC/CPLP) para filtros de expansão.
- **Ligações:** Unidades, Colaboradores (morada), Formações presenciais, Privacidade (transferências internacionais).

### 20.5 Gestão de configurações globais — Parâmetros gerais da plataforma

- **Função:** chaves/valores globais agrupadas (segurança, e-mail, localização, ficheiros, IA).
- **Backend:** `/administration/global-settings`; valores `sensivel` nunca são devolvidos em claro; chaves secretas (API keys) **não** ficam aqui (ficam em variáveis de ambiente/cofre).
- **Frontend:** formulário agrupado por categoria, com descrição de cada parâmetro e botão "repor defeito".
- **Regras:** validar tipo e intervalo; só Super Admin; cada alteração com antes/depois no Audit Trail.
- **Exemplos de chaves:** duração da sessão, política de palavras-passe, tamanho máximo de ficheiro, idioma padrão, fornecedor de voz da Isis.

### 20.6 Gestão de configurações por módulo — Personalização por módulo

- **Função:** cada empresa ajusta o comportamento de cada módulo e liga/desliga módulos.
- **Backend:** `/administration/module-settings/:modulo`, `/administration/module-activation`.
- **Frontend:** lista de módulos (cartões glassmorphism) com interruptor e página de definições por módulo, gerada a partir de um **catálogo de definições** (cada módulo declara as suas chaves, tipo e valor por defeito).
- **Regras:** módulos não contratados aparecem bloqueados; desativar módulo esconde menu mas **mantém os dados**.
- **Ligações:** todos os módulos; Subscrição.

### 20.7 Gestão de formulários — Formulários personalizados

- **Função:** construtor de formulários (secções, campos, validações, lógica condicional) usados em RH e LMS (onboarding, avaliações, inquéritos, pedidos internos).
- **Esquema JSON (`esquema`):**

```json
{
  "seccoes": [
    {
      "titulo": "Dados gerais",
      "campos": [
        { "chave": "motivo", "tipo": "TEXTO", "rotulo": "Motivo", "obrigatorio": true },
        { "chave": "tipo", "tipo": "LISTA", "opcoes": ["A", "B"] },
        { "chave": "detalhe", "tipo": "TEXTO_LONGO", "mostrarSe": { "campo": "tipo", "igual": "B" } }
      ]
    }
  ]
}
```

- **Backend:** `/administration/forms`, `POST /:id/publish`, `POST /:id/submissions`; validação das respostas no servidor com base no esquema.
- **Frontend:** construtor com lista de campos à esquerda, pré-visualização à direita; um componente `FormRenderer` reutilizável por outros módulos.
- **Regras:** formulário publicado é **imutável**; alterações criam nova versão; submissões antigas mantêm a versão com que foram feitas.
- **Ligações:** Recrutamento, Onboarding, Avaliações, Conformidade (formulário de reporte de incidentes).

### 20.8 Gestão de campos personalizados — Campos por organização ou módulo

- **Função:** acrescentar campos extra a entidades existentes (colaborador, curso, contrato…) sem alterar tabelas.
- **Backend:** `/administration/custom-fields`; endpoints dos outros módulos passam a aceitar/devolver `camposPersonalizados` (**campo opcional**, não obrigatório para clientes antigos).
- **Frontend:** componente `CustomFieldsSection` que se acrescenta aos formulários existentes sem os reescrever; configuração em lista com ordem.
- **Regras:** `chave` imutável depois de criada; mudar o tipo só se não houver valores; campos `sensivel` mascarados no Audit Trail e incluídos no registo de privacidade; limite por entidade (ex.: 30).
- **Ligações:** Colaboradores, Contratos, LMS, Privacidade (módulo 17), Importação/Exportação.

### 20.9 Gestão de modelos — Documentos, e-mails e certificados

- **Função:** modelos com variáveis `{{colaborador.nome}}`, `{{empresa.nome}}`, `{{curso.titulo}}`, por idioma, com versões e catálogo global INNOVA que a empresa pode copiar e personalizar.
- **Backend:** `/administration/templates`, `POST /:id/preview` (renderiza com dados de exemplo), `POST /:id/versions`.
- **Frontend:** editor com lista de variáveis disponíveis, pré-visualização, seletor de idioma, histórico de versões.
- **Regras:** só variáveis da lista permitida (evita expor dados indevidos); HTML sanitizado; modelo global não é editável pela empresa (só "duplicar"); certificado exporta PDF com QR de verificação (reutilizar o mecanismo do `work-declaration`).
- **Ligações:** LMS (certificados), Declarações de trabalho, Notificações (e-mails), Contratos.

### 20.10 Gestão de importação e exportação — Dados

- **Função:** importar CSV/XLSX (colaboradores, departamentos, cursos, inscrições) e exportar dados da empresa.
- **Fluxo de importação:** 1) descarregar modelo de ficheiro → 2) carregar → 3) mapear colunas → 4) **validação (pré-visualização sem gravar)** → 5) confirmar → 6) processar em segundo plano → 7) relatório de erros descarregável.
- **Backend:** `/administration/data-transfer/jobs`; processamento assíncrono; limite de linhas e tamanho; modo "só validar".
- **Frontend:** assistente em passos (stepper) com tabela de erros por linha.
- **Regras:** nunca sobrescrever dados existentes sem escolha explícita (ignorar / atualizar / criar novo); transação por lote; chave de deduplicação (ex.: email/BI); exportações de dados pessoais exigem permissão específica e ficam no Audit Trail; ficheiros temporários eliminados após X dias (ligação a Retenção, módulo 17.9).
- **Ligações:** Colaboradores, LMS, Campos personalizados, Conformidade, Integrações (19.12).

### 20.11 Gestão de versões — Controlo de versões e atualizações

- **Função:** registo de versões da plataforma, notas de lançamento por idioma, janelas de manutenção, versão mínima da app móvel, *feature flags* e lançamento gradual.
- **Backend:** `/administration/releases`, `/administration/feature-flags`; endpoint público `GET /app/version-check` para a app móvel.
- **Frontend:** lista de versões, formulário de notas de lançamento, interruptores de *feature flags* por empresa.
- **Regras:** versionamento semântico; marcar versão como revertida sem apagar; aviso aos utilizadores antes de manutenção programada.
- **Ligações:** Notificações, App móvel, CI/CD (GitHub Actions), Dashboard Super Admin.

### 20.12 Monitorização da plataforma — Serviços, erros e desempenho

- **Função:** estado dos serviços (API, base de dados, armazenamento, e-mail, IA/Isis), registo de erros, latências, utilização por empresa.
- **Backend:** `GET /health` (usar `@nestjs/terminus`), job periódico que grava `ServiceHealthCheck`, filtro global de exceções que grava `PlatformErrorLog` (**opt-in**, sem alterar controllers existentes).
- **Frontend:** painel com semáforos (OK/Degradado/Fora), gráfico de latência, lista de erros recentes com filtros, indicadores por empresa.
- **Regras:** nunca registar palavras-passe, tokens ou dados sensíveis nos erros; retenção curta dos logs (ex.: 30–90 dias); alertas por e-mail/Slack para estado "Fora".
- **Ferramentas opcionais:** Sentry (erros), UptimeRobot/Better Stack (disponibilidade). O módulo mostra estes dados, não substitui estas ferramentas.
- **Ligações:** Versões (20.11), Notificações, Integrações (estado dos conectores, módulo 19).

---

## 8. Frontend (Next.js App Router + TypeScript)

### 8.1 Estrutura

```
src/app/<grupo-existente>/administracao/
├── page.tsx
├── layout.tsx                 (abas, se o padrão existente usar)
├── empresas/page.tsx
├── departamentos/page.tsx
├── unidades/page.tsx
├── localizacoes/page.tsx
├── configuracoes-globais/page.tsx
├── configuracoes-modulos/page.tsx
├── formularios/page.tsx
├── campos-personalizados/page.tsx
├── modelos/page.tsx
├── importacao-exportacao/page.tsx
├── versoes/page.tsx
└── monitorizacao/page.tsx

src/components/administracao/   (componentes do módulo)
src/types/administracao.ts
src/services/administracao.ts   (⚠️ CONFIRMAR onde ficam os serviços atuais)
```

Componentes **partilhados** que outros módulos poderão reutilizar (criar em `src/components/shared/` ou onde já estiverem os partilhados):

- `FormRenderer` (20.7)
- `CustomFieldsSection` (20.8)
- `LocationSelect` (país → província → cidade) (20.4)
- `OrgUnitSelect` e `DepartmentSelect` (20.2/20.3)

### 8.2 Regras de UI

1. Reutilizar `Sidebar`, `Header`, `StatCard`, `Badge` e restantes componentes.
2. Abas e cartões com o **mesmo glassmorphism** do `dashboard/page.tsx`.
3. Estados de loading/vazio/erro iguais aos das outras páginas.
4. TypeScript estrito, sem `any`.
5. Textos via i18n (PT/EN/FR).
6. Responsivo e compatível com a app móvel.
7. Confirmação (modal) antes de ações destrutivas ou de impacto global.

### 8.3 Menu lateral

Um único item novo: "Administração" → `/administracao`, visível com permissão `admin.view`. Itens Super Admin ficam escondidos para os restantes.

---

## 9. Permissões (RBAC)

Acrescentar às roles existentes (sem alterar as atuais):

| Permissão | Descrição |
|---|---|
| `admin.view` | Ver o módulo |
| `admin.company.manage` | Editar a própria empresa |
| `admin.structure.manage` | Departamentos, unidades, localizações |
| `admin.settings.manage` | Configurações por módulo |
| `admin.forms.manage` | Formulários e campos personalizados |
| `admin.templates.manage` | Modelos |
| `admin.data.import` / `admin.data.export` | Importar / exportar |
| `platform.settings.manage` | Configurações globais (Super Admin) |
| `platform.releases.manage` | Versões e *feature flags* (Super Admin) |
| `platform.monitoring.view` | Monitorização (Super Admin) |

---

## 10. Segurança

- Super Admin com autenticação reforçada (2FA, se já existir) e sessão curta.
- Isolamento estrito entre empresas: testes automáticos a tentar ler dados de outra empresa.
- Importação: validar tipo/tamanho do ficheiro, proteger contra injeção de fórmulas em CSV/XLSX (prefixos `=`, `+`, `-`, `@`).
- Modelos: sanitizar HTML (sem `<script>`).
- Segredos (chaves de API, SMTP, voz) só em variáveis de ambiente/cofre; nunca em `PlatformSetting` em claro.

---

## 11. Plano de implementação (por fases)

| Fase | Entregas |
|---|---|
| **0** | Verificação e ajuste de nomes |
| **1** | Migração aditiva, `AdministrationModule`, permissões, menu, painel `/administracao` |
| **2** | 20.1 Empresas + 20.2 Departamentos + 20.3 Unidades + 20.4 Localizações (com *seed* de Angola) |
| **3** | 20.5 Configurações globais + 20.6 por módulo + `SettingsService` |
| **4** | 20.8 Campos personalizados + 20.7 Formulários (`FormRenderer`) |
| **5** | 20.9 Modelos (migrar gradualmente certificados e e-mails atuais) |
| **6** | 20.10 Importação/Exportação |
| **7** | 20.11 Versões + 20.12 Monitorização |
| **8** | Integração com dashboards, testes de isolamento entre empresas e revisão final |

---

## 12. Checklist de aceitação

- [ ] Nada existente foi renomeado, movido ou removido
- [ ] Migração só aditiva; campos novos em modelos antigos são opcionais
- [ ] Empresas antigas funcionam sem configurar nada (valores por defeito iguais ao comportamento atual)
- [ ] Isolamento por `empresaId` testado
- [ ] Super Admin e Admin da empresa com permissões separadas
- [ ] Todas as escritas no Audit Trail
- [ ] UI só com componentes existentes e glassmorphism
- [ ] PT/EN/FR
- [ ] Importação com validação prévia e relatório de erros
- [ ] Logs de erro sem dados sensíveis
- [ ] Testado em web e mobile

---

## 13. Próximos passos

1. Fazer a Fase 0 e colar os ficheiros indicados na secção 2.
2. Eu ajusto este documento aos nomes reais e gero a Fase 1 (só os trechos a alterar nos ficheiros existentes + ficheiros novos completos).
