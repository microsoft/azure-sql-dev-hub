-- @fixture is the packaged synthetic JSON. Seed once in the initial migration.
INSERT dbo.Projects (id, name)
SELECT id, name FROM OPENJSON(@fixture, '$.projects') WITH (id int, name nvarchar(80));
INSERT dbo.Members (id, name)
SELECT id, name FROM OPENJSON(@fixture, '$.members') WITH (id int, name nvarchar(80));
SET IDENTITY_INSERT dbo.Tasks ON;
INSERT dbo.Tasks (id, title, status, priority, projectId, memberId, dueDate)
SELECT id, title, status, priority, projectId, memberId, dueDate FROM OPENJSON(@fixture, '$.tasks')
WITH (id int, title nvarchar(120), status varchar(8), priority varchar(8), projectId int, memberId int, dueDate date);
SET IDENTITY_INSERT dbo.Tasks OFF;
