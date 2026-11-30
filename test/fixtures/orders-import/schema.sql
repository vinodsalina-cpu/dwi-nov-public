CREATE SCHEMA IF NOT EXISTS staging;
CREATE TABLE staging.orders (
    id text PRIMARY KEY,
    updated_at timestamptz NOT NULL,
    amount_cents integer NOT NULL
);
