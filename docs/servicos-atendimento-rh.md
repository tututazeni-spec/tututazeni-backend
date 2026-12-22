# Módulo: Serviços e Atendimento de RH (HR Service Management) — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (legislação, proteção de dados, moeda, fuso e feriados configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Módulo de Serviços e Atendimento de RH da plataforma HCM INNOVA: o **ponto único de atendimento** entre colaboradores e RH. Cobre helpdesk, tickets, catálogo de serviços, pedidos de documentos, base de conhecimento, SLA, escalonamento e avaliação do atendimento. **Liga-se aos módulos já existentes**, não cria sistemas paralelos: onde já existe um motor (Processos, Automação, Biblioteca, Certificados, Evaluation/Surveys, IA Tutor), reutiliza-se.

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` apenas onde for estritamente necessário.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` local ao módulo (badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação).
- **Gráficos:** SVG no padrão do dashboard escuro/claro já aplicado à plataforma.
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar (importante)
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings e, sobretudo: **Users, Organization, Processos, Automação, Biblioteca, módulo de Certificados/Documentos, IA Tutor (Ísis/Gemini), Evaluation/Surveys, Onboarding, Payroll, Assiduidade, Relações Laborais, Saúde e Segurança, Dashboard RH, notificações existentes**.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes e convenções. Se algo existente tiver de ser alterado ou generalizado (ver 1.5), **parar e perguntar** antes de mexer.
3. **Propor primeiro:** schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito). **Cálculo de SLA em horário útil** usando o calendário de trabalho e feriados do tenant (configuráveis), nunca com datas locais soltas.
6. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
7. **Dados pessoais e confidenciais:** tickets podem conter dados sensíveis (saúde, salário, disciplinar). Visibilidade por ticket, auditoria e categorias confidenciais (ver secção 3).
8. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/hr-service/
  hr-service.module.ts
  helpdesk/  tickets/  service-catalog/  requests/  knowledge-base/
  sla/  escalation/  satisfaction/  settings/
frontend/app/(dashboard)/hr-service/page.tsx
frontend/components/hr-service/
  helpdesk/ tickets/ catalog/ requests/ knowledge/ sla/ escalation/ satisfaction/
