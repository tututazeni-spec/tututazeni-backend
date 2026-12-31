# Itens de custo na «Nova Análise de ROI»

**Porquê:** saber de que é feito cada custo, em vez de escrever só um total.

**Desenho (aprovado):**
- Etapa Custos: para diretos, indiretos e oportunidade, uma lista de escolha múltipla com até 15 itens sugeridos por tipo, que também aceita texto escrito à mão. Máximo de 15 itens escolhidos por tipo.
- Cada item escolhido tem o seu valor, no formato `0 000 000,00`, sem moeda.
- O total de cada tipo é a soma dos itens e continua a ser gravado em `costDirect`, `costIndirect` e `costOpportunity` (cálculo do ROI sem alterações).
- Os itens ficam em `RoiAnalysis.costItems` (Json, opcional), com migração.

**Abordagens:** um valor por item (escolhida: mostra quanto custou cada coisa) ou um valor por tipo (mais rápida, mas perde o detalhe).

**Fora do âmbito:** «Nova Linha de Custo» e o enum `CostSubCategory` não mudam.
