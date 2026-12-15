CREATE OR ALTER PROCEDURE app.task_command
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
      WHERE [key] NOT IN (N'id', N'version', N'title', N'priority', N'projectId', N'memberId', N'status', N'dueDate')
        OR DATALENGTH([key]) <> DATALENGTH(TRIM([key]))
        OR ([key] IN (N'id', N'version', N'projectId', N'memberId') AND NOT ([key] = N'memberId' AND [type] = 0)
            AND ([type] <> 2 OR TRY_CONVERT(int, [value]) IS NULL OR TRY_CONVERT(int, [value]) <= 0))
        OR ([key] = N'title' AND ([type] <> 1 OR DATALENGTH([value]) > 240 OR LEN(TRIM([value])) = 0))
        OR ([key] = N'status' AND ([type] <> 1 OR [value] COLLATE Latin1_General_100_BIN2 NOT IN (N'todo',N'doing',N'done') OR DATALENGTH([value]) <> DATALENGTH(TRIM([value]))))
        OR ([key] = N'priority' AND ([type] <> 1 OR [value] COLLATE Latin1_General_100_BIN2 NOT IN (N'high',N'normal',N'low') OR DATALENGTH([value]) <> DATALENGTH(TRIM([value]))))
        OR ([key] = N'dueDate' AND [type] <> 0 AND ([type] <> 1 OR DATALENGTH([value]) <> 20 OR TRY_CONVERT(date, [value], 23) IS NULL OR CONVERT(char(10), TRY_CONVERT(date, [value], 23), 23) <> [value]))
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
            INSERT dbo.Tasks ([title], [priority], [projectId], [memberId], [status], [dueDate])
            VALUES (JSON_VALUE(@payload, '$.title'), JSON_VALUE(@payload, '$.priority'), JSON_VALUE(@payload, '$.projectId'), JSON_VALUE(@payload, '$.memberId'), JSON_VALUE(@payload, '$.status'), JSON_VALUE(@payload, '$.dueDate'));
            SELECT @id = CONVERT(int, SCOPE_IDENTITY()), @version = 1, @code = 'applied';
          END
          ELSE
          BEGIN
            IF @action = 'update'
              UPDATE dbo.Tasks SET
                [title] = JSON_VALUE(@payload, '$.title'),
                [priority] = JSON_VALUE(@payload, '$.priority'),
                [projectId] = JSON_VALUE(@payload, '$.projectId'),
                [memberId] = JSON_VALUE(@payload, '$.memberId'),
                [status] = JSON_VALUE(@payload, '$.status'),
                [dueDate] = JSON_VALUE(@payload, '$.dueDate'),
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
