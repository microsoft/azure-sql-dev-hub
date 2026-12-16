import type { Field } from "./model.ts";

// All identifiers have passed the ASCII AppModel grammar. No label, user SQL,
// fixture value or provider input becomes executable SQL.
function projection({ id, kind }: Field) {
  if (kind === "date") return `, CONVERT(char(10), [${id}], 23) AS [${id}]`;
  // The sign, 16 digits, point and two fractional digits fit in 20 bytes.
  // DAB must keep the exact text even beyond JavaScript's safe integer range.
  if (kind === "decimal") return `, CONVERT(varchar(20), [${id}]) AS [${id}]`;
  return `, [${id}]`;
}

export function buildViews(fields: Field[]) {
  return `CREATE OR ALTER VIEW app.caller AS
SELECT actorId, tenantId FROM app.Owners
CROSS APPLY (SELECT
  CONVERT(nvarchar(4000), SESSION_CONTEXT(N'http://schemas.microsoft.com/identity/claims/objectidentifier')) AS actor,
  CONVERT(nvarchar(4000), SESSION_CONTEXT(N'http://schemas.microsoft.com/identity/claims/tenantid')) AS tenant
) claims
WHERE DATALENGTH(actor) = 72 AND DATALENGTH(tenant) = 72
  AND actorId = TRY_CONVERT(uniqueidentifier, actor)
  AND tenantId = TRY_CONVERT(uniqueidentifier, tenant);
GO
CREATE OR ALTER VIEW app.v_tasks AS
SELECT id, title, status, priority, projectId, memberId, CONVERT(char(10), dueDate, 23) AS dueDate, version${fields.map(projection).join("")}
FROM dbo.Tasks WHERE EXISTS (SELECT 1 FROM app.caller);
GO
CREATE OR ALTER VIEW app.v_projects AS
SELECT id, name FROM dbo.Projects WHERE EXISTS (SELECT 1 FROM app.caller);
GO
CREATE OR ALTER VIEW app.v_members AS
SELECT id, name FROM dbo.Members WHERE EXISTS (SELECT 1 FROM app.caller);
`;
}

function invalid({ id, kind }: Field) {
  const predicate = {
    shortText: "[type] <> 1 OR DATALENGTH([value]) > 160",
    integer: "[type] <> 2 OR TRY_CONVERT(int, [value]) IS NULL",
    date: "[type] <> 1 OR DATALENGTH([value]) <> 20 OR TRY_CONVERT(date, [value], 23) IS NULL OR CONVERT(char(10), TRY_CONVERT(date, [value], 23), 23) <> [value]",
    // TRY_CONVERT alone rounds excess fractional digits. Require an exact
    // canonical string including the scale, sign and absence of padding.
    decimal:
      "[type] <> 1 OR DATALENGTH([value]) NOT BETWEEN 8 AND 40 OR TRY_CONVERT(decimal(18,2), [value]) IS NULL OR DATALENGTH([value]) <> DATALENGTH(CONVERT(nvarchar(20), TRY_CONVERT(decimal(18,2), [value]))) OR [value] COLLATE Latin1_General_100_BIN2 <> CONVERT(nvarchar(20), TRY_CONVERT(decimal(18,2), [value]))",
    boolean: "[type] <> 3",
  }[kind];
  return `([key] = N'${id}' AND [type] <> 0 AND (${predicate}))`;
}

