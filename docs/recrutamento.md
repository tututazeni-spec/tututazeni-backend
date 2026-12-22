# Módulo: Recrutamento e Aquisição de Talentos (INNOVA)

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Plataforma HCM empresarial para o mercado angolano. Este módulo cobre todo o ciclo de recrutamento: da requisição da vaga à contratação e transferência para Onboarding/Core HR.

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` nas rotas públicas.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **IA:** Gemini Flash (já integrado) para triagem de CV e resumos.
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` local ao módulo (badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação).
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar
1. Começar por explorar o repositório (módulos existentes, `schema.prisma`, padrões de DTO, services e pages) e **seguir os mesmos padrões**.
2. Implementar **uma aba de cada vez**, pela ordem da secção 2. No fim de cada aba: lint, tipos e testes.
3. Não usar `any`. Valores monetários em `Decimal` (Prisma) e serializados como string/number de forma consistente no frontend.
4. Reutilizar o que existe: Users, Organization (departamentos, centros de custo), Evaluation, Onboarding, Automação (notificações), Settings (tenant).
5. Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
6. Auditoria: criar registo de auditoria em todas as alterações relevantes (quem, quando, antes/depois).
7. Verificações antes de concluir cada aba:
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`

### 0.4 Estrutura sugerida
```
backend/src/recruitment/
  recruitment.module.ts
  requisitions/  vacancies/  careers-portal/  candidates/  applications/
  cv-screening/  interviews/  assessments/  talent-pool/  offers/
  references/    analytics/
frontend/app/(dashboard)/recruitment/page.tsx
frontend/components/recruitment/
  requisitions/ vacancies/ careers/ candidates/ applications/ cv-screening/
  interviews/ assessments/ talent-pool/ offers/ references/ analytics/
