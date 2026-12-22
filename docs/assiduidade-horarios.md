# Módulo: Gestão de Ausências, Assiduidade e Horários (Time & Attendance) — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Módulo de Time & Attendance da plataforma HCM para o mercado angolano. Cobre o registo de ponto, assiduidade, horários, turnos, horas extra, calendário de ausências, banco de horas, escalas e controlo de irregularidades. Os dados alimentam a **folha de salários** (payroll) e o **Dashboard RH** (painel Presenças).

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` apenas onde for estritamente necessário.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` local ao módulo (badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação).
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar
1. Explorar primeiro o repositório (Users, Organization, Settings, Payroll, Dashboard RH, Automação, Onboarding) e **seguir os padrões existentes** de DTOs, services e pages.
2. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
3. Não usar `any`. Horas e valores monetários com cuidado: guardar durações em **minutos (inteiro)** e valores em `Decimal`.
4. **Datas e fusos:** guardar timestamps em UTC e apresentar no fuso do tenant (Africa/Luanda por defeito, configurável em Settings). Nunca calcular dias de trabalho com datas locais "soltas".
5. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
6. Auditoria obrigatória em todas as correções manuais de ponto, aprovações e alterações de saldo.
7. **Regras legais configuráveis:** limites de horas normais, descanso, majorações de horas extra e feriados **não ficam fixos no código**. Criar uma configuração por tenant, para ser validada contra a Lei Geral do Trabalho em vigor em Angola.
8. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida
```
backend/src/attendance/
  attendance.module.ts
  time-clock/  attendance-records/  schedules/  shifts/  overtime/
  absence-calendar/  time-bank/  rosters/  attendance-control/  settings/
frontend/app/(dashboard)/attendance/page.tsx
frontend/components/attendance/
  time-clock/ attendance-records/ schedules/ shifts/ overtime/
  absence-calendar/ time-bank/ rosters/ attendance-control/
```

---

## 1. Visão geral do módulo

Página única `attendance/page.tsx` com **9 abas principais**. A numeração abaixo segue a do documento funcional original (as secções 8.5 a 8.7 não fazem parte deste ficheiro; ver 1.4).

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 8.1 | Registo de ponto | Entradas, saídas e intervalos |
| 8.2 | Gestão de assiduidade | Presenças, atrasos e faltas |
| 8.3 | Gestão de horários | Horários individuais e coletivos |
| 8.4 | Gestão de turnos | Escalas e rotação de turnos |
| 8.8 | Trabalho extraordinário | Registo e aprovação de horas extras |
| 8.9 | Calendário de ausências | Calendário individual e departamental |
| 8.10 | Banco de horas | Saldo, compensação e utilização de horas |
| 8.11 | Gestão de escalas | Planeamento de equipas e cobertura operacional |
| 8.12 | Controlo de assiduidade | Relatórios e alertas de irregularidades |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH | Tudo: configuração, correções, aprovações, relatórios globais |
| Gestor / chefia | Equipa: ver ponto e assiduidade, aprovar horas extra, justificar faltas, planear turnos e escalas |
| Colaborador | Registar o próprio ponto, ver o seu horário, saldo e calendário, submeter justificações e pedidos de horas extra |
| Payroll / Finanças | Ver e exportar dados fechados para a folha |
| Auditor | Leitura e logs |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`AttendanceSettings`, `WorkSchedule`, `WorkScheduleDay`, `ScheduleAssignment`, `Holiday`, `TimeClockDevice`, `TimeEntry` (marcação bruta), `AttendanceDay` (apuramento diário), `AttendanceJustification`, `ShiftTemplate`, `ShiftRotation`, `ShiftAssignment`, `ShiftSwapRequest`, `OvertimeRequest`, `TimeBankLedger`, `TimeBankCompensation`, `Roster`, `RosterSlot`, `CoverageRule`, `AttendanceAlert`, `AttendancePeriodClose`, `AttendanceAuditLog`.

