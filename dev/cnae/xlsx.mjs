/**
 * Gravador mínimo de .xlsx, sem dependência (2.47.0).
 *
 * Só o necessário para uma planilha de revisão: várias abas, cabeçalho
 * fixo com filtro, larguras, quebra de linha, cores de fundo e listas
 * suspensas (validação) apontando para outra aba. O arquivo é um ZIP
 * "armazenado" (sem compressão) com o XML do Office Open.
 *
 * Estilos (índice `s` da célula):
 *   0 normal · 1 cabeçalho (preto, letra branca) · 2 verde · 3 amarelo
 *   4 cinza · 5 laranja-claro (campo para o comercial preencher) · 6 quebra de linha
 *   7 vermelho-claro (confiança baixa: revisão manual)
 */
import { writeFileSync, readFileSync } from 'node:fs';
import { inflateRawSync, deflateRawSync } from 'node:zlib';

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP. `comprimir: true` usa deflate (como o Excel grava); sem ele, armazena. */
export function zip(arquivos, { comprimir = false } = {}) {
  const partes = [];
  const central = [];
  let offset = 0;
  for (const { nome, dados } of arquivos) {
    const n = Buffer.from(nome, 'utf8');
    const d = Buffer.isBuffer(dados) ? dados : Buffer.from(dados, 'utf8');
    const crc = crc32(d);
    const metodo = comprimir ? 8 : 0;
    const corpo = comprimir ? deflateRawSync(d) : d;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(metodo, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(corpo.length, 18); local.writeUInt32LE(d.length, 22);
    local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
    partes.push(local, n, corpo);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(metodo, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(corpo.length, 20); cd.writeUInt32LE(d.length, 24);
    cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(cd, n);
    offset += 30 + n.length + corpo.length;
  }
  const tamCentral = central.reduce((s, b) => s + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, ...central, fim]);
}

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // caracteres de controle não cabem em XML
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function coluna(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * aba = { nome, colunas: [{ titulo, largura }], linhas: [[valor | { v, s }]],
 *         filtro?: true, validacoes?: [{ coluna, origem: "Listas!$A$2:$A$5" }] }
 */
function folha(aba) {
  const linhas = [aba.colunas.map((c) => ({ v: c.titulo, s: 1 })), ...aba.linhas];
  const ultimaCol = coluna(aba.colunas.length - 1);
  const xmlLinhas = linhas.map((l, r) => `<row r="${r + 1}">${l.map((cel, c) => {
    const { v, s } = cel && typeof cel === 'object' ? cel : { v: cel, s: 0 };
    const ref = `${coluna(c)}${r + 1}`;
    if (typeof v === 'number') return `<c r="${ref}" s="${s || 0}"><v>${v}</v></c>`;
    return `<c r="${ref}" s="${s || 0}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = aba.colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.largura || 14}" customWidth="1"/>`).join('');
  const total = linhas.length;
  const validacoes = (aba.validacoes || []).map((v) =>
    `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${v.coluna}2:${v.coluna}${Math.max(total, 2)}"><formula1>${esc(v.origem)}</formula1></dataValidation>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheetViews><sheetView workbookViewId="0"${aba.filtro ? '' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${cols}</cols><sheetData>${xmlLinhas}</sheetData>`
    + (aba.filtro ? `<autoFilter ref="A1:${ultimaCol}${total}"/>` : '')
    + (validacoes ? `<dataValidations count="${aba.validacoes.length}">${validacoes}</dataValidations>` : '')
    + '</worksheet>';
}

const ESTILOS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
  + '<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + ['FF000000', 'FFE8F6EE', 'FFFFF4D6', 'FFEDEDED', 'FFFEECE8', 'FFFAD4D4']
    .map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')
  + '</fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="8">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"><alignment vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"><alignment vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"><alignment vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1"><alignment vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="7" borderId="0" xfId="0" applyFill="1"><alignment vertical="top"/></xf>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>';

export function gravarXlsx(caminho, abas) {
  const nomesAbas = abas.map((a, i) => `<sheet name="${esc(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
  const filtros = abas.map((a, i) => a.filtro
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(a.nome)}'!$A$1:$${coluna(a.colunas.length - 1)}$${a.linhas.length + 1}</definedName>` : '').join('');
  const arquivos = [
    { nome: '[Content_Types].xml', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + abas.map((a, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + '</Types>' },
    { nome: '_rels/.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>' },
    { nome: 'xl/workbook.xml', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<sheets>${nomesAbas}</sheets>${filtros ? `<definedNames>${filtros}</definedNames>` : ''}</workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + abas.map((a, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + '</Relationships>' },
    { nome: 'xl/styles.xml', dados: ESTILOS },
    ...abas.map((a, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: folha(a) }))
  ];
  writeFileSync(caminho, zip(arquivos));
}

/* ==========================================================================
   LEITURA — o que o Excel (ou o Google Planilhas) grava de volta:
   ZIP com deflate, textos em sharedStrings.xml ou inline, células vazias
   omitidas. Devolve { 'Nome da aba': [[valor da col A, col B, ...], ...] }.
   ========================================================================== */

function unzip(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('Arquivo não é um .xlsx válido (ZIP sem diretório central).');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const arquivos = new Map();
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP corrompido.');
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20);
    const nLen = buf.readUInt16LE(p + 28), eLen = buf.readUInt16LE(p + 30), cLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.slice(p + 46, p + 46 + nLen).toString('utf8');
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const dados = buf.slice(ini, ini + tamComp);
    arquivos.set(nome.replace(/^\//, ''), metodo === 8 ? inflateRawSync(dados) : dados);
    p += 46 + nLen + eLen + cLen;
  }
  return arquivos;
}

const desescapar = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** O texto de um nó com <t>...</t> (vários, nos textos com formatação). */
const textoDosT = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => desescapar(m[1] || '')).join('');

const indiceDaColuna = (ref) => {
  const letras = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export function lerXlsx(caminho) {
  const arq = unzip(readFileSync(caminho));
  const ler = (n) => (arq.get(n) ? arq.get(n).toString('utf8') : null);
  const workbook = ler('xl/workbook.xml');
  const rels = ler('xl/_rels/workbook.xml.rels') || '';
  if (!workbook) throw new Error('Arquivo não é uma planilha (falta xl/workbook.xml).');

  const alvo = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [
    (m[0].match(/\bId="([^"]+)"/) || [])[1], (m[0].match(/\bTarget="([^"]+)"/) || [])[1]
  ]));
  const compartilhados = [...(ler('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDosT(m[1]));

  const abas = {};
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = desescapar((m[0].match(/\bname="([^"]*)"/) || [])[1] || '');
    const rid = (m[0].match(/\br:id="([^"]+)"/) || [])[1];
    let destino = alvo.get(rid) || '';
    destino = destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`;
    const xml = ler(destino);
    if (!xml) continue;
    const linhas = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const num = Number((r[1].match(/\br="(\d+)"/) || [])[1]) || linhas.length + 1;
      const celulas = [];
      for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
        const tipo = (attrs.match(/\bt="([^"]+)"/) || [])[1];
        const corpo = c[2] || '';
        let valor = '';
        if (tipo === 'inlineStr') valor = textoDosT(corpo);
        else {
          const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          if (v != null) valor = tipo === 's' ? (compartilhados[Number(v)] ?? '') : desescapar(v);
        }
        if (ref) celulas[indiceDaColuna(ref)] = valor;
      }
      linhas[num - 1] = Array.from(celulas, (x) => x ?? '');
    }
    abas[nome] = Array.from(linhas, (l) => l || []);
  }
  return abas;
}
