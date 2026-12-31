# Moeda da plataforma — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Passos com `- [ ]`.

**Goal:** A sigla da moeda escolhida em Definições aparece em toda a plataforma, com conversão opcional.

**Architecture:** Uma "moeda activa" por processo (backend) e por página (frontend), lida de `TenantConfig`. Os formatadores existentes passam a usá-la por omissão, por isso a maioria dos ecrãs não muda de código.

**Tech Stack:** NestJS, Prisma, Next.js, Jest.

**Spec:** `docs/superpowers/specs/2026-12-30-moeda-plataforma-design.md`

## Global Constraints

- Moedas: AOA, USD, EUR, GBP, ZAR, NAD, BRL, MZN, CVE, CHF, CNY. Sigla sempre ISO ("AOA", nunca "Kz").
- Formato: `1 500 000,00 AOA` (espaços não separáveis).
- Valores gravados nunca são convertidos. `billing` mantém a moeda do contrato.
- Registos com coluna de moeda própria mantêm-na; os novos nascem na moeda da plataforma.
- Frontend é um repositório próprio; commits só locais, sem push. Há outra sessão a fazer commits nele: fazer `git add` apenas dos ficheiros da tarefa.
- Nunca `prisma migrate dev` (sem TTY): migration escrita à mão; não aplicar à BD sem pedido.

## Review Focus

1. `GET /settings/branding` falha ou demora: os ecrãs mostram AOA, sem erro.
2. Código desconhecido já gravado na BD (texto livre antigo, ex.: `aoa`, `KZ`): tratado como AOA.
3. Moeda mudada por outro processo/separador: backend actualiza em ≤ 60 s; frontend ao recarregar.
4. Recibo emitido antes da mudança: mantém a moeda dele.
5. Processamento salarial com moeda ≠ AOA: recusa com mensagem clara, sem criar recibos.

---

## Fase 1 — Lista e sigla

### Task 1: Lista de moedas (Definições) 
**Files:** `src/settings/currencies.ts`, `src/settings/settings.dto.ts`, `src/settings/settings-currency.dto.spec.ts`, `frontend/lib/currencies.ts`, `frontend/components/settings/TabVisaoGeral.tsx`
- [ ] DTO `@IsIn(PLATFORM_CURRENCIES)`; testes "aceita USD" / "recusa XYZ"
- [ ] `Input` → `Select` com `CURRENCY_ITEMS`
- [ ] jest `src/settings`, tsc e eslint; commit nos dois repositórios

### Task 2: Moeda activa no frontend
**Files:** Modify `frontend/lib/format.ts`, `format.test.ts`; Create `frontend/providers/CurrencyProvider.tsx`; Modify `frontend/app/layout.tsx`, `components/roi-impact/utils.ts`, `components/workforce-planning/format.ts`, `components/scalability/LoadTestsCostsAlertsTabs.tsx`
**Produces:** `setPlatformCurrency(code?: string | null): void`, `platformCurrency(): string`; `formatKz` e `formatMoney` usam-na por omissão.
- [ ] Teste: `setPlatformCurrency('USD')` → `formatKz(1500)` = `1\u00a0500,00 USD`; `setPlatformCurrency('xx')` e `(null)` → AOA; `formatMoney(1,'EUR')` mantém EUR
- [ ] Provider: `useApiQuery` de `/settings/branding` (só autenticado), chama `setPlatformCurrency` e remonta os filhos (`key={code}`)
- [ ] `roiMoney`, `money()` e o `money` de scalability deixam de escrever "Kz"
- [ ] Testes, tsc, commit

### Task 3: Rótulos escritos à mão no frontend
**Files:** departments (`CreateDepartmentModal`, `PositionFormModal`), payroll (`EditTaxRulesModal`, `NewDeductionModal`, `RecalcPayslipModal`, `PaymentsView`), payslips (`CompensationFormModal`, `ComponentFormModal`, `SimulateView`), recruitment (`CandidateFormModal`, `RequisitionFormModal`, `VacancyDetailModal`, `MoneyInput`), trainings (`ResourceDetailModal`, `ResourceFormModal`, `TrainerDetailModal`, `TrainerFormModal`, `TrainingFormModal`, `plans/PlanFormModal`), `evaluation360/GoalsModal`, `roi-impact/NewRoiAnalysisWizard`, `KpiDefinitionModal`
- [ ] `"(AOA)"`/`"(Kz)"` → `` `(${platformCurrency()})` ``; constantes de módulo passam a ser avaliadas no render
- [ ] Teste-guarda `frontend/lib/currency-literals.test.ts`: falha se houver `\bAOA\b|\bKz\b` em código (não comentários) de `components/` e `app/`, fora de: `lib/currencies.ts`, testes, `administracao/i18n.dict.ts`, opções de moeda
- [ ] Testes, tsc, commit