### 1.3 Conceito-chave: marcação bruta vs. apuramento
- `TimeEntry` guarda **cada marcação tal como foi feita** (imutável; correções criam nova entrada com referência à original e motivo).
- `AttendanceDay` é o **resultado calculado** por dia/colaborador (horas trabalhadas, atraso, falta, extra, saldo), recalculável a qualquer momento enquanto o período não estiver fechado.
- `AttendancePeriodClose` bloqueia alterações num período fechado e envia os dados à folha de salários.

### 1.4 Integrações e âmbito
- **Folha de salários:** exportar horas extra, faltas, atrasos e descontos do período fechado.
- **Férias e licenças (secções 8.5 a 8.7 do documento funcional):** não fazem parte deste ficheiro. Se esses módulos existirem, **ler** deles (não duplicar) as férias, licenças e faltas justificadas, para o calendário (8.9), o apuramento (8.2) e as escalas (8.11). Se não existirem, deixar interfaces preparadas (`AbsenceProvider`) e usar apenas as justificações deste módulo.
- **Organization:** departamentos, hierarquia e gestores.
- **Automação:** envio de notificações e alertas.
- **Dashboard RH:** painel Presenças deve passar a consumir o apuramento diário.

---

## 2. Abas

### 8.1 Registo de ponto
**Objetivo:** entradas, saídas e intervalos.

**Ecrã do colaborador ("Marcar ponto"):**
- Relógio em tempo real, estado atual (Fora · Em trabalho · Em intervalo)
- Botões: **Entrada**, **Início de intervalo**, **Fim de intervalo**, **Saída** (só mostra a ação válida seguinte)
- Últimas marcações do dia e horas trabalhadas até ao momento
- Nota opcional por marcação

**Métodos de marcação (configuráveis por tenant/colaborador):**
- Web/telemóvel (com geolocalização opcional e raio permitido por local de trabalho)
- Terminal/QR code do local
- Importação de ficheiro de relógio biométrico (CSV) e API para dispositivos (`TimeClockDevice` com chave)
- Marcação manual por RH/gestor (com motivo obrigatório)

**Regras:**
- Sequência válida de marcações; deteção de marcações duplicadas (janela de segundos configurável)
- Marcação em falta → gera pendência para correção
- **Correção de ponto:** pedido do colaborador com justificação → aprovação do gestor → nova entrada ligada à original (nunca apagar a original)
- Registo de IP/dispositivo/localização como evidência (sujeito a consentimento e à Lei n.º 22/11)

**Vista de gestão:** tabela de marcações por dia (filtros em pílula: Todos · Em trabalho · Ausentes · Com pendências), correção em massa, exportação.

**KPIs:** presentes agora, marcações pendentes, correções por aprovar, marcações fora do local.

---

### 8.2 Gestão de assiduidade
**Objetivo:** presenças, atrasos e faltas.

**Apuramento diário (`AttendanceDay`)** com estados: Presente · Atraso · Saída antecipada · Falta justificada · Falta injustificada · Folga · Feriado · Férias/Licença · Incompleto.

**Cálculos (todos sobre o horário atribuído):**
- Horas trabalhadas, horas previstas, minutos de atraso, saída antecipada, tempo de intervalo
- Tolerâncias configuráveis (ex.: minutos de tolerância na entrada)
- Horas extra e saldo do dia (alimentam 8.8 e 8.10)

**Justificação de faltas e atrasos:**
- Colaborador submete motivo + anexo (atestado, declaração) → gestor/RH aprova ou rejeita
- Tipos de justificação configuráveis (com ou sem impacto remuneratório)
- Faltas injustificadas visíveis para a folha (desconto)

**Vistas:** diária (todos os colaboradores) · mensal por colaborador (folha de ponto) · por departamento.
**Ações:** recalcular período, justificar em massa, exportar folha de ponto (PDF/CSV), **fechar período** (bloqueia alterações e envia à folha).

**KPIs:** taxa de presença, taxa de absentismo, atrasos no mês, faltas injustificadas.

