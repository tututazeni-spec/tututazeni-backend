# Módulo: Planeamento Estratégico da Força de Trabalho (Workforce Planning) — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (moeda Kwanza, encargos sociais, fiscalidade laboral, legislação e fuso configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Módulo de Planeamento Estratégico da Força de Trabalho da plataforma HCM INNOVA. Responde a três perguntas: **quantas pessoas temos e precisamos**, **com que competências**, e **quanto vai custar**. É um módulo de **planeamento e análise**: lê os dados reais dos outros módulos e acrescenta uma camada de **plano** (o que se pretende), sem duplicar dados nem alterar os dados reais.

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
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings e, sobretudo: **Organization, Users, Competências, Carreira, PDI, Evaluation, Payroll, Assiduidade, Recrutamento (requisições de vagas), Formação, Dashboard RH (painéis Headcount e Competências)**.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes e convenções. Se algo existente tiver de ser alterado ou generalizado (ver 1.5), **parar e perguntar** antes de mexer.
3. **Propor primeiro:** schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. **Valores monetários sempre em `Decimal`** (Prisma), moeda base do tenant (Kwanza por defeito) com suporte a taxas de câmbio configuráveis; serialização consistente no frontend (atenção ao problema já conhecido de `Decimal` no frontend). Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito).
6. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
7. **Regras de custo configuráveis:** encargos sociais, impostos sobre rendimentos do trabalho, subsídios, taxas de inflação e câmbio, e quaisquer percentagens ficam em configuração por tenant, validadas contra a legislação angolana em vigor. Para custos reais, **reutilizar as regras do módulo Payroll**, sem as reimplementar.
8. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/workforce-planning/
  workforce-planning.module.ts
  staffing-forecast/  headcount/  hiring-needs/  skills-planning/  skills-gap/
  hr-budget/  succession/  scenarios/  productivity/  settings/
frontend/app/(dashboard)/workforce-planning/page.tsx
frontend/components/workforce-planning/
  staffing-forecast/ headcount/ hiring-needs/ skills-planning/ skills-gap/
  hr-budget/ succession/ scenarios/ productivity/
