# Revisão da tabela CNAE → Segmento / Ramo / Categoria

> **Atualização de 26/11/2026, depois da aprovação da revisão:**
> 1. Partido político, conselho de fiscalização e organismo internacional passaram a Serviços, **sem enquadramento**, como cartório e condomínio. Não há mais nenhum caso de confiança baixa.
> 2. Agropecuária: o Segmento continua Indústria, mas agora com **confiança média**. Não confirma sozinho e cai na revisão do CX.
> 3. Totais atuais: 224 confirmadas · 1108 sugeridas · confiança alta 828, média 504 e baixa 0. Os números das seções 5 e 6 abaixo são da versão anterior a esta atualização.
> 4. **A planilha virou a fonte única das regras.** O arquivo `functions/api/_lib/classificacao-cnae.js` é gerado pelo comando `node dev/cnae/gerar-regras.mjs <planilha>` e não é mais editado à mão; a prova `dev/prova/cnae-planilha.mjs` confere isso. O motor ficou em `_lib/classificar-empresa.js`. A planilha ganhou duas abas: **Natureza jurídica**, que também é fonte, e **Prioridade (leads)**.
> 5. **Leads atuais (só leitura): 81 leads ativos com CNPJ, em 65 CNAEs diferentes.**
>    - 34 (42%) seriam confirmados automaticamente e 47 (58%) ficariam como sugeridos.
>    - Nenhum fica sem classificação. 36 (44%) ficam sem enquadramento completo: falta Ramo, Categoria ou os dois.
>    - Por segmento: Serviços 34, Varejo 27 e Indústria 20.
>    - A lista por CNAE está na aba Prioridade (leads), sem nenhum CNPJ nem nome.
> 6. **Defeito encontrado na consulta de CNPJ (já corrigido).** A OpenCNPJ é a fonte reserva, usada quando a BrasilAPI limita, o que aconteceu em 42 de 81 consultas. Ela devolve os dados com outros nomes de campo (`cnae_principal`, `QSA`, `cnaes[]`), e o CRM não lia esses nomes. Com isso, a consulta voltava sem CNAE e sem sócios. Isso afetava o Fale com a Formatar e o Dossiê. Agora os dois formatos são lidos, e a prova cobre o caso.

**Data:** 26/11/2026 · **Base:** CNAE 2.3, 1332 subclasses oficiais (IBGE/CONCLA)
**Planilha revisada:** `dev/cnae/Tabela-CNAE-Formatar.xlsx`
**Cópia da original:** `dev/cnae/Tabela-CNAE-Formatar-original-2026-11-26.xlsx`
**Motor:** `functions/api/_lib/classificacao-cnae.js`
**Situação:** nada foi aplicado no banco de dados nem em produção. A versão 2.47.0 segue só no ambiente local.

A estrutura da Formatar não mudou. Continuam os 4 Segmentos, 17 Ramos e 62 Categorias, com os mesmos nomes e NIDs; nenhum item foi criado, renomeado ou excluído. Mudou só a associação dos CNAEs a esses cadastros.

---

## 1. Planilha revisada

As quatro abas originais mantêm as mesmas colunas, as listas suspensas e os NIDs:

| Aba | O que mostra |
|---|---|
| Tabela CNAE | Situação com a confiança (verde, amarelo, vermelho ou cinza) e "De onde veio" com a regra e a justificativa |
| Como revisar | Explicação das regras novas |
| Resumo | Antes, depois, diferença e percentuais |
| Listas | Segmentos, Ramos e Categorias com os NIDs |

Também entraram três abas novas, só para leitura. Elas não fazem parte da importação:
- **Alterações:** cada CNAE que mudou, com o antes, o depois e a justificativa.
- **Revisão manual:** os casos de confiança baixa.
- **Sem enquadramento:** as atividades em que falta Ramo, Categoria ou os dois.

A planilha continua sem fórmulas: os indicadores são calculados ao gerar o arquivo. O Resumo ganhou uma linha de conferência (confirmadas + sugeridas + não classificadas = 1332).

## 2 e 3. CNAEs alterados: antes, depois e justificativa

Foram **495 subclasses alteradas**: 177 tiveram o Segmento trocado, 166 o Ramo e 181 a Categoria. A lista completa, linha a linha, está na aba **Alterações**. Os grupos principais:

| Grupo | Antes | Depois | Justificativa |
|---|---|---|---|
| 01–03 Agropecuária, florestal e pesca (122) | sem Segmento | **INDÚSTRIA** / Agronegócio | Diretriz: produção agropecuária é Indústria |
| 016x, 0230, apoio à pesca e à aquicultura | sem Segmento | **SERVIÇOS** / Agronegócio | É prestação de serviço |
| 09 Apoio à extração | Indústria | **SERVIÇOS** / Extração mineral (média) | É prestação de serviço |
| 33 Manutenção e instalação de máquinas (41) | Indústria / Metalúrgica | **SERVIÇOS** / Prestação de serviços (média) | Finalidade comercial: é serviço; manutenção não é metalurgia |
| 4543 Manutenção de motos | Varejo | **SERVIÇOS** | É serviço |
| 07 Minério metálico | Ramo Metalúrgica | sem Ramo | Mineradora não é metalúrgica |
| 5821–5829 Edição integrada à impressão | Ramo Tecnologia | sem Ramo | Erro de prefixo: o "582" não é software |
| 6202/6203 Software | Categoria ERP | sem Categoria | Software não é necessariamente ERP |
| 6810202 Aluguel de imóveis próprios | Imobiliária | sem Categoria | Costuma ser holding patrimonial, não imobiliária |
| 2391501 Britamento de pedras | Marmoraria | sem Categoria | Brita não é marmoraria |
| 4643502 e 4782202 Bolsas, malas e artigos de viagem | Calçados | **Acessórios** | Erro de correspondência |
| 3211603 Cunhagem de moedas | Acessórios | sem Ramo e Categoria | Sem correspondência no cadastro |
| 1813001 Impressão publicitária | Rótulos e etiquetas | Publicidade, sem Categoria | Gráfica publicitária não é etiqueta |
| 5620104 Comida preparada para consumo em casa | Salgados | sem Categoria | Marmita/delivery não é salgado |
| 1013 Produtos de carne | Abatedor | Indústria de alimentos | Fábrica de embutidos não abate |
| 4511102, 4512902, 4541204, 4542102 Seminovos e consignação | sem Categoria | **Revenda multimarcas** (média) | Correspondência provável no cadastro |
| 461x Representantes comerciais | sem Ramo | Ramo pelo produto (média) | Ramo identificável pelo produto representado |
| 43 Serviços especializados de obra | sem Categoria | Prestação de serviços (média); fundação e alvenaria Construtora (média) | Categoria genérica existente no cadastro |
| 1351/4641902/4755503 Cama, mesa e banho | Moda e Vestuário (fábrica) | Móveis e Decorações / Decorações (média) | Cama, mesa e banho é decoração do lar; caso ambíguo |
| Atacado de móveis, luminárias, tapeçaria, joias e limpeza (4649xx) | sem Ramo e Categoria | Ramo e Categoria corretos | Correspondência segura no cadastro |
| 94 Organizações associativas | ONG confirmada | ONG com confiança média; política baixa; conselho profissional Serviços | A natureza jurídica confirma (ver item 7) |

**Confirmação automática:** 121 CNAEs deixaram de se confirmar sozinhos e 8 passaram a se confirmar. A regra agora é a do item 7.

## 4. CNAEs sem enquadramento adequado nos cadastros

Os campos ficaram vazios de propósito, sem preenchimento forçado. A lista linha a linha está na aba **Sem enquadramento**:
- 482 subclasses sem Categoria compatível (têm Ramo);
- 127 sem Ramo compatível (têm Categoria);
- 298 sem Ramo e sem Categoria (só Segmento).

As lacunas mais comuns, por tema:
- **Serviços financeiros e holdings (64, 66):** não há Ramo nem Categoria. Holding (6462/6463) e aluguel de imóveis próprios (6810202) são comuns entre clientes de governança familiar; a atividade real está no CNAE secundário.
- **Educação regular (85):** não há Ramo. Só os cursos técnicos, de idiomas e corporativos têm Categoria.
- **Química, plástico, vidro, papel e celulose, borracha, material elétrico e eletrodomésticos:** não há Ramo.
- **Energia, água, esgoto e resíduos (35–39), administração pública (84) e funerárias (9603):** não há Ramo nem Categoria.
- **Produtores agropecuários:** têm Ramo (Agronegócio), mas nenhuma Categoria de produtor.
- **Cadastros que nenhum CNAE alcança com segurança:** os ramos Ecommerce e Importadora, e as categorias ECOMMERCE, ERP e SALGADOS. Só o CX (ou a IA, a partir do site) consegue atribuí-los.

## 5. CNAEs que precisam de revisão manual

**Revisão obrigatória (confiança baixa): 3.** Estão na aba Revisão manual:
- 9412-0/01 Fiscalização profissional: conselho é autarquia, não ONG;
- 9492-8/00 Organizações políticas: decidir se a Formatar trata partido como ONG;
- 9900-8/00 Organismos internacionais.