---

### 8.3 Gestão de horários
**Objetivo:** horários individuais e coletivos.

**Modelo de horário (`WorkSchedule`):**
- Nome, tipo (fixo · flexível · por turnos · tempo parcial · isenção de horário)
- Para cada dia da semana: hora de entrada, saída, intervalos (fixos ou flexíveis, pagos ou não), total de horas previstas
- Horário flexível: janela de entrada/saída e horas mínimas por dia/semana
- Tolerâncias, arredondamentos e regras de desconto de intervalo
- Vigência (data de início e fim)

**Atribuição:**
- **Coletiva:** por departamento, equipa, cargo, local de trabalho ou grupo
- **Individual:** exceções por colaborador, com data de início/fim e motivo
- Prioridade: individual > equipa > departamento > padrão da empresa
- Histórico de atribuições (nunca sobrescrever o passado)

**Feriados e dias especiais:** calendário de feriados nacionais (configurável por tenant, sem valores fixos no código), feriados locais/da empresa, pontes e encerramentos.

**Ações:** criar/duplicar/arquivar horário, pré-visualizar semana, atribuir em massa, detetar conflitos (colaborador com dois horários no mesmo período).

---

### 8.4 Gestão de turnos
**Objetivo:** escalas e rotação de turnos.

**Modelos de turno (`ShiftTemplate`):** nome, cor, hora de início e fim (suporta turnos que atravessam a meia-noite), intervalos, tipo (manhã · tarde · noite · folga · disponibilidade/prevenção), acréscimo noturno configurável.

**Rotação (`ShiftRotation`):**
- Ciclos configuráveis (ex.: sequência de N dias com turnos e folgas) e data de início por colaborador/equipa
- Geração automática de turnos para um intervalo de datas
- Regras de validação: descanso mínimo entre turnos, máximo de dias consecutivos, máximo de horas por semana (valores vindos da configuração legal)

**Gestão diária:**
- Atribuição manual de turno, alteração pontual, cancelamento
- **Troca de turnos:** colaborador A propõe troca com B → B aceita → gestor aprova; validação automática das regras de descanso
- Publicação da escala e notificação aos colaboradores (com antecedência mínima configurável)

**Vistas:** grelha semanal/mensal por equipa (linhas = colaboradores, colunas = dias, cores por turno), "Os meus turnos", alertas de violação de regras.

---

### 8.8 Trabalho extraordinário
**Objetivo:** registo e aprovação de horas extras.

**Origem das horas extra:**
- **Previstas:** pedido prévio do colaborador ou do gestor (`OvertimeRequest`)
- **Detetadas:** horas acima do horário apuradas automaticamente em 8.2 (ficam "pendentes de aprovação")

**Pedido:** colaborador, data, hora de início e fim, motivo/projeto, tipo de dia (útil, descanso, feriado, noturno), destino da compensação (**pagamento** ou **banco de horas**).

**Fluxo:** pedido → gestor → (RH, se exceder limite) → aprovado / rejeitado / devolvido, com comentário e histórico. Notificações a cada passo.

**Regras (configuráveis):**
- Limites diário, semanal, mensal e anual de horas extra por colaborador
- Majorações por tipo de dia/horário (percentagens em configuração, validadas contra a lei em vigor)
- Alerta quando o colaborador se aproxima do limite; bloqueio ou aprovação reforçada ao exceder
- Orçamento de horas extra por departamento (opcional)

**Integração:** horas aprovadas e destinadas a pagamento seguem para a folha no fecho do período; as destinadas a banco de horas geram lançamento em 8.10.

**KPIs:** horas extra no mês, custo estimado, pedidos pendentes, top departamentos/colaboradores.

---

### 8.9 Calendário de ausências
**Objetivo:** calendário individual e departamental.

**Vistas:**
- **Individual:** o meu calendário (ausências, feriados, folgas, turnos)
- **Equipa/departamento:** quem está ausente em cada dia (vista mês, semana e linha do tempo)
- **Empresa:** visão global para RH

