/**
 * _lib/documento.js — validação de CPF e CNPJ.
 *
 * O documento é a identidade do lead: alimenta o contexto da IA no
 * dossiê e é o que impede duplicidade. Por isso a validação usa o
 * dígito verificador, não apenas a contagem de dígitos — um número
 * digitado errado quase sempre falha nessa conta.
 *
 * Vive aqui, e não dentro de uma rota, porque o cadastro manual e a
 * importação em lote precisam da mesma regra. Duas cópias divergiriam.
 *
 * 2.47.0 — CNPJ ALFANUMÉRICO (Receita, em produção desde julho/2026): as
 * 12 primeiras posições aceitam 0-9 e A-Z; os 2 dígitos verificadores
 * continuam numéricos. O DV é o mesmo módulo 11, com o valor de cada
 * caractere = código ASCII − 48 (para os dígitos, dá o próprio dígito:
 * os CNPJs numéricos continuam valendo do mesmo jeito). Grava-se como
 * TEXTO em maiúsculas, nunca como número.
 */

export function soDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * O documento como se grava: só dígitos (CPF, CNPJ numérico) ou, se vier
 * com letras e der 14 caracteres, o CNPJ alfanumérico em maiúsculas.
 * Texto qualquer com letras ("CNPJ: 11.222...") cai para só dígitos.
 */
export function limparDocumento(valor) {
  const alfa = String(valor || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (/[A-Z]/.test(alfa) && alfa.length === 14 && /^[0-9A-Z]{12}\d{2}$/.test(alfa)) return alfa;
  return soDigitos(valor);
}

export function cnpjValido(valor) {
  const c = limparDocumento(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c)) return false;
  if (/^(\d)\1{13}$/.test(c)) return false;

  const calcular = (base, pesoInicial) => {
    let soma = 0;
    let peso = pesoInicial;
    for (const ch of base) {
      soma += (ch.charCodeAt(0) - 48) * peso;
      peso = peso === 2 ? 9 : peso - 1;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };

  return calcular(c.slice(0, 12), 5) === Number(c[12])
      && calcular(c.slice(0, 13), 6) === Number(c[13]);
}

export function cpfValido(valor) {
  const c = soDigitos(valor);
  if (c.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(c)) return false;

  const dv = (ate) => {
    let soma = 0;
    for (let i = 0; i < ate; i++) soma += Number(c[i]) * (ate + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };

  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

/** 'PF' (CPF válido), 'PJ' (CNPJ válido, numérico ou alfanumérico) ou null. */
export function tipoDocumento(valor) {
  const d = limparDocumento(valor);
  if (d.length === 11 && /^\d+$/.test(d)) return cpfValido(d) ? 'PF' : null;
  if (d.length === 14) return cnpjValido(d) ? 'PJ' : null;
  return null;
}

/** Aceita CPF (11 dígitos) ou CNPJ (14, numérico ou alfanumérico). */
export function documentoValido(valor) {
  return tipoDocumento(valor) !== null;
}

export function formatarDocumento(valor) {
  const d = limparDocumento(valor);
  if (d.length === 14) {
    return `${d.slice(0,2)}.${d.slice(2,5)}.${d.slice(5,8)}/${d.slice(8,12)}-${d.slice(12)}`;
  }
  if (d.length === 11) {
    return `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6,9)}-${d.slice(9)}`;
  }
  return valor || '';
}
