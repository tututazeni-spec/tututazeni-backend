# Módulo: Relações Laborais e Gestão Disciplinar — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (legislação laboral, proteção de dados, moeda e fuso configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Módulo de Relações Laborais e Gestão Disciplinar da plataforma HCM INNOVA. Cobre o acompanhamento da relação empresa–colaborador, processos disciplinares, ocorrências, reclamações e denúncias confidenciais, conflitos, matérias sindicais, processos jurídicos laborais e políticas internas. **Liga-se aos módulos já existentes**, não cria sistemas paralelos.

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` apenas onde for estritamente necessário.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` local ao módulo (badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação).
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar (importante)
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings, consentimentos (Lei n.º 22/11), Automação, Processos, Users, Organization, Assiduidade, Payroll, Evaluation, Onboarding, Saúde e Segurança, Biblioteca, Dashboard RH.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes e convenções. Se algo existente tiver de ser alterado ou generalizado (ver 1.5 sobre políticas), **parar e perguntar** antes de mexer.
3. **Propor primeiro:** schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. Valores monetários em `Decimal` (Prisma), com serialização consistente no frontend. Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito, em Settings). **Prazos legais calculados em dias corridos ou úteis conforme configuração**, nunca com datas locais soltas.
6. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
7. **Dados altamente sensíveis** (disciplinar, denúncias, sindical, jurídico): acesso mínimo, auditoria de leitura e escrita, confidencialidade reforçada (ver secção 3).
8. **Regras legais configuráveis:** tipos de infração, catálogo de sanções, prazos do procedimento disciplinar (nota de culpa, resposta, decisão, prescrição), prazos de recurso, entidades e tipos de processo ficam em configuração por tenant, para serem validados contra a Lei Geral do Trabalho e demais legislação angolana em vigor. Não fixar números, artigos nem sanções no código.
9. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/labour-relations/
  labour-relations.module.ts
  relations/  disciplinary/  occurrences/  complaints/  conflicts/
  union/  legal-cases/  internal-policies/  settings/
frontend/app/(dashboard)/labour-relations/page.tsx
frontend/components/labour-relations/
  relations/ disciplinary/ occurrences/ complaints/ conflicts/
  union/ legal-cases/ internal-policies/