**Conteúdo:** férias, licenças, faltas justificadas, baixas, formações/eventos (ligação aos módulos Formação e Eventos), feriados, folgas e dias de encerramento. Legenda por cor e filtros em pílula por tipo.

**Funcionalidades:**
- Deteção de **sobreposição e cobertura mínima**: alerta quando demasiados membros da equipa estão ausentes ao mesmo tempo
- Pesquisa por colaborador, departamento, tipo de ausência
- Marcação de ausência por RH/gestor (com motivo) e visualização de detalhe em modal
- Exportação (PDF/ICS) e sincronização com calendário externo (evolução)
- Privacidade: o colaborador comum vê apenas "Ausente" dos colegas, sem o motivo (ex.: baixa médica); o motivo é visível só a RH e ao gestor direto

**Nota:** as ausências de férias e licenças devem vir dos respetivos módulos via `AbsenceProvider` (ver 1.4).

---

### 8.10 Banco de horas
**Objetivo:** saldo, compensação e utilização de horas.

**Modelo:** livro de movimentos (`TimeBankLedger`) por colaborador, **imutável**: cada lançamento tem data, tipo (crédito · débito · ajuste · expiração), minutos, origem (horas extra, atraso, folga de compensação, ajuste manual), aprovador e observação. O saldo é a soma dos movimentos.

**Funcionalidades:**
- Saldo atual, saldo por período e extrato de movimentos
- **Crédito:** horas extra aprovadas destinadas a banco; trabalho em dia de descanso/feriado (conforme regra)
- **Débito:** pedido de folga de compensação, atrasos/saídas antecipadas compensados (se a política permitir)
- **Pedido de compensação** (`TimeBankCompensation`): colaborador pede folga/saída antecipada → gestor aprova → debita o saldo → aparece no calendário (8.9) e no apuramento (8.2)
- **Regras:** saldo mínimo e máximo (negativo permitido ou não), prazo de validade das horas, conversão de horas expiradas (pagamento ou perda, conforme política), fator de conversão por tipo de hora
- Ajuste manual por RH com motivo obrigatório e auditoria
- Fecho/transição de ano

**Alertas:** horas a expirar, saldo acima do máximo, saldo negativo.

**KPIs:** saldo total da empresa, colaboradores com saldo elevado/negativo, horas a expirar.

---

### 8.11 Gestão de escalas
**Objetivo:** planeamento de equipas e cobertura operacional.

**Diferença face a 8.4:** os turnos (8.4) definem *o que é* cada turno e as rotações; as escalas (8.11) planeiam *quantas pessoas, em que posto e com que competências* são necessárias para cobrir a operação.

**Funcionalidades:**
- **Regras de cobertura (`CoverageRule`):** por departamento/posto/dia/faixa horária, mínimo e máximo de pessoas, competências ou funções obrigatórias
- **Planeamento da escala (`Roster`):** grelha por período, atribuição de colaboradores a postos/turnos (arrastar e largar), versões em rascunho e publicada
- **Sugestão automática:** propor escala que cumpra cobertura, descanso legal, preferências, ausências aprovadas e equidade (rotação justa de fins de semana/noites)
- **Indicadores de cobertura em tempo real:** verde (coberto), amarelo (abaixo do ideal), vermelho (descoberto)
- **Gestão de lacunas:** sugerir substitutos disponíveis, abrir "vaga de turno" que colaboradores elegíveis podem aceitar
- **Disponibilidade e preferências** dos colaboradores (opcional)
- Publicação, notificação e histórico de versões

**KPIs:** taxa de cobertura, turnos descobertos, horas extra geradas por falta de cobertura, equidade entre colaboradores.

---

### 8.12 Controlo de assiduidade
**Objetivo:** relatórios e alertas de irregularidades.