```

---

## 1. Visão geral do módulo

Página única `workforce-planning/page.tsx` com **9 abas principais**, ligadas entre si numa cadeia lógica: **estratégia → efetivos → necessidades → competências → lacunas → orçamento → sucessão → cenários → produtividade**.

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 12.1 | Planeamento de efetivos | Previsão das necessidades de colaboradores |
| 12.2 | Gestão de headcount | Controlo do número de colaboradores |
| 12.3 | Planeamento de necessidades | Identificação de necessidades futuras de contratação |
| 12.4 | Planeamento de competências | Identificação de competências necessárias |
| 12.5 | Análise de lacunas (Skills Gap) | Comparação entre competências existentes e necessárias |
| 12.6 | Planeamento orçamental de RH | Projeção dos custos com pessoal |
| 12.7 | Planeamento de sucessão | Preparação de recursos humanos para funções futuras |
| 12.8 | Cenários de força de trabalho | Simulação de expansão, redução e reorganização |
| 12.9 | Análise de produtividade | Relação entre recursos humanos e resultados operacionais |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH | Configuração, todos os planos, aprovação de versões |
| Planeador de RH (analista) | Criar e editar planos, cenários, projeções e análises |
| Gestor / chefia | Planear e propor a sua área (efetivos, necessidades, competências); ver headcount e custos da sua área conforme política |
| Finanças | Ver e validar o orçamento de RH, custos e cenários; aprovar orçamento |
| Direção | Aprovar planos e cenários; ver visão consolidada |
| Colaborador | Sem acesso ao planeamento, exceto à informação própria que a política de sucessão permitir (ex.: plano de carreira, se existir) |
| Auditor | Leitura e logs |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`WfpSettings`, `WfpPlan` (plano anual/plurianual com versões), `WfpPlanVersion`, `WfpPlanApproval`, `PositionPlan` (posições planeadas/aprovadas), `HeadcountSnapshot`, `HeadcountMovementForecast`, `HiringNeed`, `SkillRequirement`, `SkillGapAnalysis`, `SkillGapItem`, `HrBudget`, `HrBudgetLine`, `CostAssumption`, `SuccessionPlan`, `CriticalPosition`, `SuccessionCandidate`, `SuccessionReadiness`, `WfpScenario`, `ScenarioAssumption`, `ScenarioResult`, `ProductivityMetricDefinition`, `ProductivityDataPoint`, `WfpAuditLog`.

### 1.3 Princípios do módulo
- **Dados reais intocáveis:** cenários, planos e projeções vivem na **camada de planeamento**. Nunca alteram colaboradores, contratos, salários ou estrutura organizacional reais. Só se materializam quando uma ação formal é aprovada (ex.: aprovar uma necessidade gera uma **requisição de vaga** no Recrutamento).
- **Uma única fonte da verdade:** headcount atual, competências e custos reais **vêm dos módulos existentes** (Users, Organization, Competências, Payroll). Este módulo guarda apenas o **planeado**, os **pressupostos** e os **resultados calculados**.
- **Versões e aprovação:** planos e orçamentos têm versões (rascunho → em revisão → aprovado → vigente → arquivado), com histórico e comparação entre versões.
- **Pressupostos explícitos:** cada projeção mostra os pressupostos usados (taxas de rotatividade, inflação, câmbio, crescimento), editáveis e auditados.
- **Apoio à decisão, não decisão automática:** o sistema calcula e simula; as decisões são humanas.

### 1.4 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Organization** | Estrutura (departamentos, cargos, posições, hierarquia, centros de custo); base do headcount planeado |
| **Users** | Colaboradores ativos, datas de admissão, cargos, tipo de contrato, estado |
| **Recrutamento (módulo 2.x)** | Necessidades aprovadas (12.3) geram **requisições de vagas**; o estado real das contratações atualiza o planeado vs. realizado |
| **Competências** | Catálogo de competências e níveis; competências atuais dos colaboradores; base de 12.4 e 12.5 |
| **Carreira / PDI** | Planos de carreira e desenvolvimento alimentam a sucessão (12.7); lacunas (12.5) geram **sugestões** de ações de desenvolvimento |
| **Evaluation / Evaluation 360º** | Desempenho e potencial (apenas leitura) para sucessão e produtividade |
| **Formação / Cursos / Trainings** | Lacunas de competências podem gerar **sugestões** de formação nos módulos existentes (sem motor de formação novo) |
| **Payroll** | Custos reais por colaborador/cargo e regras de encargos; base do orçamento (12.6), sem reimplementar a folha |
| **Assiduidade (módulo 8.x)** | Horas trabalhadas, absentismo e horas extra para a produtividade (12.9) |
| **Saúde e Segurança / Relações Laborais** | Indicadores agregados opcionais (ex.: absentismo, acidentes) como contexto; **nunca dados individuais** |
| **Automação** | Alertas e notificações (plano a rever, orçamento excedido, posição crítica sem sucessor) |
| **Dashboard RH / Analytics** | Painéis Headcount e Competências já existentes: **reutilizar**, sem duplicar. Novo painel "Planeamento" com os KPIs principais |
| **Settings** | Moeda, taxas, ano fiscal, parâmetros do módulo |
| **IA Tutor (Ísis) / Gemini** | Opcional: resumos e apoio à interpretação de cenários, **apenas com dados agregados**; nunca dados individuais de colaboradores |

### 1.5 Atenção: sobreposições e decisões a confirmar com o utilizador
O Claude Code deve **perguntar antes de alterar** o que já existe, em particular:
1. **Posições e headcount:** se o módulo Organization já tiver conceito de posição/posto e de efetivo aprovado, usar esse; caso contrário, propor `PositionPlan` neste módulo, sem alterar Organization.
2. **Competências e lacunas:** se o módulo Competências já calcular lacunas individuais, **reutilizar** esse cálculo na 12.5 e acrescentar apenas a visão agregada por equipa, função e organização.
3. **Sucessão:** se o módulo Carreira já tiver plano de sucessão ou talentos-chave, **integrar** em vez de duplicar. Esta aba é a visão estratégica (posições críticas e prontidão).
4. **Dashboard RH:** painéis de Headcount e Competências já existem; a aba 12.2 e 12.5 devem usá-los como fonte/ligação, não recriá-los.

---

## 2. Abas

### 12.1 Planeamento de efetivos
**Objetivo:** previsão das necessidades de colaboradores.

**Funcionalidades:**
- **Plano de efetivos** (`WfpPlan`): horizonte (anual, 3 anos, 5 anos), âmbito (empresa, departamento, local, função), moeda e ano fiscal
- **Efetivo previsto por período** (mensal/trimestral/anual) e por unidade organizacional: **atual → previsto → variação**
- **Fatores de previsão** (configuráveis e editáveis): crescimento do negócio, novos projetos/unidades, **rotatividade esperada**, reformas, **absentismo**, mudanças organizacionais, internalização/externalização, sazonalidade
- **Métodos de previsão:** manual (planeador define), por rácios (ex.: colaboradores por unidade de volume/receita), por tendência histórica (a partir dos dados reais) e combinados
- **Previsão de movimentos** (`HeadcountMovementForecast`): entradas, saídas, transferências e promoções esperadas
- **Alinhamento com a estratégia:** cada plano liga a objetivos/iniciativas estratégicas (texto estruturado ou lista)
- **Versões e aprovação:** rascunho → revisão (gestores/finanças) → aprovado (direção) → vigente; comparação entre versões e histórico
- **Visão planeado vs. realizado** ao longo do ano

**KPIs:** efetivo atual, efetivo previsto no fim do período, variação líquida prevista, rotatividade prevista, planos aprovados.

---

### 12.2 Gestão de headcount
**Objetivo:** controlo do número de colaboradores.

**Funcionalidades:**
- **Headcount atual** (lido de Users/Organization): total e por departamento, cargo, local, tipo de contrato, género/faixa etária (agregados) e centro de custo
- **Headcount aprovado vs. real:** posições aprovadas, ocupadas, vagas abertas e **excesso/défice** por unidade
- **FTE (equivalente a tempo completo)** além do número de pessoas, quando existirem contratos parciais
- **Movimentos do período:** admissões, saídas (por motivo), transferências, promoções, com taxa de rotatividade e antiguidade média
- **Snapshots** (`HeadcountSnapshot`): fotografia mensal automática para análise histórica e tendências
- **Controlo de limites:** alerta quando uma contratação ultrapassa o headcount aprovado; requisição de vaga sem posição aprovada exige exceção justificada
- **Vistas:** quadro por unidade (cartões), organograma de efetivos (ligação ao módulo Organization), evolução temporal, tabela exportável
- Filtros em pílula: Todos · Por departamento · Por local · Por contrato · Com défice · Com excesso

**KPIs:** headcount total, taxa de ocupação de posições, vagas abertas, rotatividade (12 meses), tempo médio de casa.

**Regra:** esta aba **não edita** colaboradores; consulta e controla. A gestão de pessoas continua nos módulos existentes.

---

### 12.3 Planeamento de necessidades
**Objetivo:** identificação de necessidades futuras de contratação.

**Funcionalidades:**
- **Necessidades de contratação** (`HiringNeed`) derivadas do plano de efetivos (12.1) e do headcount (12.2): função, departamento, quantidade, período, motivo (substituição, crescimento, nova competência, projeto), prioridade, tipo de contrato, faixa salarial estimada
- **Cálculo automático de lacunas de efetivos:** previsto − atual − pipeline de contratação em curso
- **Origem da necessidade:** gestor propõe, planeador gera automaticamente a partir de saídas previstas ou crescimento, ou resultado de lacunas de competências (12.5)
- **Consolidação e priorização:** combinar necessidades por função/departamento, priorizar por impacto no negócio e orçamento disponível
- **Fluxo de aprovação** (reutilizar o motor de Processos, se existir): gestor → RH → finanças → direção
- **Calendário de contratação:** quando abrir cada vaga, tendo em conta o tempo médio de contratação (indicador do módulo de Recrutamento)
- **Geração de requisições:** necessidade aprovada → botão "Criar requisição de vaga" que **cria a requisição no módulo de Recrutamento** (2.1), mantendo ligação bidirecional (estado da vaga reflete na necessidade)
- Alternativas à contratação: formação interna, mobilidade interna, outsourcing, automatização (campo de decisão)
- Histórico e acompanhamento: planeado vs. contratado

**KPIs:** necessidades abertas, aprovadas, convertidas em vagas, % cumprimento do plano de contratação, custo estimado das contratações.

---

### 12.4 Planeamento de competências
**Objetivo:** identificação de competências necessárias.

**Funcionalidades:**
- **Competências necessárias por função, equipa ou iniciativa estratégica** (`SkillRequirement`): usa o **catálogo e níveis do módulo Competências**, sem criar catálogo paralelo
- **Procura futura de competências:** a partir do plano estratégico, novos projetos, tecnologias e mudanças de processo; quantidade necessária por nível e horizonte
- **Competências críticas e emergentes:** marcação de competências críticas para o negócio, em declínio ou emergentes
- **Perfil de competências por cargo:** mapear competências exigidas ao cargo (ligação a Carreira e Evaluation)
- **Planos de aquisição de competências:** contratar, desenvolver (formação, PDI), mobilidade interna, parceiros externos
- **Priorização:** impacto estratégico × dificuldade de obtenção
- **Versões e aprovação** como nos restantes planos

**Se o módulo Competências não tiver parte destas funcionalidades**, propor extensão mínima e **perguntar antes de alterar** esse módulo.

**KPIs:** competências críticas mapeadas, requisitos por horizonte, competências emergentes, cobertura planeada.

---

### 12.5 Análise de lacunas (Skills Gap)
**Objetivo:** comparação entre competências existentes e necessárias.

**Funcionalidades:**
- **Comparação** entre **oferta atual** (competências e níveis dos colaboradores, vindas de Competências/Evaluation/PDI) e **procura** (12.4)
- **Lacuna por competência, função, equipa, departamento e organização:** quantidade de colaboradores com o nível necessário vs. necessário; défice, equilíbrio ou excesso
- **Visões:** matriz (competências × equipas) com mapa de calor, radar, ranking de maiores lacunas, evolução temporal
- **Criticidade:** cruzar lacuna com criticidade da competência e proximidade do horizonte
- **Plano de fecho de lacunas** (`SkillGapItem`): estratégia sugerida (formação, mobilidade, contratação, mentoria), responsável, prazo e custo estimado
- **Integrações por sugestão (nunca automáticas):**
  - gerar **sugestão de formação** nos módulos Cursos/Trainings
  - gerar **sugestão de ações no PDI** dos colaboradores visados
  - gerar **necessidade de contratação** em 12.3
- **Privacidade:** a visão agregada mostra equipas e funções; o detalhe por colaborador só é visível a perfis autorizados (RH e chefia direta) e **sem expor avaliações individuais a quem não tem acesso**
- Reavaliação periódica e comparação entre análises

**KPIs:** % de cobertura de competências críticas, lacunas críticas abertas, redução de lacunas no período, investimento estimado para fecho.

---

### 12.6 Planeamento orçamental de RH
**Objetivo:** projeção dos custos com pessoal.

**Funcionalidades:**
- **Orçamento de RH** (`HrBudget`) por ano fiscal, departamento, centro de custo e rubrica, com linhas (`HrBudgetLine`): salários base, subsídios, horas extra, bónus/variável, encargos sociais e outros encargos patronais, benefícios, formação, recrutamento, saúde e segurança, rescisões/indemnizações previstas, outros
- **Custo real de partida:** custos atuais **lidos do Payroll** por centro de custo e cargo
- **Projeção:** custo atual + novas contratações (12.3) + saídas previstas (12.1) + ajustes salariais/inflação + promoções + variações de encargos, com **pressupostos explícitos** (`CostAssumption`) e editáveis (inflação, câmbio, reajustes, encargos)
- **Custo por posição/contratação planeada:** estimativa a partir de faixa salarial + encargos configurados (regras de encargos do Payroll)
- **Orçamento vs. realizado:** comparação mensal com custos reais do Payroll, desvios e alertas
- **Versões e aprovação:** rascunho → revisão (gestores) → validação (Finanças) → aprovação (Direção) → vigente; **reprevisão** (forecast) a meio do ano
- **Moeda:** moeda base do tenant (Kwanza por defeito) e conversão configurável para relatórios em outras moedas
- Custo por colaborador, por FTE e rácio custos de pessoal / receita (se o dado de receita estiver disponível, ver 12.9)
- Exportação (Excel/PDF/CSV)

**Regra:** valores sempre em `Decimal`; nenhuma regra fiscal ou de encargos fixa no código.

**KPIs:** custo total de pessoal previsto, orçamento consumido, desvio vs. orçamento, custo médio por colaborador, custo por contratação planeada.

---

### 12.7 Planeamento de sucessão
**Objetivo:** preparação de recursos humanos para funções futuras.

**Funcionalidades:**
- **Posições críticas** (`CriticalPosition`): critérios configuráveis (impacto no negócio, dificuldade de substituição, risco de saída do titular, conhecimento especializado)
- **Análise de risco por posição:** reforma próxima, risco de saída, ausência de sucessor, tempo estimado para preencher
- **Candidatos a sucessão** (`SuccessionCandidate`): internos, a partir de **desempenho e potencial (Evaluation)**, competências, interesses de carreira (Carreira) e PDI; nível de **prontidão** (`SuccessionReadiness`: pronto agora · 1–2 anos · 3+ anos)
- **Pipeline de talento:** vista por posição crítica com 1 a 3 sucessores e prontidão
- **Matriz desempenho × potencial** (9-box) com dados agregados
- **Plano de desenvolvimento do sucessor:** sugestão de ações (formação, mentoria, rotação, projetos), ligada ao PDI e à Formação existentes (**sugestão, não imposição**)
- **Alertas:** posição crítica sem sucessor, sucessor com prontidão a expirar, titular a aproximar-se de reforma/saída
- **Planos de contingência** para saídas inesperadas
- **Confidencialidade:** a lista de sucessores é **sensível**; acessível apenas a RH, direção e chefia autorizada. **O colaborador não vê** o seu estatuto de sucessor, salvo decisão da empresa de o comunicar

**Atenção:** se o módulo Carreira já tiver talentos-chave/sucessão, **integrar** (ver 1.5).

**KPIs:** posições críticas, % com sucessor pronto, cobertura de sucessão, risco médio, taxa de promoção interna.

---

### 12.8 Cenários de força de trabalho
**Objetivo:** simulação de expansão, redução e reorganização.

**Funcionalidades:**
- **Cenários** (`WfpScenario`): base (atual), expansão, redução, reorganização, automatização, cenário otimista/pessimista, cenário personalizado
- **Pressupostos por cenário** (`ScenarioAssumption`): crescimento/queda de volume, novas unidades, fusões/encerramentos de áreas, mudanças de estrutura, taxas de rotatividade, congelamento de contratações, reajustes salariais, inflação, câmbio
- **Resultados calculados** (`ScenarioResult`): headcount e FTE por período, custos de pessoal, custos de implementação (indemnizações, recrutamento, formação), lacunas de competências, impacto na sucessão e na produtividade
- **Comparação lado a lado** (até 3-4 cenários) com diferenças e gráficos
- **Análise de sensibilidade:** variação dos resultados ao mudar um pressuposto-chave
- **Impacto de reorganização:** movimentar equipas/posições entre unidades **apenas na simulação**
- **Cenário de redução:** estimar custos de saída, riscos de perda de competências críticas e impacto na cobertura; apresentar alternativas (congelamento, reafetação, atrito natural)
- **Sandbox:** cenários **nunca** alteram dados reais. Um cenário escolhido pode ser **promovido a plano** (nova versão em 12.1/12.6), que depois segue o fluxo normal de aprovação
- Registo de decisão: cenário escolhido, justificação e aprovadores
- Exportação e relatório para a direção

**Confidencialidade:** cenários de redução e reorganização são **altamente sensíveis**: acesso restrito por cenário (lista explícita), auditoria e nenhuma notificação com conteúdo.

**KPIs:** custo por cenário, variação de headcount, poupança/investimento, lacunas críticas por cenário.

---

### 12.9 Análise de produtividade
**Objetivo:** relação entre recursos humanos e resultados operacionais.

**Funcionalidades:**
- **Definição de métricas** (`ProductivityMetricDefinition`): produção/volume, receita, atendimentos, projetos concluídos, qualidade, etc., por unidade organizacional, com fonte de dados (importação CSV, API ou lançamento manual) e período
- **Rácios de produtividade:** resultado por colaborador/FTE, resultado por hora trabalhada (via Assiduidade), receita por colaborador, custo de pessoal / receita (via 12.6), custo por unidade produzida
- **Evolução e comparação:** entre equipas, departamentos, locais e períodos, com benchmarks internos e metas
- **Fatores explicativos (agregados):** absentismo, rotatividade, antiguidade, formação, horas extra, composição da equipa; análises de correlação (apenas indicativas, com aviso de que **correlação não é causalidade**)
- **Utilização da capacidade:** carga de trabalho vs. capacidade, **sobrecarga e subutilização**
- **Ligação ao planeamento:** os rácios alimentam as previsões de 12.1 (efetivos por volume) e os cenários de 12.8
- **Painéis** com `StatCard` e gráficos de tendência, dispersão e comparação

**Regras éticas:**
- Análise **a nível de equipa e unidade**, não de vigilância individual
- Dados individuais de desempenho **não** são expostos nesta aba
- Dados operacionais podem não existir em todos os tenants: a aba funciona com **métricas definidas manualmente** e fica vazia/guiada (assistente de configuração) se não houver dados

**KPIs:** produtividade por FTE, custo de pessoal / receita, utilização da capacidade, evolução vs. meta.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** priorizar **dados agregados**. Informação individual (sucessão, lacunas por colaborador) com acesso restrito, finalidade clara e auditoria. Cenários de redução e planos de sucessão são **sensíveis**.
- **Auditoria:** log de criação, alteração, aprovação e consulta de planos, orçamentos, cenários e sucessão; histórico de pressupostos.
- **Controlo de acesso por plano/cenário:** lista explícita de utilizadores para cenários sensíveis.
- **Versionamento:** todos os planos, orçamentos e cenários versionados, com comparação e capacidade de restaurar uma versão como nova.
- **Cálculos:** motor de cálculo no backend (não no frontend), determinístico, testado com testes unitários e casos de referência; resultados guardados com data, versão e pressupostos usados.
- **Desempenho:** cálculos pesados (projeções multi-período, cenários) em jobs assíncronos com estado de progresso; cache de snapshots; paginação e índices em `tenantId`, `planId`, `period`, `departmentId`.
- **Exportação:** Excel/PDF/CSV, respeitando o perfil de quem exporta.
- **IA (opcional):** resumos e interpretação de cenários com Gemini apenas sobre dados agregados e anonimizados, com registo de auditoria e desativável por tenant.
- **Mobile:** consulta de KPIs e aprovações de planos otimizadas para telemóvel (a edição de planos pode ser só desktop).

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório, proposta de schema Prisma, módulo base, permissões, auditoria, versionamento de planos e configuração (`WfpSettings`, pressupostos) |
| 2 | 12.2 Gestão de headcount (base de dados reais e snapshots) |
| 3 | 12.1 Planeamento de efetivos |
| 4 | 12.3 Planeamento de necessidades + integração com Recrutamento (requisições) |
| 5 | 12.4 Planeamento de competências + 12.5 Análise de lacunas (reutilizando Competências) |
| 6 | 12.6 Planeamento orçamental de RH (integração com Payroll) |
| 7 | 12.7 Planeamento de sucessão (integração com Carreira, Evaluation e PDI) |
| 8 | 12.8 Cenários de força de trabalho |
| 9 | 12.9 Análise de produtividade (integração com Assiduidade) |
| 10 | Painel "Planeamento" no Dashboard RH, alertas via Automação, testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 9 abas existem, com estilo de cartão e filtros em pílula
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação
- [ ] Os dados reais (colaboradores, salários, estrutura) **não são alterados** por planos nem cenários
- [ ] Headcount, competências e custos reais vêm dos módulos existentes (sem duplicação de dados)
- [ ] Fluxo completo funciona: plano de efetivos → necessidades → requisição de vaga no Recrutamento → planeado vs. realizado
- [ ] Lacunas de competências reutilizam o catálogo do módulo Competências e geram apenas **sugestões** de formação/PDI/contratação
- [ ] Orçamento usa custos e regras de encargos do Payroll; valores em `Decimal`, sem taxas fixas no código
- [ ] Planos, orçamentos e cenários versionados, com aprovação e comparação entre versões
- [ ] Cenários em sandbox; promoção a plano só por ação explícita e aprovação
- [ ] Sucessão e cenários de redução com acesso restrito e auditoria; colaborador não vê o seu estatuto de sucessor por defeito
- [ ] Produtividade analisada ao nível de equipa/unidade, sem vigilância individual
- [ ] Cálculos no backend, com testes unitários e jobs assíncronos para cenários pesados
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; `Decimal` serializado de forma consistente no frontend

---

## 6. Primeiro comando para o Claude Code

> Lê `planeamento-forca-de-trabalho.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: Organization (posições, centros de custo), Users, Competências, Carreira, PDI, Evaluation, Payroll, Assiduidade, Recrutamento (requisições de vagas), Formação, Processos, Automação, Settings, Dashboard RH (painéis Headcount e Competências) e `lib/roles.ts`. Propõe o schema Prisma, a estrutura de módulos, o modelo de versionamento de planos e o mapa de integrações (fase 1) **antes de escrever código**, e lista qualquer alteração necessária em código existente. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
