# Itens de custo na «Nova Análise de ROI» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Na etapa Custos, escolher ou escrever vários itens por tipo de custo e dar um valor a cada um.

**Architecture:** Os itens ficam em `RoiAnalysis.costItems` (Json). O frontend soma-os e continua a enviar `costDirect`/`costIndirect`/`costOpportunity`, por isso o cálculo do ROI não muda.

**Tech Stack:** NestJS, Prisma, class-validator, Next.js, Vitest.

**Spec:** docs/superpowers/specs/2026-12-30-roi-itens-de-custo-design.md

## Global Constraints

- Máximo de 15 itens sugeridos e 15 escolhidos por tipo de custo.
- Valores no formato `0 000 000,00`, sem moeda (reutilizar `components/recruitment/MoneyInput.tsx`, só inteiros).
- Textos em português, sem enums crus; sem `any`.
- Não mexer na «Nova Linha de Custo» nem no enum `CostSubCategory`.
- Commits locais apenas; não incluir as alterações por gravar que já existem em `roi-impact.service.ts`, `roi-reports.service.ts` e nos ficheiros do frontend.

## Review Focus

- Item escrito à mão igual a um já existente (maiúsculas/acentos): não duplica, marca o existente.
- Desmarcar todos os itens de um tipo depois de gravar: o total volta a vazio (`null`), não fica o antigo.
- Item marcado sem valor: conta 0 e não impede avançar.
- Voltar atrás e avançar de novo: itens e valores mantêm-se.
- 16.º item: não é aceite.

---

### Task 1: Guardar os itens no backend

**Files:**
- Modify: `prisma/schema.prisma` (model `RoiAnalysis`), `src/roi-impact/roi-impact.dto.ts`, `src/roi-impact/roi-analysis.service.ts`
- Create: `prisma/migrations/20261230000000_roi_analysis_cost_items/migration.sql`
- Test: `src/roi-impact/roi-analysis.service.spec.ts`

**Interfaces:**
- Produces: `PATCH /roi-impact/analyses/:id` aceita `costItems?: { category: 'DIRETO'|'INDIRETO'|'OPORTUNIDADE'; label: string; amount: number }[]` (máx. 45, `label` 1–200, `amount >= 0`); quando vem, `costDirect`/`costIndirect`/`costOpportunity` aceitam `null`.

- [ ] Teste `guarda os itens de custo`: `update(1, { costItems: [{category:'DIRETO',label:'Lanche',amount:10000}], costDirect: 10000, costIndirect: null })` passa `costItems` e `costIndirect: null` ao `prisma.roiAnalysis.update`. Correr `npx jest roi-analysis.service` e ver falhar na compilação/asserção.
- [ ] `RoiCostItemDto` + `@IsArray() @ArrayMaxSize(45) @ValidateNested({each:true}) @Type(() => RoiCostItemDto) costItems?`; campo `costItems Json?`; SQL `ALTER TABLE` com o nome de tabela confirmado no schema; converter para Json no `update`.
- [ ] `npx prisma generate` e `npx jest roi-analysis` passam.
- [ ] Commit `feat(roi): guardar itens de custo na análise`.

### Task 2: Lista com escrita manual

**Files:**
- Modify: `frontend/components/ui/MultiCombobox.tsx`
- Test: `frontend/components/ui/MultiCombobox.test.tsx`

**Interfaces:**
- Produces: props opcionais `onCreate?: (label: string) => void` e `max?: number`. Com texto sem correspondência exata aparece «Adicionar "texto"» (também com Enter); atingido `max`, não marca nem cria.

- [ ] Testes `adiciona texto escrito à mão`, `não duplica item existente` e `não passa do máximo`; ver falhar (`npx vitest run components/ui/MultiCombobox`).
- [ ] Implementar e ver passar.
- [ ] Commit `feat(ui): MultiCombobox aceita itens escritos à mão`.

### Task 3: Etapa Custos do assistente

**Files:**
- Create: `frontend/components/roi-impact/CostItemsField.tsx`, `frontend/components/roi-impact/costItems.ts`
- Modify: `frontend/components/roi-impact/NewRoiAnalysisWizard.tsx`
- Test: `frontend/components/roi-impact/NewRoiAnalysisWizard.test.tsx`

**Interfaces:**
- Consumes: `MultiCombobox` (`onCreate`, `max={15}`), `MoneyInput`, `formatAmount`.
- Produces: `interface CostItem { label: string; amount: string }`; `CostItemsField({ label, suggestions, value, onChange })`; `sumItems(items: CostItem[]): number | null`.

Sugestões (`costItems.ts`):
- Diretos: Formador/consultor externo, Material didático, Plataforma/licenças, Sala/logística, Deslocação e alojamento, Certificação, Alimentação/coffee break, Equipamentos, Software, Inscrições e propinas, Comunicação e internet, Impressões e documentação, Consultoria externa, Aluguer de equipamento, Transporte local.
- Indiretos: Horas de trabalho perdidas, Substituição/cobertura durante ausência, Coordenação e gestão do RH, Apoio administrativo, Tempo das chefias, Horas extraordinárias, Formadores internos, Apoio informático, Energia e instalações, Planeamento e preparação, Acompanhamento pós-formação, Avaliação e reporte.
- Oportunidade: Produção não realizada, Atraso de projetos associados, Vendas não realizadas, Atendimento a clientes reduzido, Prazos adiados, Negócios adiados, Quebra de produtividade, Qualidade de serviço reduzida, Inovação adiada, Sobrecarga da equipa.

- [ ] Substituir no teste existente o preenchimento de «Custos diretos» por: escolher «Material didático» e escrever «Lanche», dar 50000 e 10000; esperar no `patch` `costDirect: 60000` e os dois `costItems`; texto `60 000,00` visível.
- [ ] Ver falhar, implementar, ver passar; `npx tsc --noEmit`.
- [ ] Commit `feat(roi): itens por tipo de custo na Nova Análise de ROI`.
