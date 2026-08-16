import fs from "node:fs";
import path from "node:path";

export const SAMPLE_WORKBOOK_FILENAME = "1、2026（资产部）授信检查计划（样表）.xlsx";

/**
 * The sample workbook holds real customer data, so it is gitignored (`*.xlsx`)
 * and is not part of the repository. Scripts that need it resolve it at runtime
 * from an explicit env var, the repo root, or the enclosing project directory
 * (which is where it sits when the repo is checked out as a git worktree).
 */
export const sampleWorkbookCandidates = () => {
  const explicit = process.env.SAMPLE_XLSX_PATH?.trim();
  const root = process.cwd();
  return [
    ...(explicit ? [path.resolve(explicit)] : []),
    path.join(root, SAMPLE_WORKBOOK_FILENAME),
    // <project>/.claude/worktrees/<name> -> <project>
    path.resolve(root, "..", "..", "..", SAMPLE_WORKBOOK_FILENAME)
  ];
};

export const resolveSampleWorkbook = () =>
  sampleWorkbookCandidates().find((candidate) => fs.existsSync(candidate)) ?? null;

export const requireSampleWorkbook = () => {
  const found = resolveSampleWorkbook();
  if (found) return found;
  throw new Error(
    `未找到样表 ${SAMPLE_WORKBOOK_FILENAME}。请设置 SAMPLE_XLSX_PATH 指向该文件，或放到以下任一位置：\n` +
      sampleWorkbookCandidates()
        .map((candidate) => `  - ${candidate}`)
        .join("\n")
  );
};
