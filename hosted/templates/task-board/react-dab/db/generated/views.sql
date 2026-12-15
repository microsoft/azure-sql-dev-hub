CREATE OR ALTER VIEW app.caller AS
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
SELECT id, title, status, priority, projectId, memberId, CONVERT(char(10), dueDate, 23) AS dueDate, version
FROM dbo.Tasks WHERE EXISTS (SELECT 1 FROM app.caller);
GO
CREATE OR ALTER VIEW app.v_projects AS
SELECT id, name FROM dbo.Projects WHERE EXISTS (SELECT 1 FROM app.caller);
GO
CREATE OR ALTER VIEW app.v_members AS
SELECT id, name FROM dbo.Members WHERE EXISTS (SELECT 1 FROM app.caller);
