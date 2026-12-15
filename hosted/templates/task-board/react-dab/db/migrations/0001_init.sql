CREATE TABLE app.Owners (
    tenantId uniqueidentifier NOT NULL,
    actorId uniqueidentifier NOT NULL,
    PRIMARY KEY (tenantId, actorId)
);

CREATE TABLE dbo.Projects (id int PRIMARY KEY, name nvarchar(80) NOT NULL);
CREATE TABLE dbo.Members (id int PRIMARY KEY, name nvarchar(80) NOT NULL);
CREATE TABLE dbo.Tasks (
    id int IDENTITY(1,1) PRIMARY KEY,
    title nvarchar(120) NOT NULL CHECK (LEN(TRIM(title)) > 0),
    status varchar(8) NOT NULL CHECK (status IN ('todo', 'doing', 'done')),
    priority varchar(8) NOT NULL CHECK (priority IN ('high', 'normal', 'low')),
    projectId int NOT NULL REFERENCES dbo.Projects(id),
    memberId int NULL REFERENCES dbo.Members(id),
    dueDate date NULL,
    version int NOT NULL DEFAULT 1
);
CREATE INDEX IX_Tasks_Project ON dbo.Tasks(projectId, memberId, dueDate, id);

CREATE TABLE app.Commands (
    requestId uniqueidentifier PRIMARY KEY,
    tenantId uniqueidentifier NOT NULL,
    actorId uniqueidentifier NOT NULL,
    payloadHash binary(32) NOT NULL,
    taskId int NOT NULL,
    version int NOT NULL,
    appliedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
);