### Task 4: Moedas próprias nascem na moeda da plataforma (frontend)
**Files:** `recruitment/VacancyFormModal`, `OfferFormModal`, `workforce-planning/HrBudgetTab`; módulos ROI/WFP/Scalability sem escolha própria de moeda
- [ ] Omissão `platformCurrency()` em vez de `'AOA'`
- [ ] Retirar o campo "Moeda" das Configurações do ROI, do WFP (moeda base) e dos custos de scalability
- [ ] Testes, tsc, commit

### Task 5: Moeda activa no backend
**Files:** Modify `src/common/utils/money-format.util.ts` + spec; Create `src/settings/platform-currency.service.ts`; Modify `src/settings/settings.module.ts`, `settings.service.ts`, `src/administration/companies/adm-companies.service.ts`
**Produces:** `setPlatformCurrency(code)`, `platformCurrency(): string`, `formatMoney(value: number, currency = platformCurrency()): string`
- [ ] Testes iguais aos da Task 2
- [ ] Serviço: carrega no `onModuleInit` e de 60 em 60 s (`unref`, ignora erro); `updateOrganization` actualiza logo
- [ ] jest, commit

### Task 6: Siglas no backend
**Files:** os de `grep -rnE "\bAOA\b|\bKz\b" src` excepto `billing/`, specs, descrições Swagger, comentários e `currencies.ts`: `roi-impact/roi-money.ts`, `wfp-report.service.ts`, `payslips.controller.ts`, `payslips.service.ts`, `payslip-simulation.service.ts`, `payroll-engine.service.ts`, `payroll-insights.service.ts`, omissões em `int-finance.service.ts` e recrutamento; e os restantes consumidores de `formatAmount` que escrevem a sigla
- [ ] Usar `formatMoney`/`platformCurrency()`; correr os specs dos módulos tocados (actualizar só expectativas de "Kz"→"AOA"); commit

### Task 7: Recibos guardam a moeda; salários só em AOA
**Files:** `prisma/schema.prisma` (`Payslip.currency String @default("AOA")`), `prisma/migrations/20261230000000_payslip_currency/migration.sql`, `payroll-calculation.service.ts`, `payslips.service.ts`, `payslip-pdf.service.ts`, specs; frontend dos recibos passa `payslip.currency` a `formatMoney`
**Produces:** `assertPayrollCurrency(): void` (lança `BadRequestException('O processamento salarial usa as tabelas de IRT e INSS em AOA. A moeda da plataforma é <X>.')`)
- [ ] Testes: com USD, `processRun` e `create` recusam e não chamam `payslip.create`; com AOA gravam `currency: 'AOA'`; PDF usa `payslip.currency`
- [ ] `npx prisma generate`; jest; commit

## Fase 2 — Conversão

### Task 8: Modelo e serviço de taxas
**Files:** schema (`ExchangeRate { id, baseCurrency, quoteCurrency, rate Float, source 'AI'|'MANUAL', sources Json?, rateDate DateTime, confirmedById Int?, confirmedAt DateTime?, createdAt }`, `TenantConfig.displayCurrency String?`), migration, `src/settings/exchange-rates/{service,controller,dto}` + specs
**Produces:** ADMIN: `POST /settings/exchange-rates/suggest {quote}`, `POST /settings/exchange-rates {quote, rate, source, sources?, rateDate}` (confirma), `GET /settings/exchange-rates`, `PUT /settings/display-currency {currency|null}`; `branding` devolve `displayCurrency`, `rate`, `rateDate`
- [ ] Testes: `displayCurrency` sem taxa confirmada é recusada; taxa ≤ 0 recusada; branding sem taxa → sem conversão; confirmação auditada
- [ ] jest, commit

### Task 9: Taxa proposta pela IA
**Files:** `src/settings/exchange-rates/gemini-fx.client.ts` + spec
**Produces:** `suggest(base, quote): Promise<{ rate: number; rateDate: string; sources: {title,url}[]; deviationPct: number | null }>`
- [ ] Antes de codificar: confirmar na documentação actual o formato do `google_search` e testar a chave; só o par de moedas é enviado
- [ ] Testes: sem chave, sem fontes, taxa não numérica ou ≤ 0 → erro claro; desvio calculado contra a última confirmada
- [ ] jest, commit

### Task 10: Ecrã de conversão e apresentação
**Files:** `frontend/components/settings/CurrencyConversionCard.tsx`, `TabVisaoGeral.tsx`, `lib/format.ts`, `CurrencyProvider.tsx`; relatórios no backend
**Produces:** `setDisplayConversion(c: { currency: string; rate: number; rateDate: string } | null)`
- [ ] Testes: valor na moeda da plataforma é convertido; noutra moeda não; recibos/propostas/declarações/banco chamam `formatMoney` com moeda explícita e não convertem; campos de edição intactos
- [ ] Cartão: pedir à IA ou escrever à mão, confirmar; `AlertCard` para desvio > 10% e taxa > 7 dias; legenda "Convertido de AOA à taxa de dd/mm/aaaa"; textos PT/EN/FR
- [ ] Testes, tsc, commit
