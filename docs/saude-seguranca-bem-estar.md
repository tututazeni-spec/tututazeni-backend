# Módulo: Saúde, Segurança e Bem-estar no Trabalho (Health, Safety & Wellbeing) — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (legislação, proteção de dados, moeda e fuso configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Módulo de Saúde, Segurança e Bem-estar (SST) da plataforma HCM INNOVA. Cobre saúde ocupacional, exames, segurança, acidentes, riscos, EPI, formação obrigatória, bem-estar e indicadores. **Liga-se aos módulos já existentes**, não cria sistemas paralelos.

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
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings, consentimentos (Lei n.º 22/11), Automação, Formação/Cursos, Eventos, Onboarding, Processos, Users, Organization, Payroll, Dashboard RH.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes e convenções. Se algo existente tiver de ser alterado para este módulo funcionar, **parar e perguntar** antes de mexer.
3. **Propor primeiro:** schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. Valores monetários em `Decimal` (Prisma), com serialização consistente no frontend. Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito, em Settings).
6. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
7. **Dados de saúde são sensíveis** (ver secção 3): acesso mínimo, auditoria de leitura e escrita, e separação entre "resultado de aptidão" (visível a RH) e "dados clínicos" (visíveis só ao profissional de saúde).
8. **Regras legais configuráveis:** periodicidade de exames, prazos de comunicação de acidentes, entidades a notificar, categorias de risco, validades de formação e tipos de EPI ficam em configuração por tenant, para serem validados contra a legislação angolana em vigor (higiene, segurança e saúde no trabalho, Lei Geral do Trabalho, regime de acidentes de trabalho/INSS). Não fixar números nem artigos no código.
9. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/health-safety/
  health-safety.module.ts
  occupational-health/  medical-exams/  safety-policies/  incidents/
  risk-management/  ppe/  safety-training/  wellbeing/  safety-indicators/  settings/
frontend/app/(dashboard)/health-safety/page.tsx
frontend/components/health-safety/
  occupational-health/ medical-exams/ safety/ incidents/ risks/ ppe/
  safety-training/ wellbeing/ indicators/
