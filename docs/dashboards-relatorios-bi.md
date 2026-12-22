# Módulo: Dashboards, Relatórios e Business Intelligence — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (legislação, relatórios regulamentares, proteção de dados, moeda e fuso configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Camada transversal de **relatórios, análise e Business Intelligence (BI)** da plataforma HCM INNOVA. Não é dona dos dados: **lê** os dados dos restantes módulos (Users, Organization, Payroll, Assiduidade, Recrutamento, Formação, Evaluation, Saúde e Segurança, Relações Laborais, Planeamento, Atendimento de RH, etc.) e entrega relatórios, análises e indicadores consistentes. Os dashboards (14.1 a 14.4 e 14.10, ver 1.4) **já existem em grande parte** no módulo Dashboard RH; este módulo **complementa-os**, não os substitui.

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` apenas onde for estritamente necessário.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` ("cartão tipo B": badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação), no padrão dos painéis de `components/dashboard-rh/`.
- **Gráficos:** SVG no padrão do dashboard escuro/claro já aplicado à plataforma.
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar (importante)
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings e, sobretudo: **Dashboard RH (`components/dashboard-rh/`), analytics já existentes em cada módulo (ex.: Recrutamento 2.12, Planeamento 12.x, Assiduidade 8.12, Saúde e Segurança 10.9, Atendimento 13.6/13.8), Payroll, Evaluation, Competências, Formação, exportações já implementadas, Automação (agendamentos e notificações)**.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes, endpoints de analytics e convenções. Se algo existente tiver de ser alterado ou generalizado (ver 1.5), **parar e perguntar** antes de mexer.
3. **Propor primeiro:** camada de métricas, schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **uma aba de cada vez**, pela ordem da secção 4 (plano de execução). No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. Valores monetários em `Decimal` (Prisma), moeda base do tenant (Kwanza por defeito), com serialização consistente no frontend. Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito).
6. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
7. **Segurança de dados primeiro:** esta camada vê dados de todos os módulos. Segurança ao nível de linha e de campo é obrigatória (ver secção 3).
8. **Sem SQL livre para utilizadores.** O Report Builder trabalha sobre uma **camada semântica** (catálogo de conjuntos de dados e campos autorizados), nunca sobre as tabelas diretamente.
9. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/bi/
  bi.module.ts
  metrics/ (dicionário de métricas e camada semântica)
  datasets/  report-hub/  report-builder/  hr-analytics/  workforce-analytics/
  people-analytics/  turnover/  retention/  productivity/  regulatory/
  scheduling/  exports/  settings/
frontend/app/(dashboard)/bi/page.tsx
frontend/components/bi/
  report-hub/ report-builder/ hr-analytics/ workforce/ people/
  turnover/ retention/ productivity/ regulatory/