export function buildCommand(fields: Field[]) {
  const keys = [
    "id",
    "version",
    "title",
    "priority",
    "projectId",
    "memberId",
    "status",
    "dueDate",
    ...fields.map((f) => f.id),
  ];
  const columns = [
    "title",
    "priority",
    "projectId",
    "memberId",
    "status",
    "dueDate",
    ...fields.map((f) => f.id),
  ];
  const values = columns.map((name) => `JSON_VALUE(@payload, '$.${name}')`);
  // Retained versions lack newer nullable fields. Omission must preserve
  // the value, while an explicit JSON null still clears it.
  const update = columns.map((name, i) =>
    fields.some((f) => f.id === name)
      ? `[${name}] = CASE WHEN JSON_PATH_EXISTS(@payload, '$.${name}') = 1 THEN ${values[i]} ELSE [${name}] END`
      : `[${name}] = ${values[i]}`,
  );
  return `CREATE OR ALTER PROCEDURE app.task_command
  @requestId uniqueidentifier, @action nvarchar(30), @payload nvarchar(max)
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;
  DECLARE @actor uniqueidentifier, @tenant uniqueidentifier,
          @code varchar(40) = 'invalid_request', @id int, @version int,
          @hash binary(32), @existing binary(32), @savedActor uniqueidentifier, @savedTenant uniqueidentifier;

  SELECT @actor = actorId, @tenant = tenantId FROM app.caller;
  IF @actor IS NULL OR @tenant IS NULL SET @code = 'access_denied';
  ELSE IF @requestId IS NOT NULL AND ISJSON(@payload, OBJECT) = 1 AND DATALENGTH(@payload) <= 16384
      AND @action COLLATE Latin1_General_100_BIN2 IN (N'create', N'update', N'delete')
      AND DATALENGTH(@action) = 12
  BEGIN
    SELECT @id = TRY_CONVERT(int, JSON_VALUE(@payload, '$.id')),
           @version = TRY_CONVERT(int, JSON_VALUE(@payload, '$.version'));
    IF NOT EXISTS (
      SELECT 1 FROM OPENJSON(@payload)
      WHERE [key] NOT IN (${keys.map((key) => `N'${key}'`).join(", ")})
        OR DATALENGTH([key]) <> DATALENGTH(TRIM([key]))
        OR ([key] IN (N'id', N'version', N'projectId', N'memberId') AND NOT ([key] = N'memberId' AND [type] = 0)
            AND ([type] <> 2 OR TRY_CONVERT(int, [value]) IS NULL OR TRY_CONVERT(int, [value]) <= 0))
        OR ([key] = N'title' AND ([type] <> 1 OR DATALENGTH([value]) > 240 OR LEN(TRIM([value])) = 0))
        OR ([key] = N'status' AND ([type] <> 1 OR [value] COLLATE Latin1_General_100_BIN2 NOT IN (N'todo',N'doing',N'done') OR DATALENGTH([value]) <> DATALENGTH(TRIM([value]))))
        OR ([key] = N'priority' AND ([type] <> 1 OR [value] COLLATE Latin1_General_100_BIN2 NOT IN (N'high',N'normal',N'low') OR DATALENGTH([value]) <> DATALENGTH(TRIM([value]))))
        OR ${invalid({ id: "dueDate", kind: "date", card: true, label: "" })}${fields.map((f) => "\n        OR " + invalid(f)).join("")}
    ) AND NOT EXISTS (SELECT [key] FROM OPENJSON(@payload) GROUP BY [key] HAVING COUNT(*) > 1)
    AND ((@action = 'create' AND @id IS NULL AND @version IS NULL)
      OR (@action <> 'create' AND @id IS NOT NULL AND @version IS NOT NULL))
    AND (@action = 'delete' OR (
      JSON_VALUE(@payload,'$.title') IS NOT NULL AND JSON_VALUE(@payload,'$.status') IS NOT NULL
      AND JSON_VALUE(@payload,'$.priority') IS NOT NULL
      AND EXISTS (SELECT 1 FROM dbo.Projects WHERE id = TRY_CONVERT(int, JSON_VALUE(@payload,'$.projectId')))
      AND (JSON_VALUE(@payload,'$.memberId') IS NULL OR EXISTS
          (SELECT 1 FROM dbo.Members WHERE id = TRY_CONVERT(int, JSON_VALUE(@payload,'$.memberId'))))
    ))
    BEGIN
      SET @hash = HASHBYTES('SHA2_256', @action + @payload);
      BEGIN TRY
        BEGIN TRANSACTION;
        IF NOT EXISTS (SELECT 1 FROM app.caller WITH (HOLDLOCK) WHERE tenantId = @tenant AND actorId = @actor)
          THROW 51003, 'Access changed. No operation was applied.', 1;
        SELECT @existing = payloadHash, @savedActor = actorId, @savedTenant = tenantId,
               @id = taskId, @version = version
        FROM app.Commands WITH (UPDLOCK, HOLDLOCK) WHERE requestId = @requestId;
        IF @existing IS NOT NULL
          SET @code = CASE WHEN @hash = @existing AND @savedActor = @actor AND @savedTenant = @tenant
                           THEN 'applied' ELSE 'request_id_conflict' END;
        ELSE
        BEGIN
          IF @action = 'create'
          BEGIN
            INSERT dbo.Tasks (${columns.map((c) => `[${c}]`).join(", ")})
            VALUES (${values.join(", ")});
            SELECT @id = CONVERT(int, SCOPE_IDENTITY()), @version = 1, @code = 'applied';
          END
          ELSE
          BEGIN
            IF @action = 'update'
              UPDATE dbo.Tasks SET
                ${update.join(",\n                ")},
                version = version + 1
              WHERE id = @id AND version = @version;
            ELSE
              DELETE dbo.Tasks WHERE id = @id AND version = @version;
            IF @@ROWCOUNT = 1 SELECT @version = @version + 1, @code = 'applied';
            ELSE SET @code = 'version_conflict';
          END;
          IF @code = 'applied'
            INSERT app.Commands(requestId, tenantId, actorId, payloadHash, taskId, version)
            VALUES (@requestId, @tenant, @actor, @hash, @id, @version);
        END;
        COMMIT;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK;
        THROW;
      END CATCH;
    END;
  END;
  SELECT @code AS code, CASE WHEN @code = 'applied' THEN @id END AS id,
         CASE WHEN @code = 'applied' THEN @version END AS version;
END;
`;
}