```

---

## 1. Visão geral do módulo

Página única `recruitment/page.tsx` com **12 abas principais** (secção 2). Cada aba tem: cabeçalho com KPIs, filtros (pílula), listagem/quadro, modais de criação/edição e ações em massa onde fizer sentido.

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH | Tudo, incluindo configuração e analytics globais |
| Recrutador | Vagas, candidatos, candidaturas, entrevistas, testes, propostas (sem aprovação final) |
| Gestor requisitante | Criar requisições, ver as suas vagas, avaliar candidatos e entrevistar |
| Aprovador (finanças/direção) | Aprovar requisições e propostas |
| Entrevistador | Ver agenda e preencher fichas de avaliação |
| Candidato (externo) | Portal de carreiras: candidatar-se, acompanhar estado, aceitar proposta |

### 1.2 Entidades principais (Prisma, nomes indicativos)
`JobRequisition`, `RequisitionApproval`, `Vacancy`, `VacancyChannel`, `Candidate`, `CandidateDocument`, `CandidateConsent`, `Application`, `ApplicationStage`, `ApplicationStageHistory`, `CvScreening`, `Interview`, `InterviewParticipant`, `InterviewScorecard`, `Assessment`, `AssessmentInvite`, `AssessmentResult`, `TalentPool`, `TalentPoolMember`, `Offer`, `OfferNegotiation`, `ReferenceCheck`, `RecruitmentAuditLog`, `EmailTemplate`.

### 1.3 Ciclo de estados da candidatura
`Nova → Triagem → Entrevista RH → Teste → Entrevista Gestor → Proposta → Contratado`
Saídas: `Reprovado` (com motivo), `Desistiu`, `Banco de talentos`. Etapas **configuráveis** por vaga/tenant.

---

## 2. Abas

### 2.1 Requisição de vagas
**Objetivo:** solicitação e aprovação de novas contratações.

**Listagem:** código, título, departamento, gestor, nº de vagas, estado, prioridade, data limite, fase da aprovação. Filtros (pílula): Todas · Rascunho · Em aprovação · Aprovadas · Rejeitadas · Canceladas.

**KPIs:** requisições abertas, pendentes de aprovação, aprovadas no mês, tempo médio de aprovação.

**Modal "Nova requisição":**
- Título, departamento, centro de custo, localização
- Motivo: substituição (indicar colaborador substituído) · aumento de quadro · nova posição
- Nº de vagas, tipo de contrato, regime (presencial/remoto/híbrido)
- Faixa salarial, orçamento aprovado, data limite, prioridade
- Justificação e anexos

**Fluxo de aprovação:** gestor → RH → finanças → direção (configurável), com comentários, histórico e notificação a cada passo. Ações: aprovar, rejeitar (com motivo), devolver para ajustes, cancelar.

**Regra:** requisição aprovada gera uma ou mais vagas na aba 2.2 (botão "Criar vaga").

---

### 2.2 Gestão de vagas
**Objetivo:** publicação e acompanhamento de oportunidades.

**Campos da vaga:** código, título, descrição, missão, responsabilidades, requisitos obrigatórios e desejáveis, competências técnicas e comportamentais, idiomas, formação, experiência, benefícios, faixa salarial (visível/oculta), local, regime, tipo de contrato, data de abertura/encerramento, recrutador responsável, gestor, pipeline de etapas.

**Funcionalidades:**
- Estados: Rascunho · Publicada · Pausada · Fechada · Preenchida
- Publicação multicanal: portal de carreiras, portais de emprego, redes sociais, agências (registar canal e custo por canal)
- Perguntas eliminatórias e formulário de candidatura personalizado por vaga
- Duplicar vaga, partilhar link, vaga interna (só colaboradores) ou externa
- Quadro Kanban por vaga (ver 2.5) e resumo: nº de candidaturas, por etapa, dias em aberto

**KPIs:** vagas abertas, candidaturas totais, dias médios em aberto, vagas a expirar.

---

### 2.3 Portal de carreiras
**Objetivo:** página externa de oportunidades profissionais (rotas públicas com `@Public()`).

**Páginas públicas:**
- Lista de vagas com pesquisa e filtros (área, local, regime, contrato)
- Detalhe da vaga + botão "Candidatar-me"
- Formulário de candidatura: dados pessoais, upload de CV (PDF/DOCX), carta, portefólio, respostas às perguntas da vaga, **consentimento explícito (Lei n.º 22/11)**
- Candidatura espontânea e inscrição no banco de talentos
- Área do candidato (login simples ou link por e-mail): estado da candidatura, mensagens, agendamentos, testes, aceitação de proposta

**Configuração (no painel):** logótipo, cores, banner, texto "Sobre nós", domínio/slug do tenant, ativar/desativar portal, SEO básico.

**Requisitos:** responsivo e mobile-first, proteção anti-spam (rate limit + captcha), validação de ficheiros (tipo, tamanho), e-mail de confirmação automático.

---

### 2.4 Gestão de candidatos (ATS)
**Objetivo:** cadastro, perfis e acompanhamento de candidatos.

**Perfil do candidato:**
- **Pessoais:** nome, contactos, data de nascimento, nacionalidade, residência, BI/passaporte
- **Profissionais:** CV, histórico, formação, certificações, idiomas, competências (etiquetas)
- **Preferências:** pretensão salarial, disponibilidade, mobilidade
- **Origem:** portal, indicação, headhunter, redes sociais, agência
- **Consentimento:** data, finalidade, prazo de retenção, revogação
- **Documentos:** carta, portefólio, cadastro criminal, outros
- **Linha do tempo:** candidaturas, entrevistas, testes, comunicações, notas internas

**Funcionalidades:** pesquisa avançada (competências, local, experiência), etiquetas, deteção de duplicados (e-mail/BI), mesclar perfis, notas privadas, histórico de comunicações, exportação, anonimização e eliminação a pedido (direito ao esquecimento).

---

### 2.5 Gestão de candidaturas
**Objetivo:** receção, organização e avaliação de candidaturas.

**Vistas:** Kanban por etapa (arrastar e largar) · Lista · Por vaga.

**Ações por candidatura:** mover de etapa, reprovar (motivo obrigatório + modelo de e-mail), agendar entrevista, enviar teste, adicionar nota, atribuir pontuação, comparar candidatos (scorecards lado a lado), mover para banco de talentos.

**Ações em massa:** mover, reprovar, enviar e-mail/SMS/WhatsApp, atribuir etiquetas.

**Dados:** pontuação final, avaliações dos entrevistadores, histórico de movimentações (`ApplicationStageHistory`), tempo em cada etapa, alertas de candidaturas paradas (SLA).

**Comunicação:** modelos de e-mail/SMS/WhatsApp com variáveis (`{{nome}}`, `{{vaga}}`, `{{data}}`), histórico e notificações automáticas ao candidato e à equipa.

---

### 2.6 Triagem inteligente de CV
**Objetivo:** análise e organização de currículos com IA.

**Funcionalidades:**
- Extração automática de dados do CV (PDF/DOCX): contactos, experiência, formação, competências, idiomas → pré-preenche o perfil
- **Pontuação de adequação** (0–100) entre CV e requisitos da vaga, com justificação resumida (pontos fortes, lacunas)
- Perguntas eliminatórias: aplicação automática de regras
- Ranking de candidaturas por vaga e filtros por pontuação
- Sugestão de candidatos do banco de talentos para uma vaga nova
- Resumo do candidato em poucas linhas

**Regras éticas e legais (obrigatórias):**
- A IA **apoia, nunca decide**: reprovar/aprovar é sempre ação humana
- Não usar género, idade, estado civil, foto, etnia ou nacionalidade como critério de pontuação
- Mostrar sempre a justificação e permitir ao recrutador corrigir/anular a pontuação
- Registar versão do modelo, data e resultado (auditoria)
- Tratar falhas da API de IA sem bloquear o fluxo (fila + repetição)

---

### 2.7 Entrevistas
**Objetivo:** agendamento, avaliação e feedback.

**Agendamento:** tipo (RH, técnica, gestor, painel), data/hora, duração, modalidade (presencial, Zoom, Teams), local/link, entrevistadores, candidato. Verificação de conflitos de agenda, integração com calendário, convites e lembretes automáticos, reagendamento e cancelamento, autoagendamento pelo candidato (opcional).

**Ficha de avaliação (scorecard):** critérios configuráveis por vaga (técnico, comunicação, cultura, liderança…), nota por critério, comentários, recomendação (Avança / Talvez / Não avança), prazo para submissão.

**Feedback:** consolidação das avaliações de todos os entrevistadores, média ponderada, comparação entre candidatos, feedback para o candidato (modelo).

**Vistas:** calendário (semana/mês), lista, minhas entrevistas.

---

### 2.8 Testes de recrutamento
**Objetivo:** testes técnicos, psicológicos e comportamentais.

**Tipos:** técnico (questões, código, caso prático), psicométrico, comportamental, idiomas, lógica/aptidão.

**Funcionalidades:**
- Biblioteca de testes (criar, duplicar, versionar) com banco de questões
- Tipos de questão: escolha única/múltipla, verdadeiro/falso, resposta curta, upload de ficheiro, código
- Tempo limite, nota mínima, aleatorização de questões
- Convite por link único com validade; realização no portal do candidato
- Correção automática + correção manual para respostas abertas
- Resultados por candidato e comparação entre candidatos
- Associar testes a etapas do pipeline (envio automático ao entrar na etapa)

**Segurança:** link individual, expiração, registo de tentativas.

---

### 2.9 Banco de talentos
**Objetivo:** base de candidatos para futuras oportunidades.

**Funcionalidades:**
- Listas/pools por área, competência ou projeto
- Entrada automática (reprovados com bom perfil, candidaturas espontâneas, fim de processo) e manual
- Pesquisa por competências, experiência, local, etiquetas
- Indicações internas e **programa de referral** (registo de quem indicou e estado)
- Recrutamento interno: colaboradores com interesse em mobilidade/promoção (ligação a Carreira e PDI)
- Campanhas de reengajamento por e-mail
- **Gestão de consentimento e retenção:** alerta quando o prazo expira; pedir renovação ou eliminar

---

### 2.10 Propostas de emprego
**Objetivo:** cartas de oferta, negociação e aceitação.

**Campos da proposta:** candidato, vaga, cargo, departamento, salário, subsídios e benefícios, tipo de contrato, data de início, validade da proposta, condições especiais.

**Fluxo:** rascunho → aprovação interna (RH/finanças/direção) → envio → negociação (contrapropostas registadas) → aceite / recusada / expirada.

**Funcionalidades:** modelos de carta (PDF com logótipo e variáveis), assinatura eletrónica, alerta de expiração, motivo de recusa, validação de orçamento da requisição.

**Ao aceitar:** marcar candidatura como Contratado e **transferir dados para Onboarding e Core HR sem recadastro** (criar utilizador/colaborador e plano de onboarding a partir de template).

---

### 2.11 Verificação de referências
**Objetivo:** referências profissionais e validações.

**Funcionalidades:**
- Registo de referências (nome, empresa, cargo, contacto, relação)
- Pedido por e-mail com formulário/questionário e link único; registo manual de contacto telefónico
- Questionário configurável, resposta e parecer (positivo / reservas / negativo)
- Validações adicionais: identidade, formação, cadastro criminal, empregos anteriores
- Estado: Pendente · Em curso · Concluída · Sem resposta
- Bloqueio opcional da proposta até concluir verificações obrigatórias
- **Consentimento do candidato** antes de contactar referências

---

### 2.12 Analytics de recrutamento
**Objetivo:** tempo de contratação, custos e eficácia das fontes.

**KPIs e gráficos** (SVG, tema escuro/claro do dashboard):
- Time-to-fill e time-to-hire
- Custo por contratação (e custo por canal)
- Funil de conversão por etapa
- Eficácia por canal/fonte (candidaturas, contratações, custo)
- Taxa de aceitação de propostas
- Retenção nos primeiros meses e qualidade da contratação (desempenho pós-admissão, ligação a Evaluation)
- Diversidade e inclusão (apenas dados agregados e anonimizados)
- Vagas por departamento, recrutador e estado

**Filtros:** período, departamento, vaga, recrutador, canal. **Exportação** CSV/PDF.

---

## 3. Requisitos transversais

- **Conformidade legal (Lei n.º 22/11 – LPDP):** consentimento por finalidade, prazos de retenção configuráveis, acesso, retificação, eliminação e portabilidade; aproveitar o módulo de consentimentos já existente.
- **Auditoria:** log de todas as alterações sensíveis (estado, pontuação, proposta, dados pessoais).
- **Notificações:** integrar com o módulo de Automação (e-mail agora; WhatsApp one-way como evolução).
- **Integrações previstas:** Zoom/Teams (entrevistas), calendário, assinatura eletrónica, portais de emprego, LinkedIn, folha de salários.
- **Segurança:** validação de uploads, rate limit nas rotas públicas, dados sensíveis (BI, cadastro criminal) com acesso restrito por perfil.
- **Desempenho:** paginação no servidor, índices em `tenantId`, `status`, `vacancyId`, `candidateId`.
- **Acessibilidade e mobile:** portal de carreiras e área do candidato responsivos.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Schema Prisma + migrações + módulo base, permissões e auditoria |
| 2 | 2.1 Requisição de vagas + 2.2 Gestão de vagas |
| 3 | 2.4 Candidatos (ATS) + 2.5 Candidaturas (Kanban) |
| 4 | 2.3 Portal de carreiras (público) |
| 5 | 2.7 Entrevistas + 2.8 Testes |
| 6 | 2.6 Triagem inteligente de CV (Gemini) |
| 7 | 2.10 Propostas + 2.11 Referências + integração com Onboarding/Core HR |
| 8 | 2.9 Banco de talentos + 2.12 Analytics |
| 9 | Testes, revisão de segurança e conformidade, documentação |

---

## 5. Critérios de aceitação

- [ ] As 12 abas existem, com estilo de cartão e filtros em pílula
- [ ] Fluxo completo funciona: requisição → vaga → portal → candidatura → entrevista/teste → proposta → contratação → Onboarding
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Rotas públicas apenas no portal de carreiras (`@Public()`) com rate limit
- [ ] Consentimento registado em toda a candidatura; eliminação/anonimização funcional
- [ ] IA apenas como apoio, com justificação e registo de auditoria
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any` nem valores `Decimal` mal serializados

---

## 6. Primeiro comando para o Claude Code

> Lê `recrutamento.md`. Explora o repositório e propõe o schema Prisma e a estrutura de módulos (fase 1) **antes de escrever código**. Aguarda a minha confirmação e só depois implementa, aba a aba, pela ordem da secção 2.
