# Moeda da plataforma — desenho

Data: 2026-12-30 · Estado: por aprovar

## Intenção

A empresa escolhe, numa lista, a moeda que vigora em toda a plataforma. A sigla dessa moeda
(AOA, USD, EUR…) aparece em tabelas, cards, modais, painéis, gráficos, relatórios e exportações.
Há também uma opção para mostrar os valores convertidos, com a taxa proposta pela IA e confirmada
por uma pessoa.

## Objectivos / fora do âmbito

Objectivos: uma só escolha de moeda; nenhuma sigla escrita à mão no código; conversão opcional,
rastreável e reversível.

Fora do âmbito: converter dados gravados; várias moedas de apresentação por utilizador;
actualização automática de taxas sem confirmação; facturação INNOVA → empresa (módulo `billing`,
que mantém a moeda do contrato).

Seria um falhanço: um valor com sigla errada, um recibo antigo que muda, ou uma taxa não
confirmada a aparecer no ecrã.

## Abordagens

1. **Formatador único que lê a moeda da plataforma (escolhida).** Os dados e a API não mudam;
   frontend e documentos passam por uma só função. Custo: substituir todas as siglas escritas à mão.
2. Converter nas respostas da API. Obriga a mexer em todos os endpoints e mistura valores
   convertidos com valores que voltam a ser gravados.
3. Reescrever os valores na base de dados ao mudar de moeda. Perde os originais.

Fonte da taxa: **IA propõe, pessoa confirma** (escolhida). Alternativas rejeitadas: serviço de
câmbios com IA só a explicar; IA a aplicar sozinha.

## Onde se configura

`Definições → Visão Geral`, campo "Moeda" já existente (`TenantConfig.defaultCurrency`), que passa
de texto livre a lista: AOA, USD, EUR, GBP, ZAR, NAD, BRL, MZN, CVE, CHF, CNY. A API valida contra
a mesma lista (também no módulo de Administração). Só ADMIN altera, como hoje.

## Dois conceitos

- **Moeda da plataforma** (`defaultCurrency`): a moeda em que os valores estão registados.
  Mudá-la só muda a sigla. Se já houver valores registados, o ecrã pede confirmação.
- **Moeda de apresentação** (nova, opcional): quando definida e com taxa confirmada, os valores
  são mostrados convertidos. Vazia por omissão.

## Conversão

- Botão "Pedir taxa à IA": chamada ao Gemini com pesquisa Google (`google_search`), independente de
  `AI_PROVIDER`. Modelo em `GEMINI_FX_MODEL`; chave em `GEMINI_API_KEY`.
- A resposta só é aceite com taxa positiva, data e pelo menos uma fonte devolvida pela pesquisa.
  Caso contrário: erro claro e opção de escrever a taxa à mão (sempre disponível).
- Se diferir mais de 10% da última taxa confirmada, aviso destacado antes de confirmar.
- Nova tabela `ExchangeRate`: par de moedas, taxa, origem (IA/manual), fontes, data, quem
  confirmou. Histórico só de acréscimo; confirmação registada na auditoria.
- Taxa com mais de 7 dias: aviso (`AlertCard`). Não há actualização automática.
- O ecrã convertido mostra "Convertido de AOA à taxa de dd/mm/aaaa".
- Converte: ecrãs, gráficos, painéis e relatórios. **Não converte:** recibos, propostas de emprego,
  declarações, ficheiros de pagamento bancário, nem campos de edição (mostram a moeda da plataforma,
  que é a que se grava).

## Registos com moeda própria

Vagas, requisições, candidatos, propostas, lotes bancários, orçamentos e planos da força de
trabalho guardam a sua moeda. **Mantêm a moeda com que foram criados**; os novos nascem na moeda
da plataforma. A conversão só se aplica aos que estão na moeda da plataforma.

`RoiConfig.currency`, `WfpSettings.baseCurrency` e `ScalabilityInfraSettings.costCurrency` deixam
de se escolher em cada módulo e passam a seguir a plataforma. Custos de infraestrutura já gravados
noutra moeda (omissão actual: EUR) mantêm a sigla original.

## Salários

O motor de IRT/INSS usa escalões da lei angolana em AOA. Aplicá-los a valores noutra moeda dá
impostos errados. Proposta: **o processamento salarial só corre quando a moeda da plataforma é
AOA**; com outra, mostra o motivo. A conversão para apresentação não é afectada.

`Payslip` passa a guardar a moeda no momento da emissão (migration, omissão `AOA`), para recibos
antigos nunca mudarem de sigla.

## Sigla

Sempre o código ISO ("AOA", não "Kz"), no formato actual: `1 500 000,00 AOA`.

## Partes técnicas

- Backend: helper partilhado de dinheiro (PDF, Excel, CSV, notificações); `GET /settings/branding`
  devolve também a moeda de apresentação e a taxa activa; endpoints ADMIN para pedir, confirmar e
  listar taxas.
- Frontend (repositório próprio): `lib/format.ts` passa a ser a única fonte; um provider lê o
  branding; `formatKz`, `money()` e `roiMoney` deixam de ter moeda fixa; rótulos como
  "Salário (AOA)" passam a usar a sigla activa.
- Guarda contra regressões: teste/lint que falha com "AOA" ou "Kz" escritos à mão fora de uma
  lista de excepções.
- Textos novos em PT/EN/FR.

## Riscos por confirmar

- A pesquisa Google do Gemini pode não estar disponível no plano gratuito, conforme o modelo.
  Verificar com a chave real antes de construir a parte da IA; a taxa manual funciona sem ela.
- O modelo por omissão actual (`gemini-1.5-flash`) é antigo e pode já não responder.

## Entrega em duas fases

1. Lista de moedas e sigla em toda a plataforma.
2. Conversão com taxa proposta pela IA.

## Fica ao critério de quem implementa

Nomes de ficheiros, forma do provider, desenho do cartão de taxa (seguindo o design system).

## Alterações feitas durante a implementação

- **Recibos:** sem coluna `Payslip.currency`. Como o processamento só corre em AOA, todos os recibos
  são em AOA e os ecrãs de salários mostram sempre AOA, sem conversão.
- **Moeda de apresentação:** sem `TenantConfig.displayCurrency`. É a moeda da taxa activa na tabela
  `ExchangeRate`; sem a migração aplicada, a sigla funciona e a conversão fica desligada.
- **IA:** usa a Interactions API do Gemini (`GEMINI_FX_MODEL`, omissão `gemini-3.5-flash-lite`).
  Não foi testada com chave real.
- **Por fazer:** textos da conversão só em PT (o separador Visão Geral não tem traduções); gráficos
  com valores abreviados e CSV sem sigla não são convertidos; o campo "Moeda" nas Configurações do
  ROI continua visível mas já não muda os ecrãs.
