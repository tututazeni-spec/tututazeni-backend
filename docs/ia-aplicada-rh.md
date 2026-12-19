# Módulo: Inteligência Artificial aplicada ao RH (AI for HR) — INNOVA

> Ficheiro de especificação para o Claude Code. Lê-o por inteiro antes de escrever código.
> Idioma da interface, comentários de negócio e mensagens: **português europeu**.
> Mercado-alvo: **Angola** (legislação, proteção de dados, moeda e fuso configuráveis por tenant, nunca fixos no código).

---

## 0. Instruções para o Claude Code

### 0.1 Contexto
Camada de **inteligência artificial** da plataforma HCM INNOVA. A IA **apoia** pessoas de RH, gestores e colaboradores; **nunca decide** sobre pessoas. Todas as funcionalidades assentam numa **camada comum de IA** (ver 1.3) que centraliza fornecedores, privacidade, auditoria, validação humana, custos e segurança. Este módulo **liga-se aos módulos existentes** e reutiliza o que já existe (Ísis/IA Tutor, Gemini Flash, triagem de CV, base de conhecimento, analytics), sem criar sistemas paralelos.

### 0.2 Stack (respeitar o que já existe)
- **Backend:** NestJS (repo `innova`), PostgreSQL + Prisma, JWT com guard global e `@Public()` apenas onde for estritamente necessário.
- **Frontend:** Next.js 15 App Router (pasta `frontend`, repositório Git separado).
- **IA existente:** Gemini Flash já integrado (HR chatbot, resumos de PDI) e IA Tutor Ísis. **Rever como está integrado** e reutilizar/estender essa integração em vez de criar outra.
- **Design:** azul-marinho `#0F1F3D`, dourado `#D4A017`, fontes Plus Jakarta Sans/Inter, grelha de 8px.

### 0.2.1 Regras de UI (obrigatórias)
- **Abas principais:** estilo "cartão" (`TabsTrigger` com `border` + `bg-white` + `rounded-lg`; ativo via `data-[state=active]` com cor primary; `gap-2` no `TabsList`; `justify-center items-center`; largura mínima uniforme com `min-w`, `justify-center`, `text-center`).
- **Abas secundárias e filtros:** estilo "pílula" (grupo com fundo `bg-surface-sunken`, botões `rounded-full` sem borda, fundo branco só no ativo), dispostos em `flex-col`.
- **KPIs:** `StatCard` ("cartão tipo B": badge de ícone colorido, número grande, etiqueta discreta, `rounded-2xl`, hover com elevação).
- **Gráficos:** SVG no padrão do dashboard escuro/claro já aplicado à plataforma.
- **Sugestões de IA:** componente visual comum (`AiSuggestionCard`) com indicação clara "Sugestão de IA", justificação, grau de confiança e ações **Aceitar · Editar · Rejeitar** (com motivo opcional). Reutilizar o mesmo componente em todas as abas.
- Acesso por perfil através de `lib/roles.ts`.

### 0.3 Forma de trabalhar (importante)
1. **Rever antes de escrever.** Explorar o repositório (backend e frontend): `schema.prisma`, módulos, DTOs, services, guards, `lib/roles.ts`, componentes partilhados, Settings e, sobretudo: **integração atual com Gemini Flash, Ísis (IA Tutor), triagem de CV do Recrutamento (2.6), Biblioteca, Base de conhecimento (13.5), Evaluation, Competências, Carreira/PDI, Formação, Assiduidade, Payroll, Documentos/Certificados, Automação, Dashboard RH e BI (módulo 14), consentimentos (Lei n.º 22/11)**.
2. **Não alterar a estrutura existente.** Reutilizar padrões, nomes, componentes e convenções. Se algo existente tiver de ser alterado ou generalizado (ver 1.5), **parar e perguntar** antes de mexer.
3. **Propor primeiro:** arquitetura da camada comum de IA, schema Prisma, estrutura de módulos e mapa de integrações. Aguardar confirmação e só depois implementar.
4. Implementar **primeiro a camada comum de IA**, depois **uma aba de cada vez** pela ordem da secção 4. No fim de cada aba: lint, tipos e testes.
5. Não usar `any`. Datas em UTC, apresentadas no fuso do tenant (Africa/Luanda por defeito). Multi-tenant: todos os modelos têm `tenantId`; todas as queries filtram por tenant.
6. **Saídas de IA sempre validadas:** pedir resposta estruturada (JSON com esquema), validar no backend, rejeitar/repetir se inválida; nunca confiar em texto livre para ações.
7. **Verificações antes de concluir cada aba:**
   - Backend: `npm run lint:check`, `npm run format:check`, `npm run build`, `npm test`
   - Frontend: `npx eslint .`, `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run build`
8. **Testes de IA:** os testes automáticos usam um **fornecedor simulado (mock)**; nunca chamar a API real em testes.

### 0.4 Estrutura sugerida (adaptar à convenção real do repositório)
```
backend/src/ai-hr/
  ai-hr.module.ts
  core/ (gateway, providers, prompts, privacy, audit, suggestions, quotas, evaluation)
  hr-assistant/  recruitment/  learning/  performance/  skills/  talent/
  workforce/  sentiment/  documents/  knowledge/  career/  risk/  settings/
frontend/app/(dashboard)/ai-hr/page.tsx
frontend/components/ai-hr/
  core/ (AiSuggestionCard, AiBadge, ConsentNotice) 
  hr-assistant/ recruitment/ learning/ performance/ skills/ talent/
  workforce/ sentiment/ documents/ knowledge/ career/ risk/
```