```

---

## 1. Visão geral do módulo

Página única `health-safety/page.tsx` com **9 abas principais**.

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 10.1 | Saúde ocupacional | Gestão dos processos de saúde no trabalho |
| 10.2 | Exames médicos | Agendamento e controlo de exames ocupacionais |
| 10.3 | Segurança no trabalho | Políticas e procedimentos de segurança |
| 10.4 | Acidentes de trabalho | Registo, investigação e acompanhamento |
| 10.5 | Gestão de riscos | Identificação e avaliação de riscos profissionais |
| 10.6 | Equipamentos de proteção | Registo e distribuição de EPI |
| 10.7 | Formação em segurança | Formação obrigatória em saúde e segurança |
| 10.8 | Bem-estar | Programas de bem-estar físico e psicológico |
| 10.9 | Indicadores de segurança | Frequência de acidentes e indicadores preventivos |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH | Configuração, visão de aptidão e conformidade, acidentes, EPI, formação, indicadores (sem dados clínicos) |
| Médico / profissional de saúde ocupacional | Processo clínico, exames, aptidão, registo de consultas (acesso exclusivo aos dados clínicos) |
| Técnico de SST | Políticas, riscos, inspeções, acidentes, EPI, formação, indicadores |
| Gestor / chefia | Ver a sua equipa: aptidão (apto/inapto/condicionado), riscos da área, EPI, formação em falta; reportar incidentes |
| Colaborador | Ver os seus exames agendados e aptidão, reportar incidentes e perigos, aceitar políticas, ver EPI e formações, aderir a programas de bem-estar |
| Comissão/Representante de SST (opcional) | Consulta de indicadores, acidentes (anonimizados) e planos de ação |
| Auditor | Leitura e logs |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`HsSettings`, `OccupationalHealthRecord`, `FitnessCertificate` (resultado de aptidão), `ClinicalConsultation` (restrito), `MedicalExamType`, `MedicalExamSchedule`, `MedicalExamResult` (restrito), `SafetyPolicy`, `SafetyPolicyVersion`, `PolicyAcknowledgement`, `SafetyProcedure`, `SafetyInspection`, `InspectionFinding`, `Incident` (acidente/quase-acidente/perigo), `IncidentPerson`, `IncidentInvestigation`, `RootCause`, `CorrectiveAction`, `IncidentNotification` (comunicação a entidades), `RiskAssessment`, `Hazard`, `RiskControlMeasure`, `PpeType`, `PpeStock`, `PpeAssignment`, `PpeInspection`, `SafetyTrainingRequirement`, `WellbeingProgram`, `WellbeingEnrollment`, `WellbeingSurvey`, `SafetyKpiSnapshot`, `HsAuditLog`.

### 1.3 Princípio de separação de dados (obrigatório)
- **Camada administrativa** (visível a RH/gestor): estado de aptidão (Apto · Apto com restrições · Inapto temporário · Inapto), data do exame, validade, restrições funcionais genéricas.
- **Camada clínica** (visível apenas ao médico/profissional de saúde): diagnósticos, resultados, anamnese, notas de consulta, anexos clínicos.
- Os modelos clínicos ficam **separados** e com guard próprio; nenhuma listagem, relatório, exportação, notificação ou resposta de IA pode expor dados clínicos a quem não tem esse perfil.

### 1.4 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Users / Organization** | Colaboradores, departamentos, cargos, locais e hierarquia (gestores) |
| **Onboarding** | Exame de admissão e entrega de EPI como tarefas do plano de integração; políticas a aceitar |
| **Formação / Cursos / Trainings / Inscrições** | Formação em segurança inscreve-se e conclui nestes módulos; **não criar motor de formação novo**; certificados reaproveitam o módulo de certificados |
| **Eventos corporativos / Live Classes** | Simulacros, palestras e campanhas de bem-estar |
| **Automação** | Notificações e lembretes (exame a vencer, EPI a renovar, formação a caducar, ação corretiva em atraso) |
| **Payroll** | Subsídios, descontos ou complementos associados a baixa por acidente, quando aplicável (apenas interface/exportação) |
| **Assiduidade (módulo 8.x)** | Ausências por doença ou acidente alimentam o calendário e o apuramento (via `AbsenceProvider`, sem duplicar dados) |
| **Evaluation / Competências / Carreira** | Competências de segurança e conformidade como indicadores (opcional) |
| **Processos** | Fluxos de aprovação (políticas, planos de ação) usando o motor existente, se aplicável |
| **Dashboard RH** | Novo painel "Saúde e Segurança" com os KPIs da aba 10.9, no padrão dos painéis existentes |
| **Consentimentos (Lei n.º 22/11)** | Base legal e consentimento para tratamento de dados de saúde |
| **IA Tutor (Ísis)** | Apenas conteúdo informativo geral; **nunca** acesso a dados clínicos |

---

## 2. Abas

### 10.1 Saúde ocupacional
**Objetivo:** gestão dos processos de saúde no trabalho.

**Funcionalidades:**
- **Processo de saúde ocupacional por colaborador** (camada administrativa + camada clínica restrita): histórico de aptidão, consultas, restrições e recomendações
- **Fichas de aptidão** (`FitnessCertificate`): resultado, data, validade, restrições funcionais, assinatura do médico; emissão em PDF
- **Tipos de avaliação:** admissão, periódica, mudança de função, retorno ao trabalho após ausência prolongada, demissão
- **Consultas** (registo clínico restrito) e encaminhamentos
- **Perfil de risco do cargo** ligado a 10.5: determina exames necessários e periodicidade
- **Gestão de retorno ao trabalho** e adaptação de posto (restrições temporárias)
- Gestão de prestadores externos de saúde ocupacional (clínicas, médicos) com contactos e contratos

**Vistas (filtros em pílula):** Todos · Aptos · Com restrições · Inaptos · Pendentes de avaliação.

**KPIs:** colaboradores aptos, com restrições, com avaliação em atraso, avaliações no mês.

**Privacidade:** RH e gestores veem apenas aptidão e restrições genéricas, nunca diagnósticos.

---

### 10.2 Exames médicos
**Objetivo:** agendamento e controlo de exames ocupacionais.

**Funcionalidades:**
- **Catálogo de exames** (`MedicalExamType`): nome, tipo (admissional, periódico, retorno, mudança de função, demissional, específico por risco), periodicidade, cargos/riscos associados
- **Regras de obrigatoriedade:** geram automaticamente os exames necessários por cargo, risco e data de admissão/último exame
- **Agendamento:** data, hora, local/prestador, colaborador; convite e lembretes ao colaborador e ao gestor (sem revelar motivo clínico)
- **Controlo de resultados:** upload de anexo (restrito), resultado administrativo (apto/inapto/com restrições) e validade
- **Alertas:** exames a vencer (30/15/7 dias, configurável), vencidos, não realizados
- Reagendamento, falta ao exame, remarcação em massa por departamento
- Calendário de exames (individual e por equipa) integrado com o calendário de ausências, tratando o exame como ausência justificada quando aplicável
- Exportação do mapa de exames (sem dados clínicos)

**KPIs:** exames agendados no mês, em atraso, taxa de cumprimento, a vencer nos próximos 30 dias.

---

### 10.3 Segurança no trabalho
**Objetivo:** políticas e procedimentos de segurança.

**Funcionalidades:**
- **Biblioteca de políticas e procedimentos** (`SafetyPolicy` com versões): título, categoria, âmbito (empresa, departamento, local, cargo), responsável, data de revisão, anexos
- **Ciclo de vida:** rascunho → revisão → aprovação (motor de Processos, se existir) → publicado → arquivado; histórico de versões
- **Aceitação/leitura obrigatória** (`PolicyAcknowledgement`): colaboradores recebem a política, leem e confirmam; relatório de quem leu/falta ler; reaceitação a cada nova versão
- **Planos de emergência e evacuação:** brigadas, pontos de encontro, contactos de emergência, simulacros (ligados a Eventos)
- **Inspeções e auditorias de segurança** (`SafetyInspection`): checklists configuráveis por local/área, resultados, não conformidades (`InspectionFinding`) com ação corretiva associada
- **Sinalização e extintores/equipamentos de emergência:** registo e prazos de manutenção/validade (opcional)
- Registo de reuniões e comissão de segurança (atas, decisões)

**KPIs:** políticas ativas, % de aceitação, inspeções no mês, não conformidades abertas.

---

### 10.4 Acidentes de trabalho
**Objetivo:** registo, investigação e acompanhamento.

**Tipos de ocorrência:** acidente com baixa · acidente sem baixa · quase-acidente · perigo/condição insegura · doença profissional suspeita · acidente de trajeto (se aplicável).

**Registo rápido (qualquer colaborador pode reportar):** data/hora, local, pessoas envolvidas, descrição, gravidade, testemunhas, fotos, medidas imediatas, equipamento envolvido.

**Dados do acidente:** natureza e parte do corpo afetada (listas controladas), agente material, atividade em curso, dias de baixa, custos (Decimal).

**Investigação (`IncidentInvestigation`):**
- Responsável, prazo, equipa de investigação
- Análise de causa raiz (5 Porquês, diagrama de espinha de peixe ou campos estruturados)
- Causas imediatas e causas de fundo, fatores humanos/técnicos/organizacionais
- **Ações corretivas e preventivas** (`CorrectiveAction`): responsável, prazo, estado, evidência de conclusão, verificação de eficácia

**Comunicações às entidades:** registo de comunicação ao seguro/INSS e às autoridades competentes, com prazo, estado e comprovativo. **Prazos e entidades configuráveis** (não fixos no código), com alertas de prazo a expirar.

**Acompanhamento:** estado da baixa, retorno ao trabalho (liga a 10.1), reabilitação, restrições temporárias, impacto na assiduidade (via `AbsenceProvider`).

**Fluxo:** Reportado → Em análise → Em investigação → Ações em curso → Encerrado (com verificação de eficácia).

**Vistas:** lista, kanban por estado, mapa de ocorrências por local, linha do tempo.

**KPIs:** acidentes no mês, com baixa, dias perdidos, quase-acidentes reportados, ações em atraso.

**Privacidade:** o colaborador acidentado e o profissional de saúde veem o detalhe clínico; a comissão de SST vê dados anonimizados.

---

### 10.5 Gestão de riscos
**Objetivo:** identificação e avaliação de riscos profissionais.

**Funcionalidades:**
- **Matriz de riscos por posto/atividade/local** (`RiskAssessment`): perigo identificado (`Hazard`), categoria (física, química, biológica, ergonómica, psicossocial, mecânica, elétrica, incêndio, outros), pessoas expostas
- **Avaliação:** probabilidade × severidade (escalas configuráveis) → nível de risco (baixo, médio, alto, crítico) com cores; **risco inerente e risco residual**
- **Medidas de controlo** (`RiskControlMeasure`): hierarquia (eliminar, substituir, engenharia, administrativa, EPI), responsável, prazo, estado, custo
- **Revisão periódica** com alertas e histórico de versões
- Ligação automática: o risco de um cargo determina exames (10.2), EPI (10.6) e formação (10.7) obrigatórios
- **Mapa de riscos** por departamento/local (vista em grelha/heatmap)
- Importação de achados de inspeções (10.3) e de ocorrências (10.4) como novos perigos/riscos
- Avaliações de risco psicossocial (ligação a 10.8)

**KPIs:** riscos críticos/altos abertos, medidas em atraso, avaliações vencidas, redução do risco residual.

---

### 10.6 Equipamentos de proteção
**Objetivo:** registo e distribuição de equipamentos de proteção individual (EPI).

**Funcionalidades:**
- **Catálogo de EPI** (`PpeType`): nome, categoria (cabeça, olhos, auditiva, respiratória, mãos, pés, queda, vestuário), normas/certificações, validade/vida útil, tamanhos, fornecedor
- **Regras por cargo/risco:** determinam os EPI obrigatórios por colaborador (a partir de 10.5)
- **Stock** (`PpeStock`): quantidades por local/armazém, stock mínimo, alertas de reposição, entradas e saídas
- **Distribuição** (`PpeAssignment`): entrega ao colaborador com data, tamanho, quantidade, **termo de responsabilidade/assinatura** (digital), validade e data de renovação
- **Devolução, substituição e perdas**, com motivo
- **Inspeção periódica** de EPI (ex.: arneses, capacetes) com checklist e resultado
- **Alertas:** EPI a expirar, colaborador sem EPI obrigatório, stock baixo
- Relatório por colaborador, departamento e tipo; custos (Decimal) por período e centro de custo
- Integração com Onboarding (entrega de EPI na integração) e com mudança de função (reavaliação)

**KPIs:** conformidade de EPI (% de colaboradores com EPI obrigatório em dia), EPI a renovar, itens abaixo do stock mínimo, custo mensal.

---

### 10.7 Formação em segurança
**Objetivo:** formação obrigatória em saúde e segurança.

**Regra de ouro:** **reutilizar os módulos Cursos, Trainings, Inscrições, Presenças e Certificados já existentes.** Esta aba não cria um motor de formação, funciona como camada de **requisitos e conformidade** sobre eles.

**Funcionalidades:**
- **Matriz de formação obrigatória** (`SafetyTrainingRequirement`): por cargo, risco, local ou função (ex.: primeiros socorros, combate a incêndios, trabalho em altura, manuseamento de químicos, condução defensiva)
- **Validade e reciclagem:** prazo de validade por formação, geração automática de nova necessidade quando caduca
- **Estado de conformidade por colaborador:** Em dia · A vencer · Vencida · Nunca realizada
- **Inscrição automática** (ou sugerida) nos cursos/trainings existentes quando surge uma necessidade (novo colaborador, mudança de função, caducidade)
- Registo de **formações externas** (certificado anexado, entidade, validade)
- Presenças e aproveitamento vêm dos módulos existentes; certificados seguem o módulo de certificados
- **Bloqueios/alertas:** impedir ou alertar a atribuição de tarefas/postos de risco a quem não tem a formação válida (configurável)
- Relatórios de conformidade por departamento, local e formação; calendário de formações obrigatórias

**KPIs:** taxa de conformidade, formações a vencer em 30 dias, colaboradores sem formação obrigatória, horas de formação em segurança por colaborador.

---

### 10.8 Bem-estar
**Objetivo:** programas de bem-estar físico e psicológico.

**Funcionalidades:**
- **Programas** (`WellbeingProgram`): categorias (atividade física, nutrição, saúde mental, gestão de stress, ergonomia, prevenção, apoio familiar/social), datas, responsável, vagas, orçamento (Decimal), local/online
- **Inscrição e participação** (`WellbeingEnrollment`), presenças e feedback; ligação a Eventos e Live Classes
- **Campanhas de saúde:** vacinação, rastreios, semanas temáticas (comunicação via Automação)
- **Inquéritos de bem-estar** (`WellbeingSurvey`): anónimos, periódicos, escalas validáveis configuráveis; resultados **agregados** por departamento com limite mínimo de respostas para garantir anonimato
- **Apoio psicológico:** canal confidencial de pedido de apoio e encaminhamento (dados clínicos restritos ao profissional)
- **Conteúdos de bem-estar** (artigos, vídeos, dicas) reutilizando a Biblioteca existente
- **Gamificação opcional:** desafios e pontos, reaproveitando o mecanismo de XP do Onboarding, se existir
- Análise de impacto: participação vs. absentismo e rotatividade (apenas agregada)

**KPIs:** taxa de participação, índice de bem-estar (agregado), programas ativos, satisfação.

**Regras éticas:** participação **voluntária**; nenhum dado individual de bem-estar ou saúde mental é visível ao gestor ou ao RH; resultados só agregados.

---

### 10.9 Indicadores de segurança
**Objetivo:** frequência de acidentes e indicadores preventivos.

**Indicadores reativos:**
- Taxa de frequência de acidentes (acidentes com baixa por milhão de horas trabalhadas)
- Taxa de gravidade (dias perdidos por mil horas trabalhadas)
- Índice de incidência, dias perdidos, custo de acidentes
- Acidentes por tipo, local, departamento, causa e parte do corpo

**Indicadores preventivos (proativos):**
- Quase-acidentes e perigos reportados
- Inspeções realizadas vs. planeadas e não conformidades fechadas no prazo
- Ações corretivas concluídas no prazo
- Conformidade de formação obrigatória, de exames e de EPI
- Riscos críticos/altos com medida de controlo ativa
- Participação em simulacros e programas de bem-estar

**Fontes de dados:** as abas 10.1 a 10.8 e o módulo de Assiduidade (horas trabalhadas para os denominadores). Se esse módulo não existir, permitir horas trabalhadas estimadas por configuração.

**Apresentação:** painel com `StatCard`, gráficos SVG no tema do dashboard (tendência mensal, comparação por departamento, mapa de calor por local, pirâmide de segurança), filtros por período, local, departamento. Metas por indicador configuráveis, com semáforo.

**Funcionalidades:** `SafetyKpiSnapshot` (fecho mensal que guarda os valores), exportação PDF/CSV/Excel, relatório anual de SST para a direção e autoridades, alertas quando um indicador ultrapassa a meta. Replicar os KPIs-chave num painel "Saúde e Segurança" do Dashboard RH, no mesmo padrão dos painéis existentes.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** dados de saúde são **dados sensíveis**. Base legal e consentimento registados (módulo de consentimentos existente), finalidade limitada, acesso mínimo necessário, prazos de retenção configuráveis, direitos de acesso e retificação, e eventual necessidade de autorização/notificação à autoridade de proteção de dados (validar). Nunca incluir dados clínicos em logs, e-mails, notificações, relatórios, exportações ou prompts de IA.
- **Auditoria:** log de **leitura e escrita** de qualquer dado de saúde e de todas as alterações em acidentes, riscos, EPI e indicadores.
- **Encriptação:** campos e anexos clínicos cifrados em repouso; armazenamento de anexos com acesso por URL temporário e controlo de perfil.
- **Notificações:** via Automação; nenhuma notificação revela diagnóstico ou resultado clínico.
- **Anexos:** validação de tipo e tamanho, antivírus se disponível, armazenamento no mesmo mecanismo já usado na plataforma.
- **Acessibilidade e mobile:** reporte de incidentes, aceitação de políticas, "os meus exames/EPI/formações" otimizados para telemóvel (inclui fotos e localização).
- **Desempenho:** paginação no servidor, índices em `tenantId`, `employeeId`, `status`, `dueDate`; jobs agendados para alertas de validade.
- **Exportações:** sem dados clínicos, exceto para o perfil médico.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório, proposta de schema Prisma, módulo base, permissões, separação clínica/administrativa, auditoria e configuração (`HsSettings`) |
| 2 | 10.5 Gestão de riscos (base que alimenta exames, EPI e formação) |
| 3 | 10.1 Saúde ocupacional + 10.2 Exames médicos |
| 4 | 10.6 Equipamentos de proteção |
| 5 | 10.7 Formação em segurança (integração com Cursos/Trainings/Certificados) |
| 6 | 10.4 Acidentes de trabalho |
| 7 | 10.3 Segurança no trabalho (políticas, inspeções) |
| 8 | 10.8 Bem-estar |
| 9 | 10.9 Indicadores + painel no Dashboard RH |
| 10 | Integrações finais (Onboarding, Automação, Assiduidade, Payroll), testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 9 abas existem, com estilo de cartão e filtros em pílula
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação
- [ ] Fluxo completo funciona: risco → exames/EPI/formação obrigatórios → acidente → investigação → ação corretiva → indicadores
- [ ] Dados clínicos isolados: RH, gestores e colaboradores comuns só veem aptidão e restrições genéricas
- [ ] Leitura e escrita de dados de saúde auditadas
- [ ] Formação em segurança reutiliza Cursos/Trainings/Certificados (sem motor paralelo)
- [ ] Regras legais (periodicidades, prazos, entidades, validades) 100% configuráveis, sem valores fixos no código
- [ ] Alertas de validade (exames, EPI, formação) e de prazos (acidentes, ações corretivas) funcionam via Automação
- [ ] Inquéritos de bem-estar anónimos e apenas agregados
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; Decimal serializado de forma consistente

---

## 6. Primeiro comando para o Claude Code

> Lê `saude-seguranca-bem-estar.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: Users, Organization, Onboarding, Cursos/Trainings/Certificados, Eventos, Automação, Assiduidade, Payroll, consentimentos, Dashboard RH e `lib/roles.ts`. Propõe o schema Prisma, a estrutura de módulos e o mapa de integrações (fase 1) **antes de escrever código**, e lista qualquer alteração que seja necessária em código existente. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
