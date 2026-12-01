# Fale com a Formatar — 2.47.0

**Versão do manual:** 1.0 · 26/11/2026
**Especificação:** `docs/Especificacao-Fale-com-a-Formatar-v1.0.md` · **Visual:** `docs/Prototipo-Cadastro-Cliente-v0.4.html`
**Situação:** publicada em 01/12/2026. A revisão da tabela CNAE pelo comercial foi aprovada sem correções (o aviso de privacidade provisório foi aprovado pelo Jair em 26/11).

## 1. O que muda

- **Página nova `/fale`**, pública: a tela única de primeiro contato. Ela substitui o questionário da BIO (2.46.0). Os botões "Vamos conversar" e "Falar com um especialista" da `/bio` levam para ela. O desafio escolhido vai junto como pista para o CX. O link `/bio#conversar` agora leva direto para `/fale`.
- **Campos da tela:**
  - pessoas, faturamento (em R$, ou em US$ para empresa de fora), momento e decisão ("Somente eu" é exclusiva);
  - nome, cargo (17 da lista), WhatsApp e e-mail (opcional);
  - CNPJ ou CPF (o CNPJ alfanumérico é aceito), ou, fora do Brasil, país, site e nome da empresa;
  - sócios e autorização da LGPD.
- **CNPJ válido:** o servidor consulta a Receita e mostra a razão social. O quadro de sócios vem pré-marcado: o cliente desmarca quem saiu e acrescenta quem falta. Se o cargo for Sócio, quem preenche entra como "Você".
  - Se a consulta falhar, abre o campo "Nome da empresa". O cadastro nunca trava.
- **Confirmação:** "Recebemos suas informações, {nome}!", com o número do WhatsApp e "Corrigir número", válido por 30 minutos.
- **No CRM:** o lead entra em **Novo Lead**, sem responsável, com o canal **"Fale com a Formatar"**. Ele chega com:
  - Segmento, Ramo e Categoria pelo CNAE;
  - a nota interna (0 a 100) e a faixa (A Quente ≥ 70, B Morno 45–69, C Frio < 45);
  - cidade, pessoa de contato com cargo, sócios, e as respostas nas observações e no relógio da ficha.
- **Não duplica pela chave** (CNPJ, CPF ou domínio do site): o envio é anexado ao lead que já existe. O que já estava preenchido não é apagado, e a nota passa a ser a do envio mais novo.
  - **Telefone igual não anexa.** O relógio da ficha mostra o aviso "Possível duplicado: mesmo WhatsApp de <lead>".
- **CNPJ alfanumérico no sistema todo:** validação, gravação em maiúsculas e exibição com as letras na lista, na ficha, no Dossiê e na importação.
- **Correção na ficha:** o lead que já estava sem documento (vindo de fora do Brasil, da BIO ou de importação antiga; eram 17 em produção) agora salva. Quem já tem documento continua não podendo apagá-lo.
- **Correção na consulta de CNPJ:** a BrasilAPI e a OpenCNPJ recusavam a chamada sem User-Agent (429 e 403). Agora a consulta manda um User-Agent genérico. Isso vale também para o Dossiê.

## 2. Instalação (na publicação)

1. Migração **032**, no remoto, uma instrução por `--command`, porque o `--file` falha com "Authentication error 10000". As instruções estão em `db/migracao-032-fale-com-a-formatar.sql`, e a conferência está no cabeçalho do arquivo.
2. `npm run versao 2.47.0`, depois commit `v2.47.0 - ...` e push. O push pede confirmação.
3. Conferir em produção:
   - `/fale` abre;
   - `/publico/fale` entrega as listas;
   - `/publico/cnpj?c=<um CNPJ>` responde, chamado do próprio site;
   - um envio de teste (com um CPF ou CNPJ seu) cria o lead.

## 3. Decisões técnicas

