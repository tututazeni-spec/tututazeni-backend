# IMPLEMENTAÇÃO DA MATRIZ 9 BOX — INNOVA

## 1. Objectivo

Implementar ou aperfeiçoar o módulo Matriz 9 Box da plataforma Innova, garantindo que os dados apresentados nos 9 cards sejam calculados automaticamente a partir das informações reais dos módulos de RH, Performance Management, Competências, Trainings, Carreira e Talent Management.

A implementação deve respeitar a arquitectura, estrutura de dados, tecnologias, componentes UI e padrões já existentes no projecto.

**Não criar dados fictícios, classificações estáticas ou contadores definidos manualmente no frontend.**

## 2. Fontes de dados

Identifica os módulos existentes e utiliza os dados reais disponíveis:

### Performance Management
- Avaliação formal de desempenho.
- Nota final de desempenho.
- Cumprimento de objectivos.
- KPIs.
- Produtividade.
- Qualidade do trabalho.

### Gestão de Competências
- Competências actuais do colaborador.
- Nível de proficiência actual.
- Nível de proficiência esperado.
- Gap de competências.
- Competências necessárias para funções futuras.

### Trainings
- Cursos concluídos.
- Resultados das avaliações.
- Competências adquiridas.
- Evolução das competências.
- Formação relevante para desenvolvimento profissional.

### Gestão de Carreira
- Prontidão para promoção.
- Potencial de evolução profissional.
- Competências para funções futuras.
- Progressão profissional.
- Preparação para novas responsabilidades.

### Talent Management
- Avaliações de potencial.
- Identificação de talentos.
- Plano de sucessão.
- Feedback de desenvolvimento.
- Histórico de evolução do talento.

### Recursos Humanos
- Identificador único do colaborador.
- Cargo.
- Departamento.
- Função.
- Histórico profissional.
- Estado actual do vínculo.

Antes de implementar, verifica quais destas fontes já existem e utiliza os respectivos modelos, serviços e relações. Não duplicar informações que já estejam disponíveis noutros módulos.

## 3. Motor de cálculo de Performance

Criar um cálculo de desempenho de 0 a 100 pontos.

Modelo inicial de ponderação:

- Avaliação formal: 40%.
- Cumprimento de objectivos: 30%.
- Produtividade: 15%.
- Competências demonstradas no cargo: 15%.

Fórmula:

Performance Score =
(Avaliação Formal × 0.40) +
(Objectivos × 0.30) +
(Produtividade × 0.15) +
(Competências × 0.15)

Todos os indicadores devem ser normalizados para uma escala de 0 a 100 antes do cálculo.

Os pesos devem ser configuráveis pelo administrador, sem necessidade de alteração do código.

## 4. Motor de cálculo de Potencial

Criar um cálculo de potencial de 0 a 100 pontos.

Modelo inicial de ponderação:

- Capacidade de aprendizagem: 25%.
- Adaptabilidade: 20%.
- Liderança: 20%.
- Capacidade para funções futuras: 20%.
- Evolução de competências: 15%.

Fórmula:

Potential Score =
(Aprendizagem × 0.25) +
(Adaptabilidade × 0.20) +
(Liderança × 0.20) +
(Funções Futuras × 0.20) +
(Evolução de Competências × 0.15)

O potencial deve ser fundamentado em avaliações ou indicadores existentes.

Não assumir que um colaborador tem alto potencial apenas porque concluiu muitos cursos, possui antiguidade elevada ou apresenta bom desempenho actual.

Caso o módulo de avaliação de potencial não exista, identificar a lacuna e implementar a integração mínima necessária com uma estrutura de avaliação própria, respeitando a arquitectura actual.

## 5. Classificação dos resultados

Utilizar os seguintes intervalos iniciais:

- Baixo: 0 a 59.
- Médio: 60 a 79.
- Alto: 80 a 100.

Os intervalos devem ser configuráveis.

Cruzar Performance e Potencial para determinar automaticamente uma das 9 posições.

### Matriz de classificação

| Potencial | Performance baixa | Performance média | Performance alta |
|---|---|---|---|
| Alto | Talento emergente | Diamante em bruto | Alto potencial |
| Médio | Acção imediata | Em desenvolvimento | Contribuidor de alto desempenho |
| Baixo | Necessita orientação | Contribuidor essencial | Especialista |

A classificação deve ser gerada exclusivamente a partir dos scores calculados.

## 6. Dados dos 9 cards

Cada card deve apresentar:

- Nome da classificação.
- Número real de colaboradores.
- Percentagem em relação ao total de colaboradores elegíveis.
- Indicador de evolução face ao período anterior.
- Cor correspondente à classificação.
- Possibilidade de clicar para consultar os colaboradores dessa categoria.

Categorias:

1. Diamante em bruto.
2. Talento emergente.
3. Alto potencial.
4. Em desenvolvimento.
5. Contribuidor essencial.
6. Contribuidor de alto desempenho.
7. Acção imediata.
8. Necessita orientação.
9. Especialista.

Os números devem ser obtidos através de consultas reais à base de dados ou dos serviços existentes.

## 7. Regras de integridade

Implementar obrigatoriamente:

- Utilização do identificador único do colaborador.
- Prevenção de duplicação de colaboradores.
- Exclusão de colaboradores sem avaliação válida do período.
- Identificação de avaliações incompletas.
- Não atribuir scores fictícios a dados inexistentes.
- Não classificar automaticamente colaboradores com informação insuficiente.
- Garantir que os totais dos 9 cards correspondem ao total de colaboradores avaliados e elegíveis.
- Considerar apenas avaliações válidas e aprovadas, conforme as regras do módulo de origem.
- Permitir configurar o período: anual, semestral ou outro.
- Permitir configurar os limites de baixo, médio e alto.
- Actualizar a matriz quando novas avaliações forem aprovadas.
- Guardar o histórico de classificação para comparar a evolução do talento.

Se um colaborador tiver dados insuficientes, apresentar o estado "Não avaliado" ou "Dados insuficientes", fora das 9 categorias, com indicação da razão.

## 8. Período de avaliação

Implementar filtros para:

- Ano.
- Semestre.
- Período personalizado.

A classificação deve utilizar os dados correspondentes ao período seleccionado.

Quando existirem várias avaliações no mesmo período, utilizar a avaliação consolidada ou aprovada, de acordo com as regras existentes no Performance Management.

Não misturar avaliações de períodos diferentes no mesmo cálculo.

## 9. Actualização automática

A matriz deve ser recalculada quando:

- Uma avaliação de desempenho é aprovada.
- Uma avaliação de potencial é concluída.
- Um objectivo ou KPI é consolidado.
- Uma avaliação de competências é actualizada.
- Uma avaliação de carreira relevante é aprovada.
- O período de avaliação é alterado.
- Os pesos ou intervalos de classificação são modificados.

Utilizar os mecanismos de eventos, serviços ou jobs já existentes no projecto.

Evitar cálculos desnecessários em cada renderização do frontend.

## 10. Histórico e auditoria

Guardar, quando aplicável:

- Score de Performance.
- Score de Potencial.
- Classificação atribuída.
- Período de avaliação.
- Data do cálculo.
- Versão dos pesos utilizados.
- Fontes dos indicadores.
- Histórico de alterações.

A matriz deve permitir acompanhar a evolução do colaborador entre diferentes períodos.

## 11. Interface

Manter o design actual dos 9 cards, aperfeiçoando a integração com os dados reais.

Preservar:

- Cores por categoria.
- Nomes das classificações.
- Número de colaboradores.
- Layout da matriz 3×3.
- Indicação dos eixos Performance e Potencial.

Adicionar, se compatível com a interface actual:

- Percentagem de colaboradores por categoria.
- Tooltip com critérios de classificação.
- Filtro por período.
- Filtro por departamento.
- Drill-down para lista de colaboradores.
- Estado de carregamento.
- Estado sem dados.
- Aviso de dados incompletos.
- Indicador da última actualização.

Não alterar desnecessariamente o design dos restantes módulos.

## 12. Requisitos técnicos

Antes de começar:

1. Analisar a arquitectura actual do projecto.
2. Identificar os módulos e tabelas relevantes.
3. Identificar os serviços responsáveis pelas avaliações.
4. Verificar as relações entre colaborador, desempenho, competências, carreira e formação.
5. Identificar os componentes frontend da Matriz 9 Box.
6. Verificar se já existe algum cálculo ou lógica de classificação.
7. Reutilizar os componentes, serviços e estruturas existentes.

Implementar:

- Backend para cálculo dos scores.
- Serviço de classificação 9 Box.
- Consultas agregadas para os 9 cards.
- Integração com os módulos existentes.
- Configuração de pesos e intervalos.
- Frontend ligado aos dados reais.
- Validação dos resultados.
- Testes unitários e de integração.

Não criar uma implementação paralela quando já existe funcionalidade equivalente.

## 13. Testes obrigatórios

Validar os seguintes cenários:

- Colaborador com performance alta e potencial alto.
- Colaborador com performance média e potencial alto.
- Colaborador com performance baixa e potencial alto.
- Colaborador com performance alta e potencial médio.
- Colaborador com performance média e potencial médio.
- Colaborador com performance baixa e potencial médio.
- Colaborador com performance alta e potencial baixo.
- Colaborador com performance média e potencial baixo.
- Colaborador com performance baixa e potencial baixo.
- Colaborador sem avaliação de desempenho.
- Colaborador sem avaliação de potencial.
- Colaborador com avaliações de períodos diferentes.
- Colaborador com dados incompletos.
- Alteração de pesos e limites.
- Alteração de avaliação após aprovação.
- Filtragem por departamento.
- Prevenção de duplicação.
- Consistência entre os totais dos cards e a lista de colaboradores.

## 14. Resultado esperado

A Matriz 9 Box deve funcionar como uma ferramenta real de análise de talentos, consumindo dados dos módulos existentes, calculando Performance e Potencial, classificando os colaboradores automaticamente e apresentando resultados fiáveis.

Os cards devem reflectir os dados reais da organização e actualizar-se de acordo com as avaliações realizadas.

**Importante:** Antes de finalizar, apresentar um resumo dos módulos integrados, fontes utilizadas, fórmulas implementadas, ficheiros alterados, testes realizados e eventuais limitações encontradas.

Implementar de forma completa, respeitando os padrões do projecto e sem deixar dados mockados ou funcionalidades meramente visuais.