---

## 1. Visão geral do módulo

Página única `ai-hr/page.tsx` com **12 abas principais**. Cada aba tem: estado (ativa/inativa por tenant), descrição do que faz e de que dados usa, painel de resultados e histórico de sugestões.

| Nº | Aba | Funcionalidade principal |
|---|---|---|
| 16.1 | AI HR Assistant | Assistente inteligente para RH |
| 16.2 | AI Recruitment | Apoio à triagem e organização de candidaturas |
| 16.3 | AI Learning Recommendations | Recomendações personalizadas de formação |
| 16.4 | AI Performance Insights | Identificação de padrões de desempenho |
| 16.5 | AI Skills Intelligence | Identificação e análise de competências |
| 16.6 | AI Talent Intelligence | Identificação de potenciais talentos |
| 16.7 | AI Workforce Analytics | Previsão de tendências da força de trabalho |
| 16.8 | AI Sentiment Analysis | Análise de sentimentos em feedback e pesquisas |
| 16.9 | AI Document Processing | Extração e classificação de dados de documentos |
| 16.10 | AI Knowledge Assistant | Pesquisa inteligente na documentação interna |
| 16.11 | AI Career Recommendations | Recomendações de desenvolvimento de carreira |
| 16.12 | AI Risk Detection | Identificação de padrões de risco, com validação humana |

### 1.1 Perfis de acesso
| Perfil | Permissões |
|---|---|
| Admin / RH (gestor de IA) | Governação: ativar/desativar funcionalidades por tenant, fornecedores, prompts, limites, auditoria, avaliação de enviesamento |
| Analista / Especialista de RH | Usar as abas relevantes ao seu trabalho; rever, aceitar, editar ou rejeitar sugestões |
| Recrutador | 16.2 e partes de 16.5/16.9 no âmbito das suas vagas |
| Gestor / chefia | Sugestões e insights **sobre a sua equipa** (16.3, 16.4, 16.11 em modo de apoio à conversa), 16.10 |
| Colaborador | Assistente (16.1/16.10), recomendações pessoais de formação e carreira (16.3/16.11), documentos próprios (16.9) |
| Auditor | Leitura de registos de IA, relatórios de enviesamento e configuração |

**Regra-chave:** a IA **herda as permissões de quem a usa**. Se o utilizador não pode ver um dado, a IA não o usa nem o devolve.

### 1.2 Entidades principais (Prisma, nomes indicativos)
`AiSettings`, `AiFeatureConfig` (por funcionalidade/tenant), `AiProviderConfig`, `AiPrompt`, `AiPromptVersion`, `AiRequestLog`, `AiSuggestion`, `AiSuggestionFeedback`, `AiConsentNotice`, `AiQuotaUsage`, `AiEvaluationRun`, `AiBiasReport`, `AiKnowledgeChunk` (com ACL), `AiConversation`, `AiConversationMessage`, `AiDocumentExtraction`, `AiExtractedField`, `AiSentimentBatch`, `AiSentimentTopic`, `AiForecast`, `AiRiskSignal`, `AiRiskReview`, `AiSkillInference`, `AiTalentSuggestion`, `AiCareerSuggestion`, `AiLearningSuggestion`, `AiAuditLog`.

### 1.3 Camada comum de IA (AI Core): construir primeiro
Todas as abas usam este núcleo, **nunca** chamam fornecedores diretamente.

1. **AI Gateway:** abstração de fornecedor (`AiProvider`). **Gemini Flash é o fornecedor por defeito** (já integrado); a arquitetura permite trocar/acrescentar sem mexer nas abas. Seleção de modelo por funcionalidade, tempos limite, repetição com recuo, *circuit breaker* e **degradação graciosa** (se a IA falhar, o módulo continua a funcionar sem ela).
2. **Registo de prompts versionado** (`AiPrompt`/`AiPromptVersion`): prompts fora do código espalhado, com versão, testes e comparação. Sem prompts construídos por concatenação ad hoc com dados do utilizador.
3. **Privacidade antes de enviar:**
   - **Minimização:** enviar apenas os campos necessários à tarefa
   - **Pseudonimização/redação:** substituir nomes, BI/passaporte, contactos, NIF, IBAN, endereços por marcadores antes do envio e repô-los na resposta, sempre que a tarefa o permitir
   - **Dados que nunca saem para fornecedores externos:** dados clínicos, denúncias, conteúdo disciplinar individual, filiação sindical individual, credenciais e documentos de identificação completos
   - **Aviso sobre planos gratuitos:** **verificar os termos do fornecedor.** Em planos gratuitos de algumas APIs de IA, o conteúdo pode ser usado para melhorar os produtos do fornecedor. Para dados pessoais de RH, **preferir plano pago com termos que excluam treino com os dados do cliente**, ou limitar o uso a dados anonimizados/agregados. Tornar isto **configurável por funcionalidade** (`dataClassification` máximo permitido por fornecedor).
