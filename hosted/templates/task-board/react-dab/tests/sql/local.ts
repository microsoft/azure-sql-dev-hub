import sql from "mssql";
import { owner } from "../../scripts/local-sql.ts";
export { owner, withLocalSql } from "../../scripts/local-sql.ts";

export function asCaller(pool: sql.ConnectionPool, claims = owner) {
  return pool
    .request()
    .input("actor", sql.NVarChar, claims.actor)
    .input("tenant", sql.NVarChar, claims.tenant);
}
export const caller = `
  EXEC sys.sp_set_session_context @key=N'http://schemas.microsoft.com/identity/claims/objectidentifier', @value=@actor;
  EXEC sys.sp_set_session_context @key=N'http://schemas.microsoft.com/identity/claims/tenantid', @value=@tenant;
`;
