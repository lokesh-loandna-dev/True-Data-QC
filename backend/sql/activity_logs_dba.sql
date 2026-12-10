-- Activity Log Table - SQL Server DBA Migration Script
-- Strictly for DBA execution prior to deploying the Activity Log feature.
-- Backend application code performs ONLY DML (SELECT / INSERT) on dbo.activity_logs.

IF OBJECT_ID('dbo.activity_logs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.activity_logs (
        id              INT IDENTITY(1,1) NOT NULL,
        created_at      DATETIME2         NOT NULL DEFAULT SYSUTCDATETIME(),
        action_type     VARCHAR(20)       NOT NULL, -- 'INGESTED', 'UPDATED', 'DELETED'
        module          VARCHAR(50)       NOT NULL, -- 'Loan Package', 'Package Record', 'Data Dictionary'
        entity_id       INT               NULL,     -- loan_packages.id (or NULL for bulk / clear-all)
        loan_id         NVARCHAR(100)     NULL,
        filename        NVARCHAR(500)     NULL,
        ingestion_mode  VARCHAR(50)       NULL,
        record_count    INT               NULL,
        user_id         INT               NULL,
        username        VARCHAR(100)      NULL,
        email           VARCHAR(255)      NULL,
        user_role       VARCHAR(50)       NULL,
        CONSTRAINT PK_activity_logs PRIMARY KEY (id)
    );
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_activity_logs_created_at' AND object_id = OBJECT_ID('dbo.activity_logs')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_activity_logs_created_at
        ON dbo.activity_logs (created_at DESC);
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_activity_logs_action_type' AND object_id = OBJECT_ID('dbo.activity_logs')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_activity_logs_action_type
        ON dbo.activity_logs (action_type);
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_activity_logs_module' AND object_id = OBJECT_ID('dbo.activity_logs')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_activity_logs_module
        ON dbo.activity_logs (module);
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_activity_logs_username' AND object_id = OBJECT_ID('dbo.activity_logs')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_activity_logs_username
        ON dbo.activity_logs (username);
END;