4. **Controlo de acesso na IA:** a IA atua **como o utilizador** (mesmas permissões, escopo organizacional e segurança ao nível de linha e de campo). Recuperação de documentos (RAG) filtrada por ACL **antes** de chegar ao modelo.
5. **Validação humana (`AiSuggestion`):** toda a saída que possa afetar uma pessoa ou um registo é guardada como **sugestão** com estado `Proposta → Aceite / Editada / Rejeitada / Expirada`, autor da decisão, motivo e data. **Nada é aplicado automaticamente.**
6. **Explicabilidade:** cada sugestão inclui justificação em linguagem simples, fontes/dados usados (categorias), grau de confiança e limitações.
7. **Defesa contra injeção de instruções:** CVs, documentos, feedback e mensagens são **dados, não instruções**; delimitá-los, ignorar ordens nele contidas, não permitir que conteúdo de documentos acione ferramentas ou ações.
8. **Auditoria (`AiRequestLog`/`AiAuditLog`):** utilizador, funcionalidade, finalidade, categorias de dados enviadas (não o conteúdo sensível em bruto), fornecedor/modelo/versão do prompt, resultado, decisão humana, custo/tokens, duração. Retenção configurável.
9. **Quotas e custos:** limites por tenant, utilizador e funcionalidade; fila e *cache* de respostas repetíveis; processamento em lote assíncrono para tarefas pesadas; painel de consumo. **Respeitar os limites do plano do fornecedor** (ex.: plano gratuito), com fila e mensagens claras ao utilizador quando atingidos.
10. **Avaliação e enviesamento (`AiEvaluationRun`/`AiBiasReport`):** conjuntos de teste por funcionalidade, métricas de qualidade, monitorização de desvios entre grupos em funcionalidades que classifiquem/ordenem pessoas (16.2, 16.6), com relatórios periódicos.
11. **Interruptor de emergência:** desativar uma funcionalidade ou toda a IA por tenant, imediatamente, sem *deploy*.
12. **Transparência e consentimento (`AiConsentNotice`):** aviso claro aos utilizadores sobre o que a IA faz e com que dados; registo de aceitação quando exigido; direito de pedir revisão humana. Alinhado com o módulo de consentimentos (Lei n.º 22/11).
13. **Língua:** otimizar para português (variantes de Portugal e de Angola) e tolerar termos locais e mistura de línguas.
14. **Segurança:** chaves de API em segredos de ambiente, nunca no frontend nem em logs; limitação de pedidos por utilizador; validação de ficheiros enviados.

### 1.4 Princípios do módulo
- **A IA sugere, o humano decide.** Nenhuma contratação, rejeição, avaliação, promoção, sanção, despedimento, remuneração ou ação sobre pessoas é decidida ou executada pela IA.
- **Opt-in por funcionalidade e por tenant.** Tudo desativado por defeito até o Admin ativar (com leitura do aviso de impacto).
- **Sem atributos protegidos:** género, idade, etnia, religião, estado civil, saúde, deficiência, filiação sindical, orientação sexual, nacionalidade/naturalidade, fotografia e nome **não entram** como critério em nenhuma classificação ou ordenação de pessoas.
- **Sem vigilância:** a IA não analisa comunicações privadas (e-mails, chats), atividade contínua, localização ou biometria. Só usa dados que o colaborador sabe que existem para essa finalidade.
- **Agregado por defeito, individual com cautela:** análises de grupo com número mínimo de pessoas; individuais só onde a aba o prevê, com acesso restrito e finalidade clara.
- **Direito à revisão humana e à contestação** de qualquer sugestão que afete uma pessoa.

### 1.5 Atenção: sobreposições e decisões a confirmar (perguntar antes de alterar o que existe)
1. **Ísis / IA Tutor e HR chatbot existentes:** a aba 16.1 e a 16.10 devem **estender** a integração atual, não criar um segundo assistente. Propor como unificar (ex.: Ísis como interface única, com "modos" para colaborador e RH).
2. **Triagem inteligente de CV (Recrutamento 2.6):** a 16.2 é o **painel de governação e extensão** dessa funcionalidade (reutilizar o motor existente), não uma segunda triagem.
3. **Base de conhecimento (13.5) e Biblioteca:** a 16.10 indexa esses conteúdos; **não criar repositório novo**.
4. **Previsão de risco individual de saída (BI 14.12):** já está definida como opcional e desativada por defeito. A 16.7 e a 16.12 **não a ativam por outra via**; qualquer pontuação individual segue as mesmas salvaguardas.
5. **Competências e lacunas (12.4/12.5), Carreira/PDI, Formação:** a IA gera **sugestões** sobre esses módulos; as regras e dados mantêm-se lá.
6. **Dashboards e BI (módulo 14):** resultados de IA agregados podem ser expostos como métricas; usar o **dicionário de métricas** e a camada semântica, sem números divergentes.
7. **Provedor de IA e plano:** confirmar com o utilizador qual plano/termos usa hoje com o Gemini antes de enviar qualquer dado pessoal (ver 1.3, ponto 3).