```

---

## 1. Visão geral do módulo

Página única `hr-service/page.tsx` com **8 abas principais**. A visão do **colaborador** (autosserviço) é simples e orientada a "preciso de ajuda"; a visão do **agente de RH** é operacional (fila, SLA, resolução).

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 13.1 | Helpdesk de RH | Atendimento centralizado aos colaboradores |
| 13.2 | Gestão de tickets | Abertura, atribuição e resolução de solicitações |
| 13.3 | Catálogo de serviços | Catálogo de serviços disponibilizados pelo RH |
| 13.4 | Gestão de solicitações | Pedidos de declarações, comprovativos e outros documentos |
| 13.5 | Base de conhecimento | Artigos, manuais e respostas frequentes |
| 13.6 | SLA de atendimento | Prazos e níveis de serviço |
| 13.7 | Escalonamento | Encaminhamento automático de solicitações |
| 13.8 | Avaliação do atendimento | Satisfação dos colaboradores com os serviços de RH |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH (gestor do serviço) | Configuração (categorias, SLA, catálogo, regras), todas as filas, relatórios |
| Agente de RH | Atender tickets e pedidos das filas/equipas a que pertence; usar base de conhecimento |
| Especialista / Nível 2 | Tickets escalados da sua especialidade (folha, benefícios, jurídico, saúde, etc.) |
| Gestor / chefia | Abrir pedidos em nome da equipa; ver pedidos da equipa (sem conteúdo confidencial); aprovar pedidos que exijam aprovação de chefia |
| Colaborador | Abrir e acompanhar os seus tickets e pedidos, consultar a base de conhecimento, avaliar o atendimento |
| Aprovador (finanças/direção) | Aprovar pedidos conforme fluxo |
| Auditor | Leitura e logs |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`HrServiceSettings`, `HrServiceTeam`, `HrServiceTeamMember`, `HrCategory`, `HrSubcategory`, `Ticket`, `TicketMessage`, `TicketAttachment`, `TicketAssignment`, `TicketStatusHistory`, `TicketLink` (tickets relacionados), `ServiceCatalogItem`, `ServiceCatalogForm`, `ServiceRequest`, `ServiceRequestApproval`, `DocumentRequest`, `DocumentTemplateLink`, `KnowledgeArticle`, `KnowledgeArticleVersion`, `KnowledgeFeedback`, `SlaPolicy`, `SlaTarget`, `SlaClock`, `BusinessCalendar`, `EscalationRule`, `EscalationEvent`, `RoutingRule`, `SatisfactionSurvey`, `SatisfactionResponse`, `HrServiceAuditLog`.

### 1.3 Conceito-chave: ticket vs. pedido
- **Ticket** (13.2): pergunta, problema ou dúvida ("não percebo o meu recibo", "erro no meu ponto"). Fluxo livre de conversa até resolver.
- **Pedido de serviço** (13.3/13.4): algo **definido no catálogo**, com formulário, aprovações e entrega previsível ("declaração de vínculo laboral", "comprovativo de rendimentos"). Fluxo estruturado.
- Ambos partilham a mesma infraestrutura (fila, atribuição, SLA, escalonamento, avaliação). Um ticket pode ser convertido em pedido e vice-versa. Se for mais simples, modelar um único `Ticket` com `type` (`QUESTION` | `INCIDENT` | `SERVICE_REQUEST`), **a decidir na proposta de schema**.

### 1.4 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Users / Organization** | Solicitante, gestor, departamento, local; atribuição por equipa/área |
| **Processos** | Fluxos de aprovação de pedidos do catálogo (reutilizar o motor, se existir) |
| **Automação** | Notificações, lembretes de SLA, regras de roteamento e escalonamento, tarefas agendadas |
| **Biblioteca** | Fonte dos artigos e manuais da base de conhecimento (13.5): reutilizar, não duplicar |
| **Certificados / Documentos** | Geração de declarações e comprovativos (13.4) com **templates, assinatura eletrónica e verificação** já existentes no módulo de certificados |
| **IA Tutor (Ísis) / Gemini Flash** | Primeiro nível de atendimento: responder com base nos artigos publicados, **desviar** dúvidas simples e criar ticket quando não resolver (ver 1.6) |
| **Evaluation / Surveys** | Inquéritos de satisfação (13.8): reutilizar o motor de surveys já usado no Onboarding/Evaluation, se existir |
| **Payroll** | Pedidos sobre recibos de vencimento, declarações de rendimentos, adiantamentos (a execução fica no Payroll; aqui apenas o pedido e o acompanhamento) |
| **Assiduidade (8.x)** | Pedidos de correção de ponto, justificação de faltas: **redirecionar** para o fluxo existente em vez de duplicar |
| **Relações Laborais (11.x)** | Reclamações e denúncias **não** seguem o helpdesk; ver 1.5 |
| **Saúde e Segurança (10.x)** | Pedidos de marcação de exame, reporte de incidentes: encaminhar para os módulos próprios |
| **Onboarding** | Tickets/pedidos típicos de novos colaboradores (acessos, documentos) |
| **Notificações / WhatsApp (planeado, one-way)** | Avisos de estado de ticket/pedido; no WhatsApp apenas notificações sem conteúdo sensível |
| **Dashboard RH** | Novo painel "Atendimento de RH" com os KPIs de 13.6 e 13.8, no padrão dos painéis existentes |
| **Settings** | Horário de atendimento, calendário útil, parâmetros do módulo |

### 1.5 Fronteiras e decisões a confirmar (o Claude Code deve perguntar antes de alterar o que existe)
1. **Reclamações, denúncias e assédio:** não são tickets comuns. O formulário de abertura deve **detetar categorias sensíveis** e **redirecionar para o canal confidencial 11.4**, nunca guardar esse conteúdo no helpdesk.
2. **Pedidos que já têm fluxo próprio** (férias, correção de ponto, exames, formação, alterações de dados pessoais): o catálogo pode listá-los como **atalhos** que levam ao módulo correto, sem duplicar a lógica.
3. **Base de conhecimento vs. Biblioteca:** se a Biblioteca já guardar conteúdos, a 13.5 é uma **vista/coleção** (com categorias, pesquisa e feedback) sobre esse acervo, em vez de um repositório novo. Propor a opção mais simples e perguntar.
4. **Motor de aprovações:** usar Processos se existir; só criar aprovações próprias se não houver alternativa.
5. **Surveys:** reutilizar o motor existente em vez de criar um novo.

### 1.6 IA como primeiro nível (opcional, desativável por tenant)
- A Ísis/Gemini responde **só com base em artigos publicados** (13.5) e políticas públicas internas, indicando a fonte.
- **Nunca** acede a dados individuais do colaborador (salário, saúde, processos) para responder.
- Se a confiança for baixa ou o utilizador pedir, **cria ticket** com o histórico da conversa anexado (com consentimento do utilizador).
- Regista deflexão (resolvido sem ticket) para medir eficácia.

---

## 2. Abas

### 13.1 Helpdesk de RH
**Objetivo:** atendimento centralizado aos colaboradores.

**Visão do colaborador (autosserviço):**
- Ecrã inicial: pesquisa ("como posso ajudar?") com sugestões da base de conhecimento enquanto escreve
- Atalhos para os serviços mais pedidos (do catálogo, 13.3)
- **Chat de apoio** (IA primeiro nível, se ativo) com opção "falar com RH"
- "Os meus tickets e pedidos" com estado e SLA estimado
- Canais de contacto e **horário de atendimento** (configurável)

**Visão do agente (consola de atendimento):**
- Fila unificada com filtros em pílula: Todos · Meus · Sem atribuição · Em risco de SLA · Escalados · Aguardam resposta
- Painel lateral do solicitante (contexto **mínimo necessário**: nome, cargo, departamento, gestor; dados sensíveis só se o perfil e o tipo de ticket o permitirem)
- Respostas rápidas (macros/modelos), notas internas, ações em massa
- Abertura em nome de outro colaborador (por RH/gestor)

**Canais de entrada (configuráveis):** formulário na plataforma, chat, e-mail dedicado (inbound, se viável), e atendimento presencial/telefone registado pelo agente. WhatsApp bidirecional **fora do âmbito**; apenas notificações one-way.

**KPIs:** tickets abertos, tempo médio de primeira resposta, resolvidos hoje, taxa de deflexão (se IA ativa).

---

### 13.2 Gestão de tickets
**Objetivo:** abertura, atribuição e resolução de solicitações.

**Ciclo de vida:** Novo → Atribuído → Em curso → Aguarda colaborador → Aguarda terceiros → Resolvido → Fechado (e Reaberto). Estados e transições configuráveis; cada mudança regista data, autor e motivo (`TicketStatusHistory`).

**Abertura:** categoria/subcategoria (configuráveis), assunto, descrição, prioridade (sugerida pelo sistema e editável), anexos (validação de tipo e tamanho), colaborador afetado, canal.

**Atribuição:**
- **Regras de roteamento** (`RoutingRule`): por categoria, departamento, local, idioma ou tipo, para a equipa/agente certo
- Distribuição: manual, round-robin ou por carga de trabalho
- Reatribuição e transferência entre equipas, com nota de passagem

**Resolução:**
- Conversa com o colaborador (mensagens públicas) e **notas internas** (invisíveis ao colaborador)
- Campos de resolução: causa, solução aplicada, artigo da base de conhecimento utilizado ou **criado a partir do ticket**
- **Confirmação do colaborador** (resolvido? sim/não) com reabertura automática se negar; fecho automático após N dias sem resposta (configurável)
- Ligação entre tickets relacionados, duplicados e tickets "pai/filho"
- Fusão de duplicados

**Categorias sensíveis/confidenciais:** marcadas na configuração; o ticket fica visível **apenas** a quem tem acesso explícito; sem pré-visualização em notificações.

**Histórico e auditoria:** linha do tempo completa, não editável.

**KPIs:** tickets por estado, por categoria, tempo médio de resolução, taxa de reabertura, backlog, tickets por agente.

---

### 13.3 Catálogo de serviços
**Objetivo:** catálogo de serviços disponibilizados pelo RH.

**Funcionalidades:**
- **Itens do catálogo** (`ServiceCatalogItem`): nome, descrição, categoria, público-alvo (todos, por perfil, departamento, local), **quem pode pedir**, prazo de entrega estimado (liga ao SLA), responsável/equipa, ícone, estado (ativo/inativo), versão
- **Formulário dinâmico por serviço** (`ServiceCatalogForm`): campos configuráveis (texto, lista, data, anexo, aceitação), obrigatórios/opcionais e validações, **pré-preenchimento com dados do colaborador** (só o necessário)
- **Fluxo de aprovação opcional:** gestor → RH → finanças, etc. (via Processos, se existir)
- **Tipos de itens:**
  - **Pedido estruturado** (ex.: declaração, comprovativo)
  - **Atalho** para fluxo noutro módulo (férias, correção de ponto, exame médico, inscrição em formação)
  - **Informação** (abre um artigo da base de conhecimento)
- **Organização:** por categoria, favoritos, mais pedidos, pesquisa
- **Catálogo exemplo (seed editável):** declaração de vínculo laboral, declaração para efeitos bancários, comprovativo de rendimentos, 2.ª via de recibo, atualização de dados pessoais/bancários, pedido de cartão/credencial, pedido de equipamento de trabalho, pedido de acesso, pedido de certificado de formação, esclarecimento sobre benefícios
- Estatísticas de utilização por item e feedback

**Regra:** o RH gere o catálogo sem código (interface de administração); alterações geram nova versão.

**KPIs:** itens ativos, pedidos por item, itens mais pedidos, tempo médio de entrega por serviço.

---

### 13.4 Gestão de solicitações
**Objetivo:** pedidos de declarações, comprovativos e outros documentos.

**Funcionalidades:**
- **Pedido de documento** (`DocumentRequest`): tipo (declaração de vínculo, rendimentos, tempo de serviço, funções, outras), finalidade (banco, embaixada, tribunal, outros), idioma, destinatário, urgência, nº de vias
- **Geração com templates:** reutilizar o **módulo de Certificados/Documentos** (templates navy/dourado, variáveis, assinatura eletrónica padronizada, QR/ligação de verificação); **não criar gerador novo**
- **Dados automáticos** vindos de Users, Payroll e Organization (nome, cargo, data de admissão, salário **apenas se o tipo de documento o exigir e o perfil o permitir**)
- **Fluxo:** pedido → validação (RH) → aprovação, se aplicável → geração → revisão → assinatura → entrega (download seguro na plataforma e/ou e-mail com ligação) → fecho
- **Entrega segura:** ligação com validade, registo de descarga, **não anexar PDFs com dados sensíveis a e-mails** (enviar ligação, alinhado com o padrão já adotado nos certificados)
- **Verificação do documento:** ligação/QR público para terceiros confirmarem a autenticidade, mostrando apenas o mínimo
- **Outros pedidos:** alteração de dados cadastrais (com anexos e aprovação), pedido de reembolso/adiantamento (apenas o pedido; execução em Payroll), pedido de 2.ª via, pedido de acesso ou equipamento
- Histórico de documentos emitidos por colaborador; limites e regras (ex.: nº máximo de pedidos por período, configurável)
- Vista do agente: fila por tipo, ações em massa para emissão repetitiva

**Regras:** nenhum documento é emitido sem registo (quem pediu, quem aprovou, quem assinou, quando); salários e dados sensíveis só em tipos de documento que o exijam e com aprovação configurável.

**KPIs:** pedidos de documentos no mês, tempo médio de emissão, pedidos por tipo, documentos pendentes de assinatura.

---

### 13.5 Base de conhecimento
**Objetivo:** artigos, manuais e respostas frequentes.

**Funcionalidades:**
- **Artigos** (`KnowledgeArticle` com versões): título, corpo (editor rico), categoria, etiquetas, público-alvo (todos, gestores, por perfil/local), idioma, anexos, artigos relacionados
- **Ciclo de vida:** rascunho → revisão → publicado → arquivado; responsável pela revisão e **data de revisão** com alertas
- **Tipos:** FAQ, guia passo a passo, manual, política resumida, modelo de documento
- **Pesquisa** com sugestões e destaque; categorias navegáveis; mais lidos e recentes
- **Feedback** (`KnowledgeFeedback`): "isto ajudou?" (sim/não + comentário); artigos com muitos "não" sinalizados para revisão
- **Ligação ao atendimento:** o agente sugere artigos no ticket; **criar artigo a partir de um ticket resolvido**; sugestões automáticas ao colaborador ao escrever o assunto
- **Reutilização da Biblioteca:** ver 1.5 (vista sobre o acervo existente em vez de repositório novo, se possível)
- **Alimentação da IA (1.6):** apenas artigos publicados e de público adequado
- Estatísticas: visualizações, pesquisas sem resultado (lacunas de conteúdo), eficácia

**KPIs:** artigos publicados, artigos a rever, taxa de utilidade, pesquisas sem resposta, tickets evitados por artigo.

---

### 13.6 SLA de atendimento
**Objetivo:** prazos e níveis de serviço.

**Funcionalidades:**
- **Políticas de SLA** (`SlaPolicy`): por categoria, prioridade, tipo de serviço, equipa ou público-alvo
- **Metas** (`SlaTarget`): **tempo de primeira resposta** e **tempo de resolução**, em horas úteis ou corridas (configurável)
- **Calendário útil** (`BusinessCalendar`): horário de atendimento, dias úteis, feriados (calendário do tenant, **sem feriados fixos no código**), fusos
- **Relógio de SLA** (`SlaClock`): inicia na abertura; **pausa** nos estados "Aguarda colaborador" e "Aguarda terceiros" (configurável); retoma e recalcula; regista pausas
- **Estados de SLA:** No prazo · Em risco (limiar configurável, ex.: 80%) · Violado
- **Alertas:** aos agentes e responsáveis antes de violar; notificação ao gestor do serviço ao violar
- **Painéis:** cumprimento de SLA por equipa, agente, categoria e período; tendência; tickets em risco agora
- **Relatórios** exportáveis (PDF/CSV/Excel) e **revisão mensal** de SLA
- Prazos diferentes por prioridade (ex.: Crítica, Alta, Média, Baixa: **valores definidos pelo tenant**)

**Regra:** SLA é uma **medida de serviço**, não de avaliação individual punitiva; relatórios por agente servem apoio e carga de trabalho.

**KPIs:** % de cumprimento de SLA (resposta e resolução), tickets em risco, violações no período, tempo médio de primeira resposta.

---

### 13.7 Escalonamento
**Objetivo:** encaminhamento automático de solicitações.

**Funcionalidades:**
- **Regras de escalonamento** (`EscalationRule`), configuráveis sem código, com condição → ação:
  - **Por SLA:** ao atingir X% do prazo ou ao violar → notificar, reatribuir, subir de nível
  - **Por inatividade:** sem resposta do agente em N horas
  - **Por prioridade/categoria:** casos críticos vão diretamente ao responsável/nível 2
  - **Por palavras-chave ou categoria sensível:** encaminhar para equipa especializada (ex.: processamento salarial, jurídico, saúde ocupacional)
  - **Por reabertura repetida** ou **avaliação negativa**
  - **Por VIP/direção** (se configurado)
- **Níveis de atendimento:** N1 (agentes de RH) → N2 (especialistas) → N3 (responsável do serviço / direção)
- **Ações possíveis:** reatribuir a equipa/agente, subir prioridade, notificar chefia, abrir tarefa, adicionar aprovador, criar ticket filho para outra área
- **Roteamento inicial** (`RoutingRule`): atribuição automática à equipa certa na criação (ver 13.2)
- **Cobertura de ausências:** se o agente estiver ausente (ligação a Assiduidade/ausências, se existir), reatribuir automaticamente à equipa
- **Registo** (`EscalationEvent`): cada escalonamento fica auditado com regra, motivo e destino
- **Testes de regras:** modo de simulação para ver o efeito de uma regra antes de a ativar
- **Proteção contra ciclos:** limite de escalonamentos por ticket

**Regra:** escalonamento **encaminha e alerta**; não decide a resolução. Tickets confidenciais escalam apenas para pessoas com acesso permitido.

**KPIs:** tickets escalados, taxa de escalonamento por categoria, tempo até escalonamento, escalonamentos evitáveis.

---

### 13.8 Avaliação do atendimento
**Objetivo:** satisfação dos colaboradores com os serviços de RH.

**Funcionalidades:**
- **Inquérito curto automático** (`SatisfactionSurvey`) ao fechar um ticket/pedido: nota (1–5 ou escala configurável), pergunta opcional "o problema foi resolvido?", comentário livre
- **Métricas:** CSAT (satisfação), CES (esforço, se ativado), NPS interno (opcional) e **taxa de resolução à primeira**
- **Inquéritos periódicos** mais amplos sobre os serviços de RH (reutilizar o motor de surveys existente)
- **Ações sobre feedback negativo:** alerta ao responsável, possibilidade de **reabrir** o ticket ou contactar o colaborador (**com consentimento**: o inquérito pode ser identificado ou anónimo, conforme configuração)
- **Painéis:** satisfação por categoria, equipa, serviço do catálogo e período; evolução; nuvem de temas dos comentários (agregado)
- **Ligação com melhoria contínua:** serviços e artigos com pior avaliação sugeridos para revisão (13.3, 13.5)
- **Privacidade:** resultados individuais por agente só visíveis ao responsável do serviço; relatórios agregados com **número mínimo de respostas** para evitar identificação indireta
- Exportação

**Regra:** a avaliação serve para melhorar o serviço, **não** como punição automática de agentes.

**KPIs:** CSAT médio, taxa de resposta ao inquérito, resolução à primeira, serviços/artigos abaixo da meta.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** minimização (só os dados necessários para atender), finalidade clara, retenção configurável por tipo de ticket, direito de acesso/retificação, registo de quem consultou. Tickets podem conter dados sensíveis (saúde, salário, disciplinar): **categorias confidenciais** com acesso explícito e sem pré-visualizações em notificações.
- **Auditoria:** log de criação, leitura de tickets confidenciais, mudança de estado/atribuição, escalonamentos, emissão de documentos e alterações de configuração.
- **Notificações:** via Automação; conteúdo genérico ("o seu pedido mudou de estado"), nunca com dados sensíveis; opção de e-mail/na app; WhatsApp apenas one-way e genérico.
- **Anexos:** validação de tipo e tamanho; mesmo mecanismo de armazenamento já usado na plataforma; URLs temporárias.
- **IA:** sem acesso a dados individuais para responder; registo de auditoria; desativável por tenant; sem envio de dados pessoais identificáveis a APIs externas.
- **Desempenho:** paginação no servidor, índices em `tenantId`, `status`, `assigneeId`, `dueAt`, `categoryId`; jobs agendados (SLA, fecho automático, escalonamento) com idempotência.
- **Mobile:** abertura de tickets, catálogo, "os meus pedidos" e base de conhecimento otimizados para telemóvel; consola do agente utilizável em tablet.
- **Acessibilidade:** formulários claros, navegação por teclado, mensagens de erro compreensíveis.
- **Multilingue (preparado):** textos externalizados; idioma principal português europeu.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório, proposta de schema Prisma, módulo base, permissões, auditoria, configuração (`HrServiceSettings`, categorias, calendário útil) |
| 2 | 13.2 Gestão de tickets (núcleo: ciclo de vida, atribuição, conversa, anexos) |
| 3 | 13.1 Helpdesk de RH (consola do agente e visão do colaborador) |
| 4 | 13.6 SLA de atendimento (políticas, relógio, calendário útil, alertas) |
| 5 | 13.7 Escalonamento (regras, níveis, roteamento inicial) |
| 6 | 13.3 Catálogo de serviços (itens, formulários dinâmicos, aprovações) |
| 7 | 13.4 Gestão de solicitações (pedidos de documentos com integração ao módulo de Certificados) |
| 8 | 13.5 Base de conhecimento (sobre a Biblioteca, feedback, ligação ao ticket) |
| 9 | 13.8 Avaliação do atendimento (inquéritos, CSAT, painéis) |
| 10 | IA de primeiro nível (opcional), painel no Dashboard RH, integrações finais (Payroll, Assiduidade, Notificações), testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 8 abas existem, com estilo de cartão e filtros em pílula
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação
- [ ] Fluxo completo funciona: pedido do colaborador → roteamento → atendimento → SLA → resolução → avaliação
- [ ] Pedidos de documentos reutilizam o módulo de Certificados/Documentos (templates, assinatura, verificação), sem gerador paralelo
- [ ] Atalhos do catálogo levam aos fluxos já existentes (férias, ponto, exames, formação) sem duplicar lógica
- [ ] Reclamações, denúncias e assédio são redirecionados para o canal 11.4 e não ficam no helpdesk
- [ ] SLA calculado em horário útil com calendário e feriados configuráveis; pausas nos estados de espera
- [ ] Escalonamento automático configurável, auditado, com proteção contra ciclos
- [ ] Tickets confidenciais com acesso explícito; notificações sem conteúdo sensível; documentos entregues por ligação, não por anexo
- [ ] IA de primeiro nível (se ativa) usa apenas artigos publicados e nunca dados individuais
- [ ] Inquéritos de satisfação com agregação mínima e sem punição automática
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; sem valores legais ou prazos fixos no código

---

## 6. Primeiro comando para o Claude Code

> Lê `servicos-atendimento-rh.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: Users, Organization, Processos, Automação, Biblioteca, Certificados/Documentos, IA Tutor (Ísis/Gemini), Evaluation/Surveys, Onboarding, Payroll, Assiduidade, Relações Laborais, Saúde e Segurança, notificações, Settings, Dashboard RH e `lib/roles.ts`. Propõe o schema Prisma (incluindo a decisão entre `Ticket` único com `type` ou modelos separados), a estrutura de módulos, o modelo de visibilidade por ticket e o mapa de integrações (fase 1) **antes de escrever código**, e lista qualquer alteração necessária em código existente. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
