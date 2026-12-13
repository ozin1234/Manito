CREATE TABLE IF NOT EXISTS department (
    id BIGINT PRIMARY KEY,
    name VARCHAR(80) NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS report (
    id UUID PRIMARY KEY,
    receipt UUID NOT NULL UNIQUE,
    category VARCHAR(20) NOT NULL CHECK (category IN ('ROAD','LIFE','SAFETY')),
    title VARCHAR(120) NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('RECEIVED','ASSIGNED','IN_PROGRESS','RESOLVED')),
    department_id BIGINT REFERENCES department(id),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((status = 'RECEIVED' AND department_id IS NULL) OR
           (status <> 'RECEIVED' AND department_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS report_location (
    report_id UUID PRIMARY KEY REFERENCES report(id),
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);
CREATE TABLE IF NOT EXISTS report_photo (
    report_id UUID PRIMARY KEY REFERENCES report(id),
    image_bytes BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS case_event (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    report_id UUID NOT NULL REFERENCES report(id),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    status VARCHAR(20) NOT NULL CHECK (status IN ('RECEIVED','ASSIGNED','IN_PROGRESS','RESOLVED')),
    citizen_message VARCHAR(500),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (report_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_report_department ON report(department_id);