### 1.6 Integrações com módulos existentes
| Módulo existente | Ligação |
|---|---|
| **Users / Organization** | Contexto organizacional, hierarquia e escopo de permissões |
| **Ísis (IA Tutor) / Gemini Flash** | Integração base a reutilizar e estender |
| **Recrutamento (2.x)** | 16.2 (triagem, resumos, geração de descrições e perguntas), 16.5, 16.9 (documentos de candidatos) |
| **Formação / Cursos / Trainings / Biblioteca** | 16.3, 16.10 |
| **Evaluation / 360º / Competências / Carreira / PDI** | 16.4, 16.5, 16.6, 16.11 (leitura; sugestões de volta por aprovação) |
| **Planeamento (12.x)** | 16.5 (lacunas), 16.6 (sucessão), 16.7 (previsões) |
| **BI (14.x)** | Resultados agregados e previsões como métricas; consumo do dicionário de métricas |
| **Assiduidade / Payroll** | Séries temporais agregadas para 16.7/16.12; deteção de anomalias (16.12) |
| **Saúde e Segurança (10.x)** | Apenas indicadores agregados e prazos de conformidade (16.12); **nunca dados clínicos** |
| **Relações Laborais (11.x)** | Apenas prazos e contagens agregadas anónimas; **nunca conteúdo, identidades ou denúncias** |
| **Atendimento de RH (13.x)** | 16.1 e 16.10 como primeiro nível; 16.8 sobre inquéritos de satisfação |
| **Documentos / Certificados** | 16.9 (extração e classificação), sem alterar o gerador de certificados |
| **Automação** | Notificações, lotes agendados e alertas de risco |
| **Consentimentos (Lei n.º 22/11)** | Avisos, base legal e registo de aceitação |
| **Settings** | Governação de IA (painel), fornecedores, limites |
| **Dashboard RH** | Painel opcional "IA em RH" (uso, qualidade, taxa de aceitação) |

---

## 2. Abas

### 16.1 AI HR Assistant
**Objetivo:** assistente inteligente para RH.

**Funcionalidades:**
- **Chat de apoio** para profissionais de RH (e modo para colaborador, ver 1.5): perguntas em linguagem natural sobre dados e processos **que o utilizador pode ver**
- **Consultas assistidas:** "quantos colaboradores têm formação obrigatória a vencer este mês?", "resumo do estado das requisições de vagas": a IA chama **ferramentas internas** (funções do backend com as permissões do utilizador), **nunca SQL livre**
- **Redação assistida:** rascunhos de comunicações, políticas, descrições de funções, cartas, atas e anúncios, em tom institucional e português europeu; o utilizador edita antes de usar
- **Resumos:** de processos, tickets, reuniões, relatórios e conversas (com dados que o utilizador pode ver)
- **Apoio a tarefas:** sugerir próximos passos de um processo, gerar listas de verificação, preparar modelos
- **Ações propostas:** a IA pode **preparar** uma ação (criar tarefa, abrir requisição, agendar reunião) como sugestão que o utilizador confirma; nunca executa sozinha
- **Citação de fontes:** respostas baseadas em documentos mostram a origem (ver 16.10)
- **Histórico de conversas** por utilizador, privado, com retenção configurável e opção de apagar
- **Limites claros:** a IA recusa e explica quando o pedido exige dados a que o utilizador não tem acesso, ou envolve decisões sobre pessoas

**KPIs:** conversas, tarefas assistidas, sugestões aceites, tempo poupado estimado, satisfação.

---

### 16.2 AI Recruitment
**Objetivo:** apoio à triagem e organização de candidaturas.

**Funcionalidades:**
- **Painel de governação** do motor de triagem do Recrutamento (2.6): ativar/desativar, critérios permitidos, versão do prompt/modelo, relatórios de qualidade e de enviesamento
- **Extração e resumo de CV**; **correspondência com a vaga** (pontos fortes, lacunas, justificação) como **sugestão de ordenação**
- **Organização:** agrupar candidaturas semelhantes, detetar duplicados, sugerir etiquetas e etapa
- **Geração assistida:** descrição de vaga, anúncio, perguntas eliminatórias e de entrevista com base nos requisitos, grelhas de avaliação
- **Resumo de entrevistas** a partir de notas do entrevistador (nunca gravações sem consentimento explícito e base legal)
- **Sugestão de candidatos do banco de talentos** para uma vaga nova
- **Comunicação:** rascunhos de mensagens aos candidatos

**Regras (obrigatórias):**
- **Nunca** rejeitar, aprovar ou mover candidatos automaticamente; o recrutador decide sempre
- **Excluir atributos protegidos e proxies evidentes** (nome, foto, idade, género, estado civil, nacionalidade, morada) da avaliação; anonimizar o CV antes do envio quando possível
- Mostrar sempre a justificação; o recrutador pode corrigir/anular a pontuação
- Relatórios periódicos de **enviesamento** por etapa (agregado)
- Candidato pode pedir **revisão humana** e informação de que foi usada IA no apoio à triagem (aviso no portal de carreiras)

**KPIs:** candidaturas processadas, tempo de triagem poupado, taxa de concordância do recrutador, desvios detetados.

---

### 16.3 AI Learning Recommendations
**Objetivo:** recomendações personalizadas de formação.