**Alertas automáticos (`AttendanceAlert`, regras configuráveis):**
- Atrasos recorrentes (N no período)
- Faltas injustificadas consecutivas ou acima do limite
- Marcações em falta ou incompletas
- Marcações suspeitas: fora do local, horário improvável, dispositivo desconhecido, padrões repetidos
- Excesso de horas extra ou violação de descanso mínimo
- Banco de horas a expirar ou fora dos limites
- Notificação ao gestor/RH (e ao colaborador, quando aplicável) via Automação, com estado: Novo · Em análise · Resolvido · Ignorado (com motivo)

**Relatórios (filtros: período, departamento, colaborador, tipo):**
- Folha de ponto individual e por departamento
- Absentismo (taxa, motivos, evolução)
- Atrasos e saídas antecipadas
- Horas extra e custos
- Evolução do banco de horas
- Cumprimento de horário e cobertura
- Ranking de assiduidade por departamento
- Mapa de calor de ausências por dia da semana
- Exportação PDF/CSV/Excel e relatório para fecho da folha

**Gráficos (SVG, tema do dashboard):** tendência de presença, absentismo por departamento, atrasos por dia da semana, horas extra por mês.

**Regra importante:** os alertas **sinalizam, não sancionam**. Nenhuma ação disciplinar ou desconto é aplicada automaticamente; exige decisão humana e fica registada.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** informar o colaborador sobre o registo de ponto e geolocalização, recolher apenas o necessário, limitar acesso por perfil, definir prazos de retenção dos registos e permitir exportação dos próprios dados. Aproveitar o módulo de consentimentos existente. Biometria só com base legal clara e consentimento.
- **Auditoria:** log de todas as correções de ponto, aprovações, ajustes de saldo, fechos e reaberturas de período.
- **Fecho de período:** apenas RH; reabertura com motivo e aprovação reforçada, também auditada.
- **Notificações:** integrar com Automação (e-mail, notificação na app; WhatsApp one-way como evolução).
- **Desempenho:** paginação no servidor, índices em `tenantId`, `employeeId`, `date`, `status`; apuramento em lote por período (job em fila) para equipas grandes.
- **Offline/instabilidade:** a marcação via telemóvel deve tolerar falhas de rede (guardar localmente e sincronizar, mantendo o timestamp original e sinalizando-o).
- **Acessibilidade e mobile:** "Marcar ponto", "Os meus turnos" e "O meu calendário" otimizados para telemóvel.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Schema Prisma, migrações, módulo base, configurações (`AttendanceSettings`, feriados) e auditoria |
| 2 | 8.3 Horários (base de todos os cálculos) |
| 3 | 8.1 Registo de ponto |
| 4 | 8.2 Gestão de assiduidade (apuramento, justificações, fecho de período) |
| 5 | 8.4 Turnos |
| 6 | 8.8 Trabalho extraordinário + 8.10 Banco de horas |
| 7 | 8.9 Calendário de ausências |
| 8 | 8.11 Escalas e cobertura |
| 9 | 8.12 Controlo, alertas e relatórios; integração com Payroll e Dashboard RH |
| 10 | Testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 9 abas existem, com estilo de cartão e filtros em pílula
- [ ] Fluxo completo funciona: horário → marcação → apuramento → justificação → horas extra/banco de horas → fecho de período → folha de salários
- [ ] Marcações brutas imutáveis; correções sempre com original, motivo e auditoria
- [ ] Regras legais (limites, majorações, descansos, feriados) 100% configuráveis, sem valores fixos no código
- [ ] Turnos que atravessam a meia-noite e mudanças de dia tratados corretamente
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Alertas apenas sinalizam; nenhuma sanção automática
- [ ] Calendário respeita a privacidade do motivo das ausências
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; durações em minutos e valores em `Decimal` serializados de forma consistente

---

## 6. Primeiro comando para o Claude Code

> Lê `assiduidade-horarios.md`. Explora o repositório (Users, Organization, Settings, Payroll, Dashboard RH) e propõe o schema Prisma e a estrutura de módulos (fase 1) **antes de escrever código**. Indica também como vais integrar com férias/licenças e com a folha de salários. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
