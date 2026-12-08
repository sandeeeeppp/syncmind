/**
 * TOON (Token-Oriented Object Notation) encoder/decoder for uniform tabular arrays.
 * Strictly applied ONLY to uniform arrays of plain objects with >= 2 rows.
 */

export type ToonPrimitive = string | number | boolean | null;
export type ToonRow = Record<string, ToonPrimitive>;

function isPrimitive(val: unknown): val is ToonPrimitive {
  return (
    val === null ||
    typeof val === 'string' ||
    typeof val === 'number' ||
    typeof val === 'boolean'
  );
}

export function canUseToon(rows: unknown[]): rows is ToonRow[] {
  if (!Array.isArray(rows) || rows.length < 2) return false;
  const first = rows[0];
  if (!first || typeof first !== 'object' || Array.isArray(first)) return false;
  const keys = Object.keys(first as Record<string, unknown>);
  if (keys.length === 0) return false;

  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    const rec = row as Record<string, unknown>;
    const rowKeys = Object.keys(rec);
    if (rowKeys.length !== keys.length) return false;
    for (const k of keys) {
      if (!(k in rec) || !isPrimitive(rec[k])) return false;
    }
  }
  return true;
}

function escapeToonCell(value: ToonPrimitive): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const s = value.replace(/\r?\n/g, '\\n');
  if (s.includes(',') || s.includes('"') || s.startsWith(' ') || s.endsWith(' ')) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

export function encodeToonTable(name: string, rows: ToonRow[]): string | null {
  if (!canUseToon(rows)) return null;
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fields = Object.keys(rows[0]);
  const header = `${safeName}[${rows.length}]{${fields.join(',')}}:`;
  const lines = rows.map((row) => '  ' + fields.map((f) => escapeToonCell(row[f])).join(','));
  return [header, ...lines].join('\n');
}

function splitToonRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < line.length) {
        const next = line[i + 1];
        if (next === 'n') {
          cur += '\n';
          i += 1;
          continue;
        }
        if (next === '"' || next === '\\') {
          cur += next;
          i += 1;
          continue;
        }
      }
      if (ch === '"') {
        inQuotes = false;
        continue;
      }
      cur += ch;
    } else {
      if (ch === '"') {
        inQuotes = true;
        continue;
      }
      if (ch === ',') {
        cells.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function parseToonCell(raw: string): ToonPrimitive {
  if (raw === 'null') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  return raw.replace(/\\n/g, '\n');
}

export function decodeToonTable(toon: string): { name: string; rows: ToonRow[] } | null {
  const lines = toon.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  const headerMatch = /^([a-zA-Z0-9_-]+)\[(\d+)\]\{([^}]+)\}:$/.exec(lines[0].trim());
  if (!headerMatch) return null;
  const name = headerMatch[1];
  const expectedRows = Number(headerMatch[2]);
  const fields = headerMatch[3].split(',').map((f) => f.trim());
  const rows: ToonRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rawLine = lines[i].replace(/^\s{2}/, '');
    const cells = splitToonRow(rawLine);
    if (cells.length !== fields.length) return null;
    const row: ToonRow = {};
    fields.forEach((f, idx) => {
      row[f] = parseToonCell(cells[idx]);
    });
    rows.push(row);
  }
  if (rows.length !== expectedRows) return null;
  return { name, rows };
}