**Validação do CX na Etapa 2: 1108 sugeridas.** São 398 com confiança média e as demais com confiança alta, mas algum campo vazio. É o fluxo normal: o CX confere e completa.

Quando a natureza jurídica entra, no cadastro real, outros casos também vão para revisão manual: cartório, condomínio, partido ou empresa com atividade associativa.

## 6. Comparativo quantitativo

| Indicador | Antes | Depois |
|---|---|---|
| Confirmadas automaticamente | 337 (25,3%) | **224 (16,8%)** |
| Sugeridas (o CX valida) | 995 | 1108 |
| Não classificadas | 0 | 0 |
| Com Segmento | 1210 | **1332** |
| Com Ramo | 895 | 907 |
| Com Categoria | 401 | **552** |
| Confiança alta / média / baixa | — | 931 / 398 / 3 |

| Segmento | Antes | Depois |
|---|---|---|
| Indústria | 465 | 532 |
| Serviços | 518 | 576 |
| Varejo | 218 | 216 |
| ONG | 9 | 8 |
| Sem segmento | 122 | 0 |

Na planilha, a confirmação automática caiu de 337 para 224 porque deixou de valer só por ter os três campos. As 224 que ficaram são as de confiança alta. Já no cadastro real, a natureza jurídica pode subir a confiança das ONGs.

## 7. Inconsistências encontradas no motor de classificação (corrigidas)

1. **A confirmação automática dependia só de três campos preenchidos.** Agora cada regra tem uma confiança (alta, média ou baixa), e a confiança final é a menor entre os campos. A confirmação automática exige os três campos **e** confiança alta.
2. **Qualquer natureza jurídica 3xxx virava ONG,** inclusive cartório (3034), condomínio (3085), partido político, mediação/arbitragem e fundo privado. Agora:
   - Associação privada, fundação privada e organização social são ONG. A confiança é alta quando a atividade é social (divisões 94, 87, 88 ou 85) e média nos outros casos.
   - Religiosa, sindical, Sistema S, fundação estrangeira e comunidade indígena são ONG com confiança média.
   - Os demais grupos 3xxx não viram ONG: vale a atividade, e o caso vai para revisão manual se a atividade for associativa.
   - Uma empresa (2xxx) com atividade associativa também vai para revisão manual.
   - Órgão público (1xxx) tem no máximo confiança média.
3. **O código da natureza vindo como texto era ignorado.** A OpenCNPJ manda o código no texto ("399-9 - Associação Privada"). Agora o motor lê o código do texto ou, na falta dele, reconhece pelo nome.
4. **A regra base do segmento deixava 01–03 vazio** e tratava como Indústria as divisões de serviço da seção C (manutenção, 33) e o apoio à extração (09). Também havia o erro do 45.4 (manutenção de motos como Varejo).
5. **Erros de prefixo:** "582" (edição de livros tratada como Tecnologia), "1013" (carne tratada como abate), "07" (mineração tratada como metalúrgica), "2391" (britamento como marmoraria) e "4643/4782" (bolsas como calçados).
6. **Categorias usadas por aproximação,** sem segurança: ERP para software, Imobiliária para holding, Salgados para marmita, Rótulos para impressão publicitária.
7. **Conferência das regras agora automática.** Todos os 519 prefixos (30 exceções de segmento, 232 regras de ramo e 257 de categoria) foram conferidos contra a lista oficial: nenhum código inexistente e nenhuma repetição. A prova `dev/prova/fale.mjs` passou a conferir isso a cada mudança.

## 8. Recomendações técnicas (sem mexer nos cadastros)

1. **Usar o CNAE secundário quando o principal for de holding ou de aluguel próprio.** São os códigos 6462, 6463 e 6810202, comuns em governança familiar. O primeiro CNAE secundário com confiança alta deve servir de sugestão.
2. **Mostrar a confiança ao CX (2.48.0).** A confiança deve aparecer como selo na Etapa 2, e as linhas de confiança baixa devem ir para o filtro "Revisar classificação".
3. **Trazer de volta para as regras as correções do comercial.** Hoje as colunas laranja da planilha são lidas à mão. Uma próxima versão da rotina pode ler essas colunas e propor as regras novas para conferência.
4. **Ecommerce e Importadora** só podem vir do CX ou da IA (2.49.0), a partir do site ou de sinais como importação no CNAE secundário.
5. **Recalibrar depois de uns 30 contatos reais.** A taxa de acerto do confirmado automaticamente, medida pelo que o CX alterou, deve orientar a promoção de regras de média para alta.
6. **Pesos e faixas da nota interna:** continuam como ponto de partida, para recalibrar com o comercial.