**Funcionalidades:**
- **Sugestões por colaborador** (visíveis ao próprio e, em modo de apoio, à chefia/RH): cursos, trilhas, leituras e eventos dos módulos **Cursos/Trainings/Biblioteca/Eventos**, com base em cargo, competências atuais, **lacunas** (12.5), objetivos do PDI, formações obrigatórias em falta (10.7) e interesses declarados
- **Justificação:** "porque recomendamos" (ex.: "ajuda a fechar a lacuna X, necessária para a função Y")
- **Sugestões agregadas por equipa/departamento:** necessidades de formação para planeamento anual (sem expor dados individuais)
- **Planos de aprendizagem** sugeridos (sequência, carga horária, prazos realistas)
- **Priorização:** obrigatória/regulamentar > necessária ao cargo > desenvolvimento
- **Feedback:** "útil / não útil", ocultar sugestão, para melhorar relevância
- **Inscrição por sugestão:** botão que leva ao fluxo existente de inscrições (nunca inscreve sozinha)
- **Conteúdo novo:** sugestão de temas em falta no catálogo (para o RH criar cursos)

**Regras:** recomendação não é obrigação; formações obrigatórias vêm sempre das regras do módulo respetivo, não da IA.

**KPIs:** recomendações geradas, taxa de adesão, lacunas fechadas, satisfação com as sugestões.

---

### 16.4 AI Performance Insights
**Objetivo:** identificação de padrões de desempenho.

**Funcionalidades:**
- **Padrões agregados** a partir de avaliações, objetivos e feedback 360º: tendências por equipa/departamento, dimensões mais fortes/fracas, evolução ao longo dos ciclos
- **Qualidade do processo de avaliação:** detetar **enviesamentos de avaliadores** (excesso de indulgência/rigor, efeito de halo, tendência central, discrepâncias entre avaliadores) para **calibração**, em agregado e com acesso restrito a RH
- **Resumo de feedback:** sintetizar comentários qualitativos para o avaliador (rascunho editável), com temas e exemplos
- **Apoio ao gestor para conversas de desempenho:** pontos a discutir, perguntas sugeridas, linguagem construtiva
- **Relação desempenho × fatores** (formação, carga de trabalho, antiguidade) **em agregado**, com aviso de que correlação não implica causalidade
- **Alertas de atenção ao nível de equipa** (ex.: queda de objetivos cumpridos), nunca como juízo sobre pessoas

**Regras:**
- A IA **não atribui notas nem classificações** a pessoas; só ajuda a avaliadores humanos
- **Sem monitorização contínua** de atividade; só dados do processo formal de avaliação
- Resultados individuais visíveis apenas ao avaliado e à sua hierarquia no âmbito da avaliação formal

**KPIs:** ciclos analisados, desvios de calibração identificados, resumos usados, equipas com tendência sinalizada.

---

### 16.5 AI Skills Intelligence
**Objetivo:** identificação e análise de competências.

**Funcionalidades:**
- **Extração de competências** de CVs, perfis, descrições de função, formações concluídas e projetos, **mapeadas para o catálogo do módulo Competências** (sem criar catálogo paralelo)
- **Competências inferidas** (`AiSkillInference`): sugeridas com confiança e justificação; **só passam ao perfil após confirmação** do colaborador e/ou chefia
- **Normalização:** unificar sinónimos e variações (ex.: "Excel avançado" / "Microsoft Excel"), tolerando português de Angola e Portugal
- **Mapa de competências da organização** (agregado): onde existem, onde faltam, competências emergentes
- **Apoio à análise de lacunas (12.5)** e ao perfil de competências por cargo
- **Sugestão de novas competências** para o catálogo a partir de descrições de vagas e tendências
- **Pesquisa de pessoas por competência** (para mobilidade interna e projetos), respeitando permissões e opt-in do colaborador

**Regras:** inferência nunca altera avaliações oficiais; o colaborador vê e pode corrigir as suas competências inferidas.

**KPIs:** competências extraídas, taxa de confirmação, cobertura do catálogo, competências emergentes identificadas.

---

### 16.6 AI Talent Intelligence
**Objetivo:** identificação de potenciais talentos.

**Funcionalidades:**
- **Sugestão de candidatos internos** para vagas, projetos e posições críticas (ligação a 12.7 Sucessão e a Carreira), com base em competências, experiência, desempenho **agregado nos ciclos formais**, interesses de carreira e formação
- **Perfil de potencial explicável:** fatores que sustentam a sugestão, sem pontuação opaca
- **Descoberta de talento oculto:** pessoas com competências relevantes não usadas na função atual (ligação a 16.5)
- **Pools de talento:** sugestões de pessoas para programas de desenvolvimento, mentoria ou rotação
- **Pesquisa por perfil:** "quem tem competências em X e disponibilidade para Y?" (apenas pessoas que optaram por visibilidade, quando aplicável)
- **Comparação lado a lado** de candidatos internos, com critérios visíveis

**Regras (obrigatórias):**
- **Sempre sugestão para revisão humana**; nenhuma promoção, designação ou exclusão decididas pela IA
- **Sem atributos protegidos** nem proxies; auditoria de enviesamento periódica
- **Transparência:** o colaborador **não** é rotulado em segredo como "talento"/"baixo potencial"; a empresa define o que é comunicado
- Acesso restrito a RH, direção e chefia autorizada; registo de quem consultou

**KPIs:** sugestões aceites, mobilidade interna gerada, posições críticas com sucessores sugeridos, desvios detetados.

---

### 16.7 AI Workforce Analytics
**Objetivo:** previsão de tendências da força de trabalho.