```

---

## 1. Visão geral do módulo

Página única `bi/page.tsx` com **9 abas principais**. A numeração segue a do documento funcional original.

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 14.5 | Report Hub | Central de relatórios de RH |
| 14.6 | Report Builder | Criação de relatórios personalizados |
| 14.7 | Analytics de RH | Análise de tendências e indicadores |
| 14.8 | Workforce Analytics | Análise da força de trabalho |
| 14.9 | People Analytics | Análise avançada de dados de pessoas |
| 14.11 | Análise de turnover | Rotatividade e causas de saída |
| 14.12 | Análise de retenção | Acompanhamento da retenção de talentos |
| 14.13 | Análise de produtividade | Indicadores de produtividade individual e coletiva |
| 14.14 | Relatórios regulamentares | Relatórios exigidos por entidades competentes |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH (gestor de BI) | Configuração, dicionário de métricas, catálogo de dados, todos os relatórios, relatórios regulamentares |
| Analista de RH | Criar relatórios e análises sobre os conjuntos de dados que lhe forem autorizados |
| Direção | Relatórios e análises agregadas; aprovação de relatórios regulamentares, quando aplicável |
| Finanças | Relatórios de custos e orçamento; consumo de dados de Payroll conforme permissão |
| Gestor / chefia | Relatórios e indicadores **apenas da sua equipa/área**, com os campos permitidos |
| Colaborador | Sem acesso a BI; acesso apenas a relatórios pessoais já existentes noutros módulos |
| Auditor | Leitura, logs e relatórios regulamentares |

**Regra-chave:** o perfil define **quais conjuntos de dados** pode usar, **que linhas** (escopo organizacional) vê e **que campos** (ex.: salário, saúde) estão visíveis ou mascarados.

### 1.2 Entidades principais (Prisma, nomes indicativos)
`BiSettings`, `MetricDefinition` (dicionário de métricas), `MetricVersion`, `DatasetDefinition`, `DatasetField` (com classificação de sensibilidade), `DatasetAccessPolicy`, `Report`, `ReportVersion`, `ReportCategory`, `ReportParameter`, `ReportRun` (execução e histórico), `ReportSchedule`, `ReportShare`, `ReportFavorite`, `SavedView`, `AnalysisDefinition`, `AnalyticsSnapshot` (fotografias periódicas), `TurnoverRecord` (motivos de saída, se ainda não existir), `RetentionRiskModel`, `RetentionRiskScore`, `ProductivityMetricLink`, `RegulatoryReportTemplate`, `RegulatoryReportRun`, `RegulatoryReportSubmission`, `ExportLog`, `BiAuditLog`.

### 1.3 Princípios do módulo
- **Uma única definição por indicador:** "rotatividade", "headcount", "absentismo" têm **uma só fórmula** no **dicionário de métricas** (`MetricDefinition`), versionada, usada por todos os dashboards e relatórios. Nunca recalcular o mesmo indicador de formas diferentes em sítios diferentes.
- **Camada semântica, não tabelas cruas:** conjuntos de dados curados, com nomes de negócio, relações e regras de acesso.
- **Agregado por defeito:** análises mostram grupos; o detalhe individual exige perfil e finalidade.
- **Consistência com o realizado nos módulos:** onde um módulo já tem os seus KPIs, o BI **liga-se à mesma fonte/fórmula**, não cria números divergentes.
- **Apoio à decisão, não decisão automática:** previsões e alertas são indicativos, explicáveis e revistos por humanos.
- **Desempenho protegido:** relatórios e análises pesados não correm contra as tabelas transacionais em tempo real; usam *snapshots*, vistas pré-calculadas e jobs assíncronos.

### 1.4 Âmbito e relação com os dashboards existentes
- As secções **14.1 a 14.4 e 14.10** do documento funcional **não fazem parte deste ficheiro**. Presume-se que correspondam a dashboards já existentes (ex.: executivo, headcount, desempenho, formação, presenças no Dashboard RH). **Confirmar com o utilizador** o que são e **não duplicar**.
- Os painéis existentes continuam a ser a **porta de entrada**: cada painel pode ter ligação "Ver relatório completo" para as abas deste módulo.
- Os KPIs dos novos painéis (Planeamento, Atendimento de RH, Saúde e Segurança) devem usar o **dicionário de métricas** quando este existir.

### 1.5 Atenção: sobreposições e decisões a confirmar (perguntar antes de alterar o que existe)
1. **Análise de produtividade (14.13) vs. Planeamento (12.9):** a 12.9 já define produtividade **ao nível de equipa/unidade**, sem vigilância individual. A 14.13 pede "individual e coletiva". Regra: a parte **coletiva reutiliza as métricas e dados da 12.9**; a parte **individual** só usa **dados já existentes e legítimos** (resultados de avaliação de desempenho, objetivos/metas atingidos, assiduidade própria), com **acesso restrito**, finalidade clara e **sem monitorização contínua de atividade** (ver 14.13). **Propor e perguntar** como equilibrar antes de implementar.
2. **Rotatividade (14.11):** o headcount, saídas e rotatividade básica já existem em 12.2 (Headcount) e no painel Headcount. A 14.11 aprofunda causas e padrões; **reutilizar as definições**, não recalcular em paralelo.
3. **Analytics do Recrutamento (2.12), Assiduidade (8.12), Saúde (10.9) e Atendimento (13.6/13.8):** continuam a ser a fonte dos seus indicadores; esta camada **consolida e cruza**, não substitui.
4. **Relatórios regulamentares (14.14) vs. Payroll:** se o Payroll já gera ficheiros/mapas para segurança social, impostos ou outras entidades, **reutilizar** essa geração e acrescentar apenas o catálogo, calendário de prazos, validações e histórico de submissões.
5. **Motivos de saída:** se existir um fluxo de desligamento/entrevista de saída, usar os seus dados; se não existir, propor o **mínimo necessário** (campos de motivo na saída) e **perguntar antes** de alterar o módulo que gere saídas.
6. **Exportações:** reutilizar o mecanismo de exportação existente (PDF/Excel/CSV), se houver.

### 1.6 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Users / Organization** | Dimensões (colaborador, departamento, cargo, local, centro de custo, hierarquia) e escopo de acesso por equipa |
| **Payroll** | Custos de pessoal, encargos, remunerações (campos sensíveis mascarados por perfil); geração de mapas regulamentares |
| **Assiduidade (8.x)** | Presenças, absentismo, horas extra, banco de horas |
| **Recrutamento (2.x)** | Funil, tempos de contratação, custo por contratação, fontes |
| **Formação / Cursos / Trainings** | Participação, conclusão, horas de formação, efetividade |
| **Evaluation / Evaluation 360º / Competências / Carreira / PDI** | Desempenho, competências, potencial, progressão (agregado; individual restrito) |
| **Saúde e Segurança (10.x)** | Acidentes, indicadores de segurança, conformidade (apenas agregados; **nunca dados clínicos**) |
| **Relações Laborais (11.x)** | Apenas contagens agregadas anónimas (ex.: processos por tipo); **nunca conteúdo, identidades ou denúncias** |
| **Planeamento (12.x)** | Headcount planeado vs. realizado, orçamento, cenários |
| **Atendimento de RH (13.x)** | SLA, volume, satisfação |
| **Automação** | Agendamento e distribuição de relatórios, alertas de indicadores |
| **Settings** | Moeda, ano fiscal, calendário, parâmetros de BI |
| **Dashboard RH** | Painéis existentes como porta de entrada e consumidores do dicionário de métricas |
| **IA / Gemini Flash** | Opcional: resumo em linguagem natural dos dados agregados e sugestão de relatórios; **nunca dados individuais** |

---

## 2. Abas

### 14.5 Report Hub
**Objetivo:** central de relatórios de RH.

**Funcionalidades:**
- **Catálogo de relatórios** (`Report`) organizado por categoria (Pessoas, Remuneração, Assiduidade, Recrutamento, Formação, Desempenho, Saúde e Segurança, Relações Laborais agregadas, Planeamento, Atendimento, Regulamentares) e por módulo de origem
- **Relatórios padrão** fornecidos de origem (editáveis apenas por cópia) e **relatórios personalizados** (14.6) criados pela empresa, no mesmo catálogo
- **Pesquisa, etiquetas, favoritos, recentes e mais usados**; filtros em pílula por categoria e tipo
- **Execução com parâmetros** (`ReportParameter`): período, departamento, local, cargo, estado, comparação com período anterior; valores por defeito e vistas guardadas (`SavedView`)
- **Visualização no ecrã** (tabela, gráficos) e **exportação** (PDF, Excel, CSV) respeitando permissões
- **Agendamento** (`ReportSchedule`): periodicidade, destinatários, formato, via Automação; entrega por **ligação segura** (não anexar ficheiros com dados sensíveis a e-mails)
- **Partilha** (`ReportShare`): com utilizadores, perfis ou equipas, com validade e permissão de leitura/execução
- **Histórico de execuções** (`ReportRun`): quem correu, quando, com que parâmetros, e **quem exportou** (auditoria)
- **Descrição e dicionário:** cada relatório mostra o que mede, fonte de dados, definição das métricas e data da última atualização
- **Permissões por relatório** e por conjunto de dados; relatórios invisíveis a quem não tem acesso

**KPIs:** relatórios disponíveis, mais executados, agendados ativos, execuções no mês.

---

### 14.6 Report Builder
**Objetivo:** criação de relatórios personalizados.

**Funcionalidades:**
- **Assistente visual** sem código: escolher **conjunto de dados** (da camada semântica), campos, filtros, agrupamentos, ordenação, totais e subtotais, campos calculados simples e métricas do dicionário
- **Visualizações:** tabela, tabela dinâmica (pivot), barras, linhas, áreas, circular, dispersão, mapa de calor, indicador (KPI); pré-visualização em tempo real com amostra
- **Filtros dinâmicos** (parâmetros para quem executa) e filtros fixos
- **Cruzamento entre conjuntos de dados** apenas por relações pré-definidas e autorizadas (ex.: colaborador × departamento × presenças)
- **Controlo de acesso integrado:** o relatório **herda** as regras de linha e de campo de quem o executa; campos sensíveis aparecem mascarados ou ocultos conforme o perfil (**o criador não consegue "contornar" permissões**)
- **Guardar, versionar e publicar** (`ReportVersion`): rascunho → publicado no Report Hub; histórico e restauro como nova versão
- **Modelos e duplicação:** partir de um relatório padrão
- **Layout de impressão/PDF:** cabeçalho com logótipo e cores do tenant, paginação, rodapé com data e utilizador
- **Limites de segurança e desempenho:** máximo de linhas, tempo limite, execução assíncrona para grandes volumes, avisos de relatório pesado
- **Sem SQL livre:** modo avançado, se existir, apenas com expressões seguras sobre campos autorizados (lista branca)

**Nota:** relatórios que combinem campos de **elevada sensibilidade** (salário, saúde, disciplinar) exigem permissão explícita e ficam sinalizados no catálogo.

**KPIs:** relatórios personalizados criados, execuções, relatórios mais usados, tempo médio de execução.

---

### 14.7 Analytics de RH
**Objetivo:** análise de tendências e indicadores.

**Funcionalidades:**
- **Painel de indicadores-chave de RH** baseado no **dicionário de métricas**: headcount, rotatividade, absentismo, custo de pessoal, tempo de contratação, horas de formação, conclusão de avaliações, satisfação do atendimento, índices de segurança
- **Tendências temporais:** mensal, trimestral, anual, com comparação com período homólogo, metas e médias móveis
- **Comparações:** entre departamentos, locais, funções, períodos; ranking e *benchmark* interno
- **Decomposição (drill-down):** do indicador global para departamento, equipa e dimensões (tipo de contrato, antiguidade, faixa etária **apenas em agregado**)
- **Metas e semáforos:** metas por indicador, alertas quando ultrapassam limites (via Automação)
- **Anotações:** eventos relevantes (reorganização, campanha, mudança de política) assinalados no gráfico
- **Resumo em linguagem natural (opcional, IA):** destaques e variações significativas, **com dados agregados apenas**, desativável por tenant
- **Painéis guardados** por perfil e partilháveis; exportação

**Regra:** esta aba **não recalcula** indicadores já definidos noutros módulos: usa as mesmas fórmulas; mostra a definição de cada indicador (ícone de ajuda).

**KPIs:** número de indicadores monitorizados, indicadores fora da meta, variação face ao período anterior.

---

### 14.8 Workforce Analytics
**Objetivo:** análise da força de trabalho.

**Funcionalidades:**
- **Composição da força de trabalho:** por departamento, cargo, local, tipo de contrato, nível, antiguidade, faixa etária, género e outras dimensões **apenas em agregado** e com **número mínimo de pessoas por grupo**
- **Dinâmica:** admissões, saídas, transferências, promoções, mobilidade interna e fluxos entre unidades (diagrama de fluxo/Sankey, se viável)
- **Estrutura:** amplitude de controlo (gestor × subordinados), camadas hierárquicas, rácios (ex.: pessoal de apoio / operacional)
- **Custo e distribuição salarial (agregado):** massa salarial por área, distribuição por bandas, equidade salarial (comparações por função e nível, em agregado), **acesso restrito a perfis autorizados**
- **Tempo e disponibilidade:** absentismo, horas extra, banco de horas, ocupação (ligação a Assiduidade)
- **Demografia e sucessão (agregado):** pirâmide etária, pessoas próximas da reforma, concentração de conhecimento crítico (ligação a 12.7)
- **Diversidade e inclusão** (apenas indicadores agregados e anonimizados; nenhum perfilamento individual)
- **Fotografias históricas** (`AnalyticsSnapshot`, aproveitando `HeadcountSnapshot` de 12.2, se existir) para análise de evolução
- Filtros em pílula e comparação entre períodos

**KPIs:** headcount total e FTE, antiguidade média, idade média, rácio gestor/colaborador, massa salarial.

---

### 14.9 People Analytics
**Objetivo:** análise avançada de dados de pessoas.

**Funcionalidades:**
- **Análises exploratórias cruzadas:** relação entre dimensões de RH (ex.: formação × desempenho, antiguidade × saída, horas extra × absentismo, satisfação × rotatividade), em **agregado**
- **Correlações e segmentação** com indicação de significância e **aviso explícito de que correlação não implica causalidade**
- **Modelos descritivos e explicativos:** importância de fatores, comparação de grupos, séries temporais e previsão simples de tendência
- **Análises guardadas** (`AnalysisDefinition`) reutilizáveis, versionadas e partilháveis; resultados com data, parâmetros e versão dos dados
- **Biblioteca de perguntas de negócio** (modelos prontos): "Que fatores se associam à saída nos primeiros 12 meses?", "Onde a formação teve mais efeito?", "Que equipas têm maior sobrecarga?"
- **Resumo e interpretação assistidos por IA (opcional):** explica o resultado em linguagem simples, **sobre dados agregados**, sem enviar dados individuais a APIs externas
- **Exportação** de resultados agregados

**Salvaguardas éticas (obrigatórias):**
- Análises **só a nível de grupo**, com **número mínimo de pessoas** por célula (configurável) e supressão automática de grupos pequenos
- **Atributos protegidos** (género, etnia, religião, saúde, filiação sindical, orientação, etc.) **nunca** entram como variável em modelos que influenciem decisões sobre pessoas, e só aparecem como dimensão de **análise de equidade agregada**
- **Dados clínicos, disciplinares individuais, denúncias e filiação sindical individual** não estão disponíveis neste módulo
- Nenhuma previsão individual é usada para decisões automáticas sobre pessoas

**KPIs:** análises guardadas, análises executadas, descobertas assinaladas, modelos ativos.

---

### 14.11 Análise de turnover
**Objetivo:** rotatividade e causas de saída.

**Funcionalidades:**
- **Taxa de rotatividade** (definida no dicionário de métricas: total, voluntária, involuntária, precoce nos primeiros X meses, funcional e disfuncional), por período, departamento, cargo, local, gestor (agregado), antiguidade e tipo de contrato
- **Causas de saída** (`TurnoverRecord`): motivo principal e secundários (remuneração, carreira, gestão, ambiente, saúde/família, condições de trabalho, reforma, fim de contrato, despedimento, outros), listas **configuráveis**; integração com entrevista de saída, se existir
- **Padrões:** momentos críticos (ex.: picos aos 6 e 12 meses), sazonalidade, equipas com saídas recorrentes, relação com variáveis agregadas (salário relativo, formação, ausências, promoções)
- **Custo da rotatividade:** estimativa (recrutamento, formação, perda de produtividade, indemnizações) com pressupostos editáveis; valores em `Decimal`
- **Perda de talento crítico:** saídas em posições críticas e de alto desempenho (agregado), ligação a sucessão (12.7)
- **Comparação** com metas internas e períodos anteriores
- **Fluxo de saída:** se não existir fluxo de desligamento, propor o mínimo (motivo, data, destino) e **perguntar antes de alterar** o módulo existente
- Relatórios e exportação

**Privacidade:** motivos individuais ficam visíveis apenas a RH autorizado; gestores veem apenas agregados e com mínimo de ocorrências por grupo.

**KPIs:** rotatividade total/voluntária, rotatividade precoce, custo estimado, principais causas, saídas de talento crítico.

---

### 14.12 Análise de retenção
**Objetivo:** acompanhamento da retenção de talentos.

**Funcionalidades:**
- **Taxa de retenção** por coorte (ex.: admitidos num período e retidos aos 6/12/24 meses), por departamento, função, nível, fonte de recrutamento e gestor (agregado)
- **Curvas de sobrevivência** e tempo médio de permanência
- **Retenção de grupos-chave:** talentos de alto desempenho/potencial e posições críticas (ligação a Evaluation e 12.7), em **agregado** por defeito
- **Fatores de retenção e de risco (agregados):** satisfação, desenvolvimento/formação, mobilidade interna, remuneração relativa, carga de trabalho, absentismo, tempo desde a última promoção
- **Indicadores de alerta precoce ao nível de equipa/unidade** (ex.: equipas com sinais combinados de risco), com explicação dos fatores
- **Risco individual de saída (opcional, desativado por defeito):**
  - ativação **explícita pelo tenant**, com base legal e informação aos colaboradores
  - modelo **explicável** (mostra os fatores), **sem atributos protegidos**, auditável e testado quanto a enviesamento
  - resultado visível **apenas a RH autorizado**, **nunca** ao gestor por defeito nem usado para decisões negativas (promoção, avaliação, despedimento)
  - serve **só** para desencadear conversas de apoio e ações de retenção, com revisão humana
- **Ações de retenção:** plano por equipa/grupo (conversas de carreira, desenvolvimento, ajustes), acompanhamento e **efeito medido** (antes/depois)
- **Inquéritos de retenção/estadia** (reutilizar o motor de surveys), resultados agregados com mínimo de respostas
- Relatórios e exportação

**Regra:** este módulo **apoia a retenção**, não vigia pessoas. Qualquer previsão individual é indicativa e sujeita a decisão humana.

**KPIs:** retenção a 12 meses, retenção de talentos-chave, tempo médio de permanência, equipas em alerta, eficácia das ações.

---

### 14.13 Análise de produtividade
**Objetivo:** indicadores de produtividade individual e coletiva.

**Atenção:** ver 1.5 (sobreposição com 12.9). **Perguntar antes de implementar** o equilíbrio individual/coletivo.

**Nível coletivo (equipas, departamentos, unidades):**
- **Reutilizar** as métricas, rácios e dados da 12.9 e dos módulos operacionais: resultado por FTE, custo de pessoal / receita, utilização da capacidade, evolução vs. meta
- Comparação entre equipas, locais e períodos; fatores explicativos agregados (absentismo, rotatividade, formação, horas extra, composição da equipa)
- Painéis e relatórios no padrão `StatCard` e gráficos SVG

**Nível individual (apenas com dados legítimos já existentes):**
- Fontes permitidas: **avaliações de desempenho**, **objetivos/metas e respetivo cumprimento** (Evaluation), **assiduidade própria**, formação concluída e resultados de projetos/tarefas **que o colaborador sabe que são medidos**
- **Não permitido:** monitorização contínua de atividade (teclas, ecrã, localização, tempo online, e-mails, mensagens), classificação automática de pessoas ou decisões automáticas
- **Visibilidade:** o colaborador vê os **seus** indicadores; a chefia direta vê os da equipa **apenas no âmbito da avaliação formal**; RH/Direção só em agregado ou com finalidade registada; resultados individuais **nunca** em rankings públicos
- Contextualização obrigatória (função, condições, período, comparação justa); aviso de limitações dos indicadores
- **Finalidade e transparência:** informar os colaboradores sobre o que é medido, porquê e como é usado (aviso e consentimento/registo, conforme a lei de proteção de dados)

**Funcionalidades comuns:** definição de métricas (`ProductivityMetricLink` liga a métricas da 12.9), metas, séries temporais, relatórios e exportação, **sem** nenhum automatismo disciplinar ou de remuneração.

**KPIs:** produtividade por FTE (coletivo), custo de pessoal / receita, cumprimento de metas (agregado), utilização da capacidade.

---

### 14.14 Relatórios regulamentares
**Objetivo:** relatórios exigidos por entidades competentes.

**Funcionalidades:**
- **Catálogo de relatórios regulamentares** (`RegulatoryReportTemplate`), **configurável por tenant** (sem exigências legais fixas no código): entidade destinatária, nome, periodicidade, prazo, formato (PDF, Excel, CSV, XML/ficheiro estruturado, conforme a entidade), campos obrigatórios e regras de validação. Exemplos de natureza (a validar pelo tenant): mapas de pessoal/quadro de pessoal, contribuições para a segurança social, impostos sobre rendimentos do trabalho, relatórios de saúde e segurança no trabalho, informação estatística sobre emprego
- **Reutilizar o Payroll** para ficheiros/mapas que a folha já gera (ver 1.5); esta aba acrescenta calendário, validação, aprovação e histórico
- **Calendário de obrigações:** prazos, responsáveis, estado (Por preparar · Em preparação · Em validação · Aprovado · Submetido · Rejeitado/Corrigir), alertas via Automação antes do vencimento
- **Geração** (`RegulatoryReportRun`) a partir de dados do período fechado, com parâmetros, **versão congelada dos dados** e totais de controlo
- **Validações automáticas:** campos obrigatórios, coerência (ex.: totais vs. Payroll/Users), duplicados, formatos; lista de erros e avisos com ligação ao registo de origem
- **Fluxo de aprovação:** preparação → validação → aprovação (RH/Finanças/Direção, conforme configuração) → submissão
- **Registo de submissão** (`RegulatoryReportSubmission`): data, responsável, comprovativo/recibo anexado, estado e observações; **a submissão eletrónica direta a portais oficiais fica fora do âmbito** (apenas geração do ficheiro e registo manual, salvo decisão contrária)
- **Histórico e retificações:** versões, relatórios retificativos com motivo, ligação ao original
- **Auditoria completa** e retenção conforme exigências legais (configurável)
- **Acesso restrito** a perfis autorizados; exportação com marca de água/identificação do utilizador quando contiver dados pessoais

**Regra:** a plataforma **apoia a preparação e controlo**; a responsabilidade pela conformidade e correção dos dados submetidos mantém-se na empresa. Modelos e formatos devem ser **validados contra as exigências em vigor das entidades**.

**KPIs:** obrigações do período, submetidas no prazo, em atraso, com erros de validação, retificações.

---

## 3. Requisitos transversais

- **Segurança ao nível de linha e de campo:** cada pedido de dados aplica (1) conjunto de dados autorizado, (2) escopo organizacional do utilizador, (3) mascaramento/ocultação de campos sensíveis. Implementar **no backend**, centralizado na camada semântica, nunca apenas no frontend.
- **Classificação de sensibilidade** dos campos (`DatasetField`): público interno · restrito · confidencial · altamente sensível. Dados clínicos, denúncias, conteúdo disciplinar individual e filiação sindical individual **não são expostos** a esta camada.
- **Anonimato estatístico:** número mínimo de pessoas por grupo (configurável) com supressão ou agrupamento automático de células pequenas, para evitar identificação indireta.
- **Proteção de dados (Lei n.º 22/11 – LPDP):** finalidade, minimização, base legal, informação aos titulares, retenção, direitos de acesso; avaliar necessidade de autorização/notificação à autoridade para tratamentos de análise de pessoas (validar).
- **Auditoria:** execuções, exportações, partilhas, alterações de relatórios, alterações de métricas e acesso a dados sensíveis, com utilizador, data e parâmetros.
- **Exportações:** controladas por permissão; registo de cada exportação; ligações com validade; exportações com dados pessoais identificáveis a partir de limiar configurável exigem justificação.
- **Desempenho:** *snapshots* periódicos, vistas pré-calculadas/materializadas, cache por escopo, execução assíncrona com estado de progresso, índices em `tenantId`, datas e dimensões; limites de linhas e tempo.
- **Qualidade de dados:** avisos de dados em falta ou inconsistentes (ex.: colaboradores sem departamento), indicadores de **frescura** (data da última atualização) em todos os relatórios.
- **IA (opcional):** apenas sobre dados agregados e anonimizados, desativável por tenant, com registo de auditoria e sem envio de dados pessoais identificáveis a APIs externas.
- **Mobile:** consulta de painéis, relatórios guardados e aprovações de relatórios regulamentares otimizada para telemóvel; a criação no Report Builder pode ser só desktop.
- **Acessibilidade:** gráficos com alternativa em tabela, cores com contraste adequado, navegação por teclado.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório, proposta de arquitetura da camada de métricas, schema Prisma, módulo base, permissões, auditoria e configuração (`BiSettings`) |
| 2 | **Dicionário de métricas e camada semântica** (conjuntos de dados, campos, classificação de sensibilidade, segurança ao nível de linha/campo) |
| 3 | 14.5 Report Hub (catálogo, execução, exportação, histórico) |
| 4 | 14.6 Report Builder |
| 5 | 14.7 Analytics de RH + 14.8 Workforce Analytics |
| 6 | 14.11 Análise de turnover + 14.12 Análise de retenção |
| 7 | 14.13 Análise de produtividade (após decisão sobre o equilíbrio individual/coletivo, ver 1.5) |
| 8 | 14.9 People Analytics |
| 9 | 14.14 Relatórios regulamentares (integração com Payroll) |
| 10 | Agendamentos e distribuição (Automação), ligação aos painéis do Dashboard RH, testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 9 abas existem (14.5 a 14.9 e 14.11 a 14.14), com estilo de cartão e filtros em pílula
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação; os painéis do Dashboard RH continuam a funcionar
- [ ] Existe **uma única definição** por indicador (dicionário de métricas), usada de forma consistente; sem números divergentes entre painéis e relatórios
- [ ] Report Builder sem SQL livre; trabalha sobre a camada semântica e **herda** permissões de linha e de campo de quem executa
- [ ] Campos sensíveis mascarados por perfil; dados clínicos, denúncias e filiação sindical individual **não** expostos
- [ ] Grupos pequenos suprimidos automaticamente (mínimo configurável) em todas as análises agregadas
- [ ] Execuções e exportações auditadas; relatórios agendados entregues por ligação segura
- [ ] People Analytics e Retenção sem atributos protegidos em modelos; previsão individual (se existir) desativada por defeito, explicável e sem decisões automáticas
- [ ] Produtividade individual sem monitorização contínua de atividade, com finalidade e transparência definidas
- [ ] Relatórios regulamentares configuráveis por tenant, com validações, aprovação, histórico e registo de submissão; reutilizam o Payroll onde já existe
- [ ] Cálculos pesados em jobs assíncronos com *snapshots*; relatórios não sobrecarregam as tabelas transacionais
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; `Decimal` serializado de forma consistente; sem valores legais fixos no código

---

## 6. Primeiro comando para o Claude Code

> Lê `dashboards-relatorios-bi.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: Dashboard RH (`components/dashboard-rh/`), analytics e KPIs de cada módulo (Recrutamento, Assiduidade, Saúde e Segurança, Planeamento, Atendimento de RH), Payroll (incluindo ficheiros/mapas regulamentares), Evaluation, Competências, Formação, Users, Organization, exportações, Automação, Settings e `lib/roles.ts`. Propõe a arquitetura da camada de métricas e da camada semântica, o schema Prisma, o modelo de segurança ao nível de linha e de campo, e o mapa de integrações (fase 1) **antes de escrever código**. Pergunta-me o que correspondem as secções 14.1 a 14.4 e 14.10 para não duplicares dashboards existentes, e como equilibrar a produtividade individual/coletiva (ver 1.5). Lista qualquer alteração necessária em código existente. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 4.