| Tema | Decisão |
|---|---|
| Consulta do CNPJ | Função do próprio Pages (`functions/publico/cnpj.js`), que já roda como worker. Usa a mesma `consultarCnpj` e a mesma tabela `cache_cnpj` (30 dias) do Dossiê. Devolve só razão, fantasia, cidade/UF e nomes do QSA. Aceita só chamada do próprio site e no máximo 20 consultas por hora por aparelho (hash do IP, tabela `publico_limites`). |
| Confiança | O servidor refaz a consulta no envio (do cache) e só aceita como "sócio da Receita" quem está no QSA que ele leu. O resto vira "cliente". |
| Tabela CNAE | `functions/api/_lib/classificacao-cnae.js`, revisada por completo em 26/11 (relatório em `dev/cnae/Revisao-CNAE-2026-11-26.md`). Segmento: agro, extração e transformação = Indústria; comércio = Varejo; serviço = Serviços (inclusive manutenção de máquinas); ONG pela atividade e pela natureza jurídica (cartório, condomínio e partido não são ONG). Ramo e Categoria pela regra mais específica; campo vazio quando não há correspondência segura. Cada regra tem confiança alta, média ou baixa; confirmação automática só com os três campos **e** confiança alta. A confiança vai no registro do envio (`classificacao.confianca`), sem mudar o banco. Nos leads, os três ficam em texto; os NIDs estão nas listas do arquivo. |
| Planilha = fonte única | Desde 26/11, `functions/api/_lib/classificacao-cnae.js` é **gerado** da planilha por `node dev/cnae/gerar-regras.mjs <planilha>`: confere nomes contra a aba Listas (estrutura imutável), códigos contra o CNAE oficial e a aba Natureza jurídica; arquiva a planilha recebida em `dev/cnae/revisoes/`; grava as regras e devolve a planilha limpa. Linha corrigida pelo comercial vira confiança alta; "(deixar vazio)" apaga um campo. A prova `cnae-planilha.mjs` falha se o arquivo for editado à mão. O motor (natureza jurídica, confiança, status) fica em `_lib/classificar-empresa.js`. |
| Planilha de revisão | `node dev/cnae/planilha.mjs` gera `dev/cnae/Tabela-CNAE-Formatar.xlsx` com as 1332 subclasses oficiais (lista do IBGE em `dev/cnae/cnae-subclasses.json`; `--baixar` atualiza; `--conferir` lista o que cada regra pega). |
| Dados | Nada paralelo: o contato vira **lead**; cada envio fica em `bio_respostas` com `formulario = 'fale-v1'` e o registro da seção 10 no JSON `respostas`; os sócios ficam em `lead_socios` (quem foi desmarcado tem `ativo = 0`); a coluna nova `classif_status` não se confunde com a `classificacao` (complexidade de 1 a 6). |
| Nota interna | Calculada no servidor (`calcularNota`); os pesos ficam em um lugar só para recalibrar com o comercial depois de uns 30 contatos. O cliente nunca a vê. |
| PTAX | Só para empresa de fora: a cotação de venda mais recente dos últimos 10 dias (o Banco Central não publica em fim de semana e feriado). Se falhar, o cadastro segue sem conversão. |
| Robôs | Campo-isca `fax` (o `site` agora é campo de verdade), tempo mínimo de 4 s, 5 envios por hora por aparelho, só do próprio site, corpo de até 16 KB. |
| Corrigir número | Token de 48 caracteres devolvido no envio; só o hash é gravado; vale 30 minutos. Troca o telefone só do lead que o envio **criou**; no lead que já existia, fica apenas o registro no relógio. |
| Rota antiga | `/publico/questionario` fica no ar uma versão, para quem ainda tem a `/bio` antiga em cache no celular. Sai na 2.48.0. |

## 4. Como verificar

- `npm run prova` roda tudo, inclusive a `dev/prova/fale.mjs`, com 119 conferências: documento, CNAE, nota, validação, criação, anexo, duplicado, CPF, ONG, consulta fora do ar, exterior com PTAX, corrigir número, robôs, sem a migração, consulta pública e páginas.
- No local: `npm run dev:hub` e `npm run dev`; abrir `http://127.0.0.1:3000/fale`.

## 5. Pendente

| # | Item | Dono |
|---|---|---|
| 1 | ~~Revisar a tabela CNAE (colunas laranja da planilha)~~ feito em 01/12/2026, sem correções | Comercial |
| 2 | Aviso de privacidade provisório (`public/fale.html`) aprovado pelo Jair em 26/11; trocar quando o jurídico mandar o texto final | Jurídico |
| 3 | CSV dos cargos com NID (hoje grava a chave) | Jair |
| 4 | Logo oficial e fonte Urbane Rounded (hoje `logo-preta.png` e Nunito) | Jair |
| 5 | Validar faixas em US$ e pesos da nota | Comercial |
| 6 | 2.48.0: painel do CX na ficha, filtros por faixa, menu "Funil de Vendas", Contatado/Agendado no relógio | Projeto |
| 7 | 2.49.0: nome pelo site e IA de classificação (exterior e CPF) | Projeto |