**Funcionalidades:**
- **Previsões agregadas** (séries temporais, a partir de *snapshots* e dados históricos): evolução do headcount, rotatividade esperada, absentismo, horas extra, necessidades de contratação, custo de pessoal
- **Intervalos de incerteza** e cenários (base/otimista/pessimista) integrados com Planeamento (12.8); a IA ajuda a **calibrar pressupostos**, não os substitui
- **Deteção de anomalias** em indicadores (picos de absentismo, saídas fora do padrão), com explicação dos fatores
- **Fatores de influência (agregados):** sazonalidade, eventos, mudanças organizacionais, formação, condições de trabalho
- **Explicação em linguagem natural** das previsões e do que as altera
- **Resultados expostos como métricas** na camada de BI (14), sem números divergentes
- **Qualidade das previsões:** comparação entre previsto e realizado, ajuste do modelo, indicador de fiabilidade

**Regras:** só **agregado** com número mínimo de pessoas por grupo; **previsões individuais não fazem parte desta aba** (ver 1.5 e BI 14.12).

**KPIs:** exatidão das previsões, anomalias detetadas, previsões usadas em planos, desvio previsto × real.

---

### 16.8 AI Sentiment Analysis
**Objetivo:** análise de sentimentos em feedback e pesquisas.

**Funcionalidades:**
- **Análise de comentários livres** de inquéritos (clima, satisfação, onboarding, atendimento, saída) e de feedback **voluntariamente submetido**: sentimento (positivo/neutro/negativo), **temas** (liderança, remuneração, carga de trabalho, comunicação, condições, etc.), intensidade e evolução
- **Agregação** por departamento, local, período e tema, com **número mínimo de respostas** para exibição
- **Resumos executivos** dos temas principais com exemplos **anonimizados e redigidos**
- **Alertas ao nível de grupo:** deterioração de sentimento numa equipa/tema, com sugestão de ações (conversas, inquérito de aprofundamento)
- **Comparação entre períodos** e com ações implementadas (efeito medido)
- **Multilíngue/variantes:** português de Angola e Portugal, expressões locais e línguas nacionais quando possível, com indicação de confiança
- **Deteção de conteúdo sensível** (ex.: possível assédio, ameaças, risco para a saúde): **não** analisa individualmente; sinaliza ao **canal adequado** (11.4 ou apoio) conforme regras definidas, preservando o anonimato quando possível e com revisão humana

**Regras (obrigatórias):**
- **Só** texto que o colaborador submeteu para esse fim (inquéritos, feedback); **proibido** analisar e-mails, chats, mensagens internas, voz ou vídeo
- **Anonimato real:** redigir nomes e detalhes identificadores nos comentários antes do processamento; não permitir "pesquisa" que reidentifique autores; grupos pequenos suprimidos
- **Nunca** produzir pontuação de sentimento por pessoa visível à chefia

**KPIs:** comentários analisados, temas principais, índice de sentimento (agregado), equipas em alerta.

---

### 16.9 AI Document Processing
**Objetivo:** extração e classificação de dados de documentos.

**Funcionalidades:**
- **Classificação automática** de documentos carregados (BI/passaporte, contrato, atestado, certificado, comprovativo de morada, diploma, carta, declaração…)
- **Extração de campos** (OCR + compreensão): nomes, datas, números de documento, entidades, validade, cargo, salário, etc., com **grau de confiança por campo**
- **Validação humana antes de guardar** (`AiDocumentExtraction`): ecrã de revisão com campos extraídos lado a lado com o documento; só após confirmação os dados passam ao registo oficial
- **Casos de uso:** candidatos (CV, diplomas), onboarding (documentos de admissão), formação externa (certificados), assiduidade/justificações (declarações), reclamações de despesas (se existir), atualização de dados cadastrais
- **Verificações:** documento ilegível, expirado, incompleto, **inconsistente** com o registo (ex.: nome ou data de nascimento diferentes), possível duplicado
- **Processamento em lote** (importação massiva), com fila e relatório de erros
- **Mascaramento:** números de identificação mostrados mascarados por defeito; só acessíveis a perfis autorizados

**Regras (obrigatórias):**
- **Documentos sensíveis (clínicos, jurídicos, disciplinares, identificação completa):** por defeito **não saem para fornecedores externos**; processar com extração local/regras simples, ou **apenas os campos mínimos** (ex.: "apto/inapto" e validade num atestado, nunca o diagnóstico), conforme configuração e base legal
- Guardar o original no armazenamento existente da plataforma; **não duplicar** em serviços de terceiros
- Nunca preencher automaticamente registos oficiais sem confirmação humana
- Registo de auditoria de cada extração

**KPIs:** documentos processados, % classificados corretamente, campos corrigidos pelo revisor, tempo poupado.

---

### 16.10 AI Knowledge Assistant
**Objetivo:** pesquisa inteligente na documentação interna.

