import ExcelJS from "exceljs";
import type { CellValue, Worksheet } from "exceljs";

// exceljs 是 CommonJS 包。Vitest / Next 会转译，具名导入 `import { Workbook }` 看起来能用；
// 但 tsx 直接跑纯 ESM 时，Node 加载器拿不到 CJS 的具名导出，启动即报
// "The requested module 'exceljs' does not provide an export named 'Workbook'"。
const exceljsNamespace = ExcelJS as typeof ExcelJS & { default?: typeof ExcelJS };
const { Workbook } = exceljsNamespace.default ?? exceljsNamespace;

export type WorkbookRow = Record<string, string | number | boolean | null>;
export type WorkbookSheets = Array<{ name: string; rows: WorkbookRow[] }>;

type RawCell = string | number | boolean | Date | null;
type RawRow = Record<string, RawCell>;

const loadWorkbook = async (source: Uint8Array | string) => {
  const workbook = new Workbook();
  if (typeof source === "string") {
    await workbook.xlsx.readFile(source);
  } else {
    // exceljs 把 Buffer 声明成 ArrayBuffer 子类型，实际接受 Uint8Array
    await workbook.xlsx.load(source as unknown as ArrayBuffer);
  }
  return workbook;
};

const unwrapCellValue = (value: CellValue): RawCell => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value === "" ? null : value;

  if (typeof value === "object") {
    if ("richText" in value) {
      const text = value.richText.map((part) => part.text).join("");
      return text === "" ? null : text;
    }
    if ("hyperlink" in value) {
      const text = value.text ?? "";
      return text === "" ? null : text;
    }
    if ("result" in value) {
      return unwrapCellValue(value.result ?? null);
    }
    if ("error" in value) return null;
  }
  return null;
};

const headerKey = (value: RawCell, emptyIndex: { current: number }) => {
  if (value === null) {
    const key = emptyIndex.current === 0 ? "__EMPTY" : `__EMPTY_${emptyIndex.current}`;
    emptyIndex.current += 1;
    return key;
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
};

const usedRange = (worksheet: Worksheet) => {
  const dimensions = worksheet.dimensions;
  return {
    lastRow: Math.max(worksheet.rowCount, worksheet.actualRowCount, dimensions?.bottom ?? 0),
    lastCol: Math.max(worksheet.columnCount, worksheet.actualColumnCount, dimensions?.right ?? 0)
  };
};

/**
 * 把工作表收成行对象。
 * defval === null 时对齐 sheet_to_json({ defval: null })：每个表头键都在，空单元格是 null。
 * defval === undefined 时对齐默认 sheet_to_json：空单元格不出现在行对象里。
 */
const readWorksheetRows = (worksheet: Worksheet, defval: null | undefined): RawRow[] => {
  const { lastRow, lastCol } = usedRange(worksheet);
  if (lastRow < 1 || lastCol < 1) return [];

  const emptyIndex = { current: 0 };
  const headers: string[] = [];
  const headerRow = worksheet.getRow(1);
  for (let col = 1; col <= lastCol; col += 1) {
    headers[col - 1] = headerKey(unwrapCellValue(headerRow.getCell(col).value), emptyIndex);
  }

  const rows: RawRow[] = [];
  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber += 1) {
    const excelRow = worksheet.getRow(rowNumber);
    const row: RawRow = {};
    let hasValue = false;
    for (let col = 1; col <= lastCol; col += 1) {
      const header = headers[col - 1];
      if (header === undefined) continue;
      const value = unwrapCellValue(excelRow.getCell(col).value);
      if (value === null) {
        if (defval !== undefined) row[header] = defval;
      } else {
        row[header] = value;
        hasValue = true;
      }
    }
    if (hasValue) rows.push(row);
  }
  return rows;
};

const collectKeys = (rows: WorkbookRow[]) => {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
};

const createWorkbook = (sheets: WorkbookSheets) => {
  const workbook = new Workbook();
  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    const keys = collectKeys(sheet.rows);
    if (keys.length === 0) continue;
    worksheet.addRow(keys);
    for (const row of sheet.rows) {
      worksheet.addRow(keys.map((key) => {
        const value = row[key];
        return value === undefined || value === "" ? null : value;
      }));
    }
  }
  return workbook;
};

/** 组装好的页签写成 xlsx 字节 */
export const workbookToBuffer = async (sheets: WorkbookSheets): Promise<Uint8Array> => {
  const workbook = createWorkbook(sheets);
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
};

/** 写到磁盘 */
export const writeWorkbookFile = async (sheets: WorkbookSheets, filePath: string): Promise<void> => {
  await createWorkbook(sheets).xlsx.writeFile(filePath);
};

/** 读回来，按页签名索引成行对象——供验收脚本断言用，语义对齐原 sheet_to_json */
export const readWorkbookSheets = async (source: Uint8Array | string): Promise<Record<string, WorkbookRow[]>> => {
  const workbook = await loadWorkbook(source);
  const sheets: Record<string, WorkbookRow[]> = {};
  for (const worksheet of workbook.worksheets) {
    sheets[worksheet.name] = readWorksheetRows(worksheet, undefined).map((row) => {
      const mapped: WorkbookRow = {};
      for (const [key, value] of Object.entries(row)) {
        mapped[key] = value instanceof Date ? value.toISOString().slice(0, 10) : value;
      }
      return mapped;
    });
  }
  return sheets;
};

/**
 * 读第一个工作表为行对象，对齐原 sheet_to_json({ defval: null }) + read({ cellDates: true })：
 * 只读首个页签、第 1 行作表头、空单元格为 null、日期为 Date。
 */
export const readFirstSheetRows = async (source: Uint8Array | string): Promise<Record<string, unknown>[]> => {
  const workbook = await loadWorkbook(source);
  const first = workbook.worksheets[0];
  if (!first) return [];
  return readWorksheetRows(first, null);
};
