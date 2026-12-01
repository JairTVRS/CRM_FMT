/**
 * _lib/ptax.js — a cotação do dólar (PTAX, Banco Central) do dia do cadastro.
 *
 * Usada no Fale com a Formatar (2.47.0) para quem está fora do Brasil e
 * informa o faturamento em US$: o CX vê a faixa convertida em R$, com a
 * observação "Convertido a R$ X em DD/MM/AAAA".
 *
 * Fim de semana e feriado não têm PTAX: pede os últimos 10 dias e fica com
 * a cotação mais recente. Falhou (fora do ar, demorou)? Devolve null e o
 * cadastro segue sem conversão — nunca trava o envio.
 */

const TIMEOUT_MS = 6000;

/** "MM-DD-AAAA", o formato que a API do BC pede. */
const dataBc = (d) => {
  const x = new Date(d.getTime() - 3 * 3600 * 1000);   // Brasília
  return `${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}-${x.getUTCFullYear()}`;
};

export function urlPtax(agora = new Date()) {
  const inicio = new Date(agora.getTime() - 10 * 24 * 3600 * 1000);
  return 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/'
    + 'CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)'
    + `?@dataInicial='${dataBc(inicio)}'&@dataFinalCotacao='${dataBc(agora)}'`
    + '&$format=json&$select=cotacaoVenda,dataHoraCotacao';
}

/** @returns {Promise<{ valor: number, data: string, fonte: string } | null>} */
export async function cotacaoDolar(agora = new Date()) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(urlPtax(agora), { signal: controle.signal, headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; cotacao/1.0)' } });
    if (!r.ok) return null;
    const j = await r.json();
    const lista = Array.isArray(j?.value) ? j.value.filter((v) => Number(v?.cotacaoVenda) > 0) : [];
    if (!lista.length) return null;
    const ultima = lista.sort((a, b) => String(a.dataHoraCotacao).localeCompare(String(b.dataHoraCotacao))).pop();
    const m = String(ultima.dataHoraCotacao).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return {
      valor: Math.round(Number(ultima.cotacaoVenda) * 10000) / 10000,
      data: m ? `${m[3]}/${m[2]}/${m[1]}` : null,
      fonte: 'PTAX (venda) do Banco Central'
    };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