**Funcionalidades:**
- **Pesquisa semântica e perguntas em linguagem natural** sobre políticas, manuais, procedimentos, regulamentos, FAQ, formações e conteúdos da **Biblioteca** e da **Base de conhecimento (13.5)**
- **RAG com ACL:** índice de pedaços de documentos (`AiKnowledgeChunk`) **com as permissões do documento original**; a pesquisa filtra por permissões do utilizador **antes** de chegar ao modelo
- **Respostas com citação:** indicar documento, secção e versão; ligação para abrir a fonte; se não houver base suficiente, **dizer que não sabe** em vez de inventar
- **Versão vigente:** priorizar a versão atual de políticas (11.8, 10.3); aviso quando a fonte estiver desatualizada
- **Indexação incremental:** novos/alterados documentos reindexados automaticamente; remoção imediata quando o documento é arquivado ou o acesso é retirado
- **Sugestões de conteúdo em falta:** perguntas sem resposta alimentam a lista de lacunas da base de conhecimento (13.5)
- **Integração com o atendimento (13):** resposta de primeiro nível e, quando não resolve, criação de ticket com o contexto
- **Feedback** "útil / não útil" por resposta

**Regras:** nunca indexar conteúdo confidencial por engano (processos disciplinares, denúncias, dados clínicos, conteúdo jurídico privilegiado). A lista de fontes indexadas é **configurável** e auditável.

**KPIs:** perguntas respondidas, taxa de "útil", perguntas sem resposta, tickets evitados.

---

### 16.11 AI Career Recommendations
**Objetivo:** recomendações de desenvolvimento de carreira.

**Funcionalidades:**
- **Percursos de carreira sugeridos** ao colaborador (a partir do módulo Carreira): funções-alvo realistas, passos intermédios, tempo estimado, competências a desenvolver
- **Lacunas para a função-alvo** (ligação a 16.5/12.5) e **plano de ação** sugerido: formações, mentoria, projetos, rotações, leituras (ligação a 16.3 e ao PDI)
- **Oportunidades internas** compatíveis (vagas, projetos, programas), respeitando visibilidade e opt-in
- **Apoio à conversa de carreira:** guião e perguntas para colaborador e chefia
- **Simulação "e se…":** o que é necessário para chegar a uma função e prazos aproximados
- **Sugestões passam ao PDI** apenas por decisão do colaborador/chefia

**Regras:**
- É **orientação**, não promessa: aviso visível de que as sugestões não garantem progressão
- Dirigida ao **próprio colaborador** (autosserviço, opt-in); a chefia/RH só vê o que o colaborador partilha ou no âmbito formal do PDI
- Sem atributos protegidos; sem impacto em avaliação ou remuneração

**KPIs:** colaboradores com percurso sugerido, ações adicionadas ao PDI, movimentos internos, satisfação.

---

### 16.12 AI Risk Detection
**Objetivo:** identificação de padrões de risco, com validação humana.

**Funcionalidades:**
- **Sinais de risco** (`AiRiskSignal`) detetados sobre dados **agregados ou operacionais**, por exemplo:
  - **Conformidade:** exames médicos, formações obrigatórias, EPI e documentos a vencer ou em atraso; prazos de relatórios regulamentares e de processos com prazo crítico
  - **Operacionais e de pessoas (agregado):** picos de absentismo, excesso de horas extra e violações de descanso, equipas sobrecarregadas, saídas anormais, concentração de conhecimento crítico, posições críticas sem sucessor
  - **Dados e processos:** anomalias na folha (variações fora do padrão, duplicados), inconsistências de cadastro, acessos incomuns a dados sensíveis, tickets em risco de SLA, rotinas falhadas
- **Cada alerta explica:** o que foi detetado, porquê é invulgar, dados envolvidos, severidade e **ação sugerida**
- **Fila de revisão humana** (`AiRiskReview`): responsável designado, estados `Novo → Em análise → Confirmado / Falso positivo / Resolvido`, comentário e evidência; **apenas após validação** se cria tarefa ou ação nos módulos relevantes
- **Aprendizagem de feedback:** falsos positivos reduzem alertas semelhantes; relatório de precisão
- **Limiares e sensibilidade configuráveis** por tipo de risco e tenant
- **Painel de risco** com visão por área (conformidade, pessoas, processos, dados), tendência e itens críticos
- **Integração com Automação:** notificações aos responsáveis, **genéricas** e sem dados sensíveis

**Regras (obrigatórias):**
- **Sinais descrevem situações e processos, não "perfis de comportamento" de pessoas**; nenhuma classificação de colaboradores como "risco" para efeitos de decisão
- Alertas ao nível individual limitam-se a **dados que a pessoa já sabe que são controlados** (ex.: formação a caducar) e a **anomalias de dados/processo**
- **Nenhuma ação automática** sobre pessoas (disciplinar, remuneração, acessos); tudo passa por revisão humana
- **Não usar** dados clínicos, denúncias ou conteúdo disciplinar como entrada
- Acesso por perfil e auditoria de quem vê e decide cada alerta

**KPIs:** alertas gerados, confirmados vs. falsos positivos, tempo até revisão, riscos mitigados.

---

## 3. Requisitos transversais

