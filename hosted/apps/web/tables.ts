import type { AppModel } from "../../packages/contracts/index.ts";
import { columns, type Table } from "../../packages/preview-data/columns.ts";
export { tables, type Table } from "../../packages/preview-data/columns.ts";

export function tableColumns(table: Table, model: AppModel) {
  return columns(table, model).map(({ id, sql, nullable, usage }) => [
    id,
    sql,
    nullable ? "Yes" : "No",
    usage,
  ]);
}