```

---

## 1. Visão geral do módulo

Página única `labour-relations/page.tsx` com **8 abas principais**.

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 11.1 | Gestão de relações laborais | Acompanhamento das relações entre empresa e colaboradores |
| 11.2 | Processos disciplinares | Abertura, instrução e acompanhamento de processos |
| 11.3 | Gestão de ocorrências | Registo de incidentes e situações laborais |
| 11.4 | Reclamações e denúncias | Receção e tratamento confidencial de ocorrências |
| 11.5 | Gestão de conflitos | Registo e acompanhamento de conflitos internos |
| 11.6 | Gestão sindical | Relações e matérias sindicais, quando aplicável |
| 11.7 | Processos jurídicos laborais | Registo e acompanhamento de processos |
| 11.8 | Gestão de políticas internas | Regulamentos, normas e procedimentos da organização |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH | Configuração, visão geral, relações laborais, ocorrências, conflitos, políticas |
| Responsável de relações laborais / disciplinar | Processos disciplinares, instrução, decisões propostas, ocorrências, conflitos |
| Instrutor do processo | Apenas os processos que lhe foram atribuídos |
| Gestor / chefia | Reportar ocorrências e pedir abertura de processo; ver apenas o que diz respeito à sua equipa e o estritamente necessário |
| Colaborador | Ver os seus próprios processos e notificações, responder a notas de culpa, apresentar reclamações/denúncias, aceitar políticas |
| Gestor de canal de denúncias (restrito) | Receber e tratar denúncias; acesso separado e auditado |
| Jurídico | Processos jurídicos, pareceres e documentos legais |
| Representante sindical (opcional) | Acesso limitado ao que a lei e a política interna previrem |
| Direção | Decisões finais e dashboards agregados |
| Auditor | Leitura e logs |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`LrSettings`, `EmploymentRelationRecord`, `RelationNote`, `DisciplinaryCase`, `DisciplinaryCharge` (nota de culpa), `DisciplinaryResponse`, `DisciplinaryEvidence`, `DisciplinaryHearing`, `DisciplinaryDecision`, `DisciplinarySanction`, `DisciplinaryAppeal`, `DisciplinaryDeadline`, `Occurrence`, `OccurrenceParticipant`, `OccurrenceFollowUp`, `Complaint`, `ComplaintAnonymousToken`, `ComplaintInvestigation`, `ComplaintOutcome`, `Conflict`, `ConflictParty`, `ConflictAction`, `UnionEntity`, `UnionRepresentative`, `UnionMatter`, `UnionMeeting`, `LegalCase`, `LegalCaseHearing`, `LegalCaseDocument`, `LegalCaseCost`, `InternalPolicy`, `InternalPolicyVersion`, `PolicyAcknowledgementLr`, `LrAuditLog`.

### 1.3 Princípios do módulo
- **Presunção de inocência e contraditório:** o colaborador visado é notificado, tem acesso ao que lhe diz respeito e prazo para se defender; o sistema **regista**, mas a **decisão é sempre humana**.
- **Confidencialidade por defeito:** cada caso tem lista de acesso explícita; ninguém vê um processo só por ter o perfil.
- **Rastreabilidade total:** cada passo, prazo, notificação e decisão fica registado e não pode ser apagado (apenas anulado com motivo).
- **Sem automatismos sancionatórios:** nenhuma sanção, desconto ou cessação é aplicada automaticamente. As integrações com Payroll e Users são **propostas** que exigem confirmação humana.

### 1.4 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Users / Organization** | Colaboradores, cargos, departamentos, hierarquia e estado do contrato |
| **Processos** | Reutilizar o motor de fluxos/aprovações existente, se aplicável |
| **Automação** | Notificações, lembretes de prazos (nota de culpa, resposta, decisão, recurso, audiências) |
| **Assiduidade (módulo 8.x)** | Faltas injustificadas podem originar uma **proposta** de ocorrência (nunca processo automático); suspensões preventivas/sanções refletem-se no calendário via `AbsenceProvider` |
| **Payroll** | Descontos ou suspensões decididos exportam para a folha apenas após confirmação humana |
| **Evaluation / Evaluation 360º / Carreira** | Contexto de desempenho e ações de melhoria; **sanções não influenciam automaticamente avaliações ou progressão** |
| **Onboarding** | Entrega e aceitação do regulamento interno e políticas na integração |
| **Saúde e Segurança (módulo 10.x)** | Ocorrências de natureza laboral distinguem-se de acidentes de trabalho (10.4); ver 1.6 |
| **Biblioteca / Documentos** | Armazenamento de anexos e versões de políticas, se já existir mecanismo |
| **Consentimentos (Lei n.º 22/11)** | Base legal e informação ao titular sobre tratamento de dados disciplinares, denúncias e sindicais |
| **Dashboard RH** | Novo painel "Relações Laborais" com KPIs agregados |
| **IA Tutor (Ísis)** | Apenas conteúdo informativo geral sobre políticas públicas; **nunca** acesso a casos, denúncias ou dados disciplinares |

### 1.5 Atenção: sobreposição com políticas de segurança (10.3)
Se o módulo Saúde e Segurança já tiver um motor de políticas (`SafetyPolicy`, versões, aceitação obrigatória), **não duplicar**. Antes de implementar a aba 11.8, o Claude Code deve propor a melhor opção (ex.: reutilizar o mesmo motor com uma categoria, ou criar um serviço partilhado de políticas) e **perguntar antes de alterar o módulo existente**.

### 1.6 Fronteira com Saúde e Segurança
- **Acidente de trabalho, quase-acidente, condição insegura** → módulo 10.4.
- **Incidente de natureza laboral/comportamental** (desrespeito, abandono de posto, violação de regras, agressão verbal, etc.) → 11.3.
- Se uma ocorrência envolver os dois âmbitos, permitir **ligação entre registos** sem duplicar dados.

---

## 2. Abas

### 11.1 Gestão de relações laborais
**Objetivo:** acompanhamento das relações entre empresa e colaboradores.

**Funcionalidades:**
- **Ficha de relação laboral por colaborador:** visão consolidada e **apenas de leitura agregada** do que já existe (contrato, cargo, antiguidade, estado) e do que este módulo regista (processos disciplinares ativos/encerrados, ocorrências, conflitos, reclamações em que é parte, processos jurídicos)
- **Linha do tempo laboral:** marcos e eventos (admissão, mudanças, advertências, ocorrências, decisões) com filtros em pílula
- **Registo de comunicações formais** com o colaborador (notificações, avisos, respostas) com data, canal e comprovativo de receção
- **Acordos e entendimentos** (ex.: acordos de cessação, ajustes de condições): registo, anexos e estado
- **Gestão de pedidos e solicitações formais** do colaborador à empresa (fora de férias/licenças que tenham módulo próprio)
- **Alertas de atenção:** colaboradores com múltiplas ocorrências no período, processos prestes a prescrever/expirar prazos
- **Pesquisa e relatórios** por departamento, tipo de matéria e período

**Regra:** a ficha mostra **apenas o que o perfil pode ver** (por caso). O gestor vê indicadores de alto nível da sua equipa, não o conteúdo de processos.

**KPIs:** casos ativos, ocorrências no mês, processos em prazo crítico, comunicações pendentes de confirmação.

---

### 11.2 Processos disciplinares
**Objetivo:** abertura, instrução e acompanhamento de processos.

**Fluxo configurável (etapas e prazos por tenant, validados contra a lei em vigor):**
1. **Participação / pedido de abertura** (origem: gestor, RH, ocorrência 11.3, denúncia 11.4)
2. **Análise preliminar** e decisão de abrir ou arquivar (com fundamentação)
3. **Suspensão preventiva** (opcional, com motivo, duração e aprovação)
4. **Instrução** (nomear instrutor, diligências, recolha de provas, depoimentos, testemunhas)
5. **Nota de culpa** (`DisciplinaryCharge`): factos, normas violadas, prazo de resposta; notificação ao colaborador com comprovativo
6. **Resposta/defesa** (`DisciplinaryResponse`) e pedido de provas; anexos
7. **Audiências/diligências** (`DisciplinaryHearing`): agenda, atas, participantes
8. **Relatório final do instrutor** e proposta de decisão
9. **Decisão** (`DisciplinaryDecision`): arquivamento ou sanção, com fundamentação
10. **Comunicação da decisão** ao colaborador e prazo de recurso/impugnação (`DisciplinaryAppeal`)
11. **Execução e encerramento**

**Catálogo configurável:** tipos de infração (leve, grave, muito grave, etc.), sanções disponíveis (advertência, repreensão, suspensão, outras conforme a lei), critérios de gravidade, reincidência e prazos de prescrição.

**Funcionalidades:**
- Contador de **prazos** com alertas (por etapa), pausa/prorrogação justificada e auditada
- Gestão de provas e anexos com cadeia de custódia (quem carregou, quando; não editável)
- Modelos de documentos (nota de culpa, notificação, ata, decisão) com variáveis e geração em PDF
- **Reincidência:** mostrar histórico relevante ao decisor (dentro do prazo legal de relevância, configurável)
- Controlo de acesso **por caso** (instrutor, decisor, jurídico, colaborador)
- **Aplicação da sanção:** gera uma **proposta** para Payroll/Assiduidade (ex.: suspensão ou desconto), exigindo confirmação humana
- Estados: Aberto · Em análise · Em instrução · Nota de culpa emitida · Em defesa · Em decisão · Decidido · Em recurso · Encerrado · Arquivado

**Segurança jurídica:** o sistema valida a sequência e os prazos configurados, mas **não substitui a análise jurídica**; permitir anexar parecer do departamento jurídico.

**KPIs:** processos ativos, por fase, prazo médio de conclusão, processos com prazo em risco, decisões por tipo de sanção, taxa de recursos.

---

### 11.3 Gestão de ocorrências
**Objetivo:** registo de incidentes e situações laborais.

**Funcionalidades:**
- **Registo rápido** (gestor, RH ou colaborador conforme política): data/hora, local, pessoas envolvidas, tipo, descrição factual, testemunhas, anexos, gravidade
- **Tipos configuráveis:** incumprimento de regras, comportamento inadequado, abandono de posto, conflito pontual, danos materiais, violação de política, situação laboral relevante, outros
- **Triagem:** RH classifica e decide: **só registo**, **acompanhamento**, **encaminhar para conflito (11.5)**, **encaminhar para processo disciplinar (11.2)**, **encaminhar para denúncia (11.4)** ou **encaminhar para Saúde e Segurança (10.4)** se for acidente
- **Seguimento** (`OccurrenceFollowUp`): ações, responsáveis, prazos, conversas realizadas, resultado
- Ligação entre ocorrências, conflitos e processos relacionados
- Vistas: lista, kanban por estado, por departamento/local, linha do tempo
- **Registo factual:** campo de descrição com orientação para linguagem objetiva (sem juízos de valor)

**Regras:** o colaborador envolvido é informado conforme a política e a lei; visibilidade por caso.

**KPIs:** ocorrências no mês, por tipo e departamento, tempo médio de resolução, percentagem encaminhada para processo disciplinar.

---

### 11.4 Reclamações e denúncias
**Objetivo:** receção e tratamento confidencial de ocorrências.

**Canais de entrada:**
- Formulário interno (colaborador autenticado)
- **Canal confidencial/anónimo** (formulário com identidade opcional); o anonimato real exige que **nenhum IP, dispositivo ou metadado identificador seja guardado** para submissões anónimas
- **Código de acompanhamento** (`ComplaintAnonymousToken`) para o denunciante consultar o estado e responder, sem revelar identidade
- Entrada por RH/gestor (relato recebido presencialmente), com registo da origem

**Tipos configuráveis:** reclamação laboral, assédio moral/sexual, discriminação, corrupção/fraude, violação de política, segurança, ética, outros.

**Tratamento:**
- **Gestor de canal** restrito (e suplente); **conflito de interesses:** se o visado ou a sua hierarquia for o gestor, o caso é reencaminhado automaticamente para outro responsável
- Triagem: admissibilidade, gravidade, medidas de proteção imediatas
- **Investigação** (`ComplaintInvestigation`): responsável, plano, diligências, evidências, relatório
- **Resultado** (`ComplaintOutcome`): procedente, improcedente, parcialmente procedente, inconclusivo; medidas recomendadas; encaminhamento para 11.2 ou 11.5
- **Proteção do denunciante:** registo de medidas, monitorização anti-retaliação (alertas se surgirem processos ou alterações adversas ao denunciante após a denúncia)
- Comunicação ao denunciante (receção e conclusão, sem divulgar detalhes sensíveis) em prazos configuráveis

**Confidencialidade (obrigatória):**
- Identidade do denunciante **nunca** visível, exceto a quem a lei e a política determinem, com auditoria
- Nenhuma notificação, e-mail, relatório ou exportação revela identidade ou conteúdo a quem não tem acesso ao caso
- Dashboards apenas agregados, com **número mínimo** para evitar identificação indireta

**KPIs:** denúncias recebidas, por tipo, tempo médio de tratamento, taxa de procedência, casos em prazo crítico (todos agregados).

---

### 11.5 Gestão de conflitos
**Objetivo:** registo e acompanhamento de conflitos internos.

**Funcionalidades:**
- **Registo do conflito** (`Conflict`): partes envolvidas (colaboradores, equipas), tipo (interpessoal, entre equipas, hierárquico, de funções, de recursos), descrição, gravidade, origem (ocorrência, reclamação, pedido direto)
- **Abordagem e resolução:** plano de ação, reuniões, mediação (interna ou externa), acordos alcançados, compromissos e prazos de revisão
- **Acompanhamento** (`ConflictAction`): conversas, resultados, reavaliação, reincidência
- Escalonamento: para processo disciplinar (11.2), denúncia (11.4) ou apoio psicológico/bem-estar (10.8), com **encaminhamento voluntário e confidencial**
- Mapa de **conflitos por departamento/equipa** (apenas para RH/direção), identificando padrões
- Notas privadas do mediador (acesso restrito)

**Regras:** as partes só veem o que lhes diz respeito; o registo é factual; acordos ficam arquivados e assinados digitalmente se aplicável.

**KPIs:** conflitos abertos, tempo médio de resolução, taxa de resolução por mediação, reincidência, conflitos por área.

---

### 11.6 Gestão sindical
**Objetivo:** acompanhamento de relações e matérias sindicais, **quando aplicável** (módulo ativável por tenant em `LrSettings`; se desativado, a aba fica oculta).

**Funcionalidades:**
- **Entidades sindicais** (`UnionEntity`) e **representantes** (`UnionRepresentative`): contactos, mandato, local/área, crédito de horas sindicais (se aplicável)
- **Matérias e reivindicações** (`UnionMatter`): assunto, origem, estado, responsável interno, documentos
- **Reuniões e negociações** (`UnionMeeting`): agenda, participantes, atas, decisões, compromissos
- **Acordos coletivos e regulamentos aplicáveis:** registo de documentos, vigência, âmbito e prazos de revisão
- **Comunicações formais** com entidades sindicais
- **Crédito de horas** de representantes: registo e integração com Assiduidade como ausência justificada (via `AbsenceProvider`), quando aplicável
- Calendário de reuniões e prazos

**Proteção de dados (crítico):**
- **Filiação sindical é dado sensível.** O sistema **não regista nem infere a filiação de colaboradores individuais** por defeito; apenas representantes designados (com base legal e consentimento) e matérias coletivas
- Nenhuma ação, relatório ou IA pode usar filiação ou atividade sindical para decisões sobre colaboradores (evitar discriminação)

**KPIs:** matérias abertas, reuniões no período, compromissos pendentes, prazos de revisão de acordos.

---

### 11.7 Processos jurídicos laborais
**Objetivo:** registo e acompanhamento de processos.

**Funcionalidades:**
- **Registo do processo** (`LegalCase`): número, tribunal/instância (ou entidade administrativa/arbitragem), tipo (impugnação de despedimento, créditos laborais, indemnização, outros), partes, autor/réu, advogado/escritório, valor em causa, estado
- **Ligação** ao colaborador e a processo disciplinar, conflito ou denúncia de origem
- **Calendário de audiências e prazos** (`LegalCaseHearing`) com alertas
- **Documentos** (`LegalCaseDocument`): petições, contestações, sentenças, pareceres, procurações; versões e controlo de acesso (confidencial, privilégio jurídico)
- **Custos** (`LegalCaseCost`, Decimal): honorários, custas, indemnizações pagas ou provisionadas
- **Provisões e contingências:** estimativa de risco (provável, possível, remoto) e valor provisionado para finanças
- **Histórico de andamentos** (timeline) e resultados (favorável, desfavorável, acordo)
- Dashboard por tipo, estado, valor em risco e escritório

**Regras:** acesso restrito a Jurídico, RH autorizado e Direção; anexos com privilégio jurídico não visíveis a outros perfis; custos exportáveis para Finanças/Payroll apenas com confirmação.

**KPIs:** processos ativos, valor em risco, custos acumulados, taxa de êxito, audiências nos próximos 30 dias.

---

### 11.8 Gestão de políticas internas
**Objetivo:** regulamentos, normas e procedimentos da organização.

**Funcionalidades:**
- **Biblioteca de políticas** (`InternalPolicy` com versões): regulamento interno, código de conduta, política disciplinar, assédio, denúncias, uso de recursos, teletrabalho, etc.
- **Metadados:** categoria, âmbito (empresa, departamento, local, cargo), responsável, data de entrada em vigor, data de revisão, base legal (texto livre)
- **Ciclo de vida:** rascunho → revisão → aprovação (motor de Processos, se existir) → publicado → arquivado; **histórico de versões** e comparação entre versões
- **Publicação e comunicação:** distribuição por âmbito, notificação via Automação
- **Aceitação/leitura obrigatória** (`PolicyAcknowledgementLr`): confirmação do colaborador, reaceitação a cada nova versão, relatório de quem aceitou ou falta aceitar
- Entrega e aceitação do regulamento na integração (ligação ao Onboarding)
- **Ligação a ocorrências e processos:** ao abrir um processo, indicar a política/norma violada (versão em vigor na data dos factos)
- Pesquisa por categoria e palavra-chave; vista de colaborador "As minhas políticas"
- **Perguntas frequentes e resumos** para consulta (apenas conteúdo publicado)

**Atenção:** ver 1.5 sobre reutilização do motor de políticas de Saúde e Segurança, para evitar duplicação.

**KPIs:** políticas ativas, % de aceitação, políticas com revisão em atraso, versões publicadas no ano.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** dados disciplinares, denúncias, sindicais e jurídicos exigem finalidade clara, base legal, minimização, prazos de retenção configuráveis, direitos de acesso e retificação (respeitando o segredo de investigação onde a lei o prevê) e eventual necessidade de autorização/notificação à autoridade de proteção de dados (validar).
- **Auditoria:** log de **leitura e escrita** de qualquer caso; registo imutável de decisões, prazos, notificações e alterações de acesso.
- **Controlo de acesso por caso:** lista explícita de utilizadores com acesso; ninguém vê um caso apenas pelo perfil; acesso temporário com motivo.
- **Encriptação:** campos sensíveis e anexos cifrados em repouso; URLs temporárias para anexos.
- **Notificações:** via Automação; o conteúdo das notificações é genérico ("tem uma comunicação formal pendente"), nunca revela os factos.
- **Retenção e arquivo:** regras de arquivo e eliminação por tipo de processo (ex.: sanções caducadas), com aprovação e auditoria.
- **Desempenho:** paginação no servidor, índices em `tenantId`, `employeeId`, `status`, `dueDate`; jobs agendados para alertas de prazos.
- **Mobile:** registo de ocorrências, consulta de notificações e resposta a notas de culpa otimizados para telemóvel.
- **IA:** sem utilização de IA em decisões ou análise de casos. Se vier a ser usada para resumos, apenas com opt-in do tenant, sem enviar dados identificáveis para APIs externas e com registo de auditoria.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório, proposta de schema Prisma, módulo base, permissões por caso, auditoria, configuração (`LrSettings`, catálogos de infrações e sanções, prazos) |
| 2 | 11.3 Gestão de ocorrências |
| 3 | 11.2 Processos disciplinares (fluxo, prazos, documentos, notificações) |
| 4 | 11.4 Reclamações e denúncias (canal confidencial/anónimo) |
| 5 | 11.5 Gestão de conflitos |
| 6 | 11.1 Gestão de relações laborais (ficha consolidada e linha do tempo) |
| 7 | 11.8 Gestão de políticas internas (após decisão sobre reutilização do motor de 10.3) |
| 8 | 11.7 Processos jurídicos laborais |
| 9 | 11.6 Gestão sindical (ativável por tenant) |
| 10 | Integrações finais (Assiduidade, Payroll, Onboarding, Automação), painel no Dashboard RH, testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 8 abas existem, com estilo de cartão e filtros em pílula; a aba 11.6 pode ser desativada por tenant
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação
- [ ] Fluxo completo funciona: ocorrência → processo disciplinar → nota de culpa → defesa → decisão → recurso → encerramento, com prazos e notificações
- [ ] Canal de denúncias realmente anónimo quando escolhido (sem IP/metadados identificadores) e com acompanhamento por código
- [ ] Acesso por caso com lista explícita; leitura e escrita auditadas
- [ ] Nenhuma sanção, desconto ou cessação aplicada automaticamente (apenas propostas com confirmação humana)
- [ ] Filiação sindical individual não é registada por defeito e não é usada para nenhuma decisão
- [ ] Notificações genéricas, sem revelar factos ou identidades
- [ ] Regras legais (infrações, sanções, prazos, prescrição) 100% configuráveis, sem valores fixos no código
- [ ] Políticas internas sem duplicar o motor de Saúde e Segurança sem decisão confirmada
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; Decimal serializado de forma consistente

---

## 6. Primeiro comando para o Claude Code

> Lê `relacoes-laborais-disciplinar.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: Users, Organization, Processos, Automação, Assiduidade, Payroll, Evaluation, Onboarding, Saúde e Segurança (incluindo o motor de políticas da aba 10.3, se existir), consentimentos, Biblioteca/Documentos, Dashboard RH e `lib/roles.ts`. Propõe o schema Prisma, a estrutura de módulos, o modelo de controlo de acesso por caso e o mapa de integrações (fase 1) **antes de escrever código**, e lista qualquer alteração necessária em código existente. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