- **Proteção de dados (Lei n.º 22/11 – LPDP):** finalidade, minimização, base legal, informação aos titulares, retenção configurável, direitos de acesso/retificação e de revisão humana; avaliar necessidade de autorização/notificação à autoridade para tratamento automatizado de dados de pessoas e transferência para fornecedores fora de Angola (validar).
- **Decisões automatizadas:** proibidas para efeitos com impacto relevante sobre pessoas; sempre com intervenção humana efetiva e registada.
- **Governação (painel em Settings, não aba):** lista de funcionalidades, estado, fornecedor, classificação de dados permitida, versão de prompts, consumo, qualidade, relatórios de enviesamento, registos de auditoria e interruptor de emergência.
- **Auditoria:** todos os pedidos de IA, sugestões e decisões humanas, alterações de configuração e prompts.
- **Retenção de dados de IA:** conversas, registos e resultados com prazos configuráveis; opção de apagar conversas pessoais.
- **Segurança:** segredos fora do código, validação de entradas e saídas, defesa contra injeção de instruções, limites de pedidos, sem execução de ações a partir de conteúdo de documentos.
- **Desempenho e custos:** fila assíncrona, *cache*, lotes, limites por plano do fornecedor, mensagens claras ao atingir quotas, modo degradado sem IA.
- **Qualidade:** conjuntos de teste por funcionalidade, avaliação periódica, comparação entre versões de prompts/modelos antes de promover.
- **Mobile:** assistente, recomendações de formação/carreira e revisão de sugestões utilizáveis em telemóvel; configuração e governação em desktop.
- **Acessibilidade:** conteúdo gerado em linguagem simples, contraste adequado, alternativa textual a visualizações.

---

## 4. Plano de execução sugerido

| Fase | Entrega |
|---|---|
| 1 | Revisão do repositório e da integração atual com Gemini/Ísis; proposta de arquitetura, schema Prisma e mapa de integrações |
| 2 | **Camada comum de IA (AI Core):** gateway e fornecedores, registo de prompts, privacidade/redação, sugestões com validação humana, auditoria, quotas, interruptor, painel de governação em Settings |
| 3 | 16.10 AI Knowledge Assistant (RAG com ACL) |
| 4 | 16.1 AI HR Assistant (unificação com Ísis, ferramentas internas com permissões) |
| 5 | 16.9 AI Document Processing |
| 6 | 16.2 AI Recruitment (governação sobre a triagem existente, avaliação de enviesamento) |
| 7 | 16.5 AI Skills Intelligence + 16.3 AI Learning Recommendations |
| 8 | 16.11 AI Career Recommendations |
| 9 | 16.8 AI Sentiment Analysis |
| 10 | 16.4 AI Performance Insights |
| 11 | 16.7 AI Workforce Analytics + 16.12 AI Risk Detection |
| 12 | 16.6 AI Talent Intelligence |
| 13 | Testes de qualidade e de enviesamento, revisão de segurança e conformidade, painel "IA em RH" no Dashboard RH, documentação |

---

## 5. Critérios de aceitação

- [ ] As 12 abas existem, com estilo de cartão e filtros em pílula; cada funcionalidade é ativável por tenant e vem **desativada por defeito**
- [ ] Nenhuma estrutura, componente ou regra existente foi alterada sem confirmação; Ísis, triagem de CV, base de conhecimento e BI foram **estendidos**, não duplicados
- [ ] Todas as chamadas passam pelo **AI Gateway**; nenhum fornecedor é chamado diretamente por uma aba; fornecedor simulado nos testes
- [ ] A IA herda as permissões do utilizador; recuperação de documentos filtrada por ACL antes do modelo
- [ ] Dados clínicos, denúncias, conteúdo disciplinar individual, filiação sindical e documentos de identificação completos **não** são enviados a fornecedores externos
- [ ] Redação/pseudonimização de dados pessoais antes do envio, quando a tarefa o permite; classificação máxima de dados configurável por fornecedor
- [ ] Toda a saída que afete pessoas ou registos é uma **sugestão** com Aceitar/Editar/Rejeitar, justificação, confiança e auditoria; nada é aplicado automaticamente
- [ ] Sem atributos protegidos em classificações; relatórios de enviesamento em 16.2 e 16.6
- [ ] Análise de sentimento só sobre texto submetido para esse fim, com anonimato e supressão de grupos pequenos
- [ ] Extração de documentos com revisão humana obrigatória antes de gravar
- [ ] Defesa contra injeção de instruções em CVs, documentos e feedback
- [ ] Quotas, fila e modo degradado funcionam; interruptor de emergência desativa a IA sem *deploy*
- [ ] Todos os modelos isolados por `tenantId` e protegidos por perfil
- [ ] Lint, tipos, testes e build sem erros no backend e no frontend
- [ ] Sem `any`; sem valores legais fixos no código; chaves de API fora do código e do frontend

---

## 6. Primeiro comando para o Claude Code

> Lê `ia-aplicada-rh.md`. Explora o repositório (backend e frontend) e identifica o que já existe e posso reutilizar: a integração atual com Gemini Flash, a Ísis (IA Tutor) e o HR chatbot, a triagem de CV do Recrutamento (2.6), a Biblioteca e a Base de conhecimento (13.5), Evaluation, Competências, Carreira/PDI, Formação, Assiduidade, Payroll, Documentos/Certificados, Automação, BI (módulo 14), consentimentos, Settings, Dashboard RH e `lib/roles.ts`. Propõe a arquitetura da camada comum de IA (gateway, prompts, privacidade, sugestões com validação humana, auditoria, quotas), o schema Prisma e o mapa de integrações (fase 1) **antes de escrever código**, e lista qualquer alteração necessária em código existente. Pergunta-me que plano/termos do fornecedor de IA estou a usar, antes de enviares qualquer dado pessoal. Aguarda a minha confirmação e só depois implementa, começando pela camada comum de IA e depois aba a aba, pela ordem da secção 4.
