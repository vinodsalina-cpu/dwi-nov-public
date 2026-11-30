# Orders import

Fetch orders with GET /v1/orders. Read records from items and follow next_cursor
until it is null. Each item has id, updated_at and amount_cents.

The same ID may appear again on a later import.
Read the API base URL from ORDERS_API_URL and the bearer token from ORDERS_API_TOKEN.

PostgreSQL destination table: TBD
