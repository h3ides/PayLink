import { Pool } from "pg";
import { serverConfig } from "./serverConfig.js";

export const inboxPool = new Pool({
    connectionString: serverConfig.databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
});

export async function initializeInboxStore(): Promise<void> {
    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS invoice_deliveries (
            id BIGSERIAL PRIMARY KEY,
            merchant_address VARCHAR(42) NOT NULL,
            invoice_id VARCHAR(66) NOT NULL,
            recipient_address VARCHAR(42) NOT NULL,
            description VARCHAR(500) NOT NULL,
            received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT invoice_deliveries_unique_recipient
                UNIQUE (merchant_address, invoice_id, recipient_address)
        );
    `);
    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS paylink_invoice_metadata (
            chain_id INTEGER NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            merchant_address VARCHAR(42) NOT NULL,
            invoice_id VARCHAR(66) NOT NULL,
            description VARCHAR(500) NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            PRIMARY KEY (
                chain_id,
                contract_address,
                merchant_address,
                invoice_id
            )
        );
    `);    

    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS paylink_blocks (
            chain_id INTEGER NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            block_number BIGINT NOT NULL,
            block_hash VARCHAR(66) NOT NULL,
            block_timestamp BIGINT NOT NULL,

            PRIMARY KEY (
                chain_id,
                contract_address,
                block_number
            )
        );
    `);

    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS paylink_events (
            chain_id INTEGER NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            block_number BIGINT NOT NULL,
            block_hash VARCHAR(66) NOT NULL,
            transaction_hash VARCHAR(66) NOT NULL,
            transaction_index INTEGER NOT NULL,
            log_index INTEGER NOT NULL,
            event_name VARCHAR(32) NOT NULL,
            event_args JSONB NOT NULL,
            block_timestamp BIGINT NOT NULL,

            PRIMARY KEY (
                chain_id,
                contract_address,
                transaction_hash,
                log_index
            )
        );
    `);

    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS paylink_invoices (
            chain_id INTEGER NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            merchant_address VARCHAR(42) NOT NULL,
            invoice_id VARCHAR(66) NOT NULL,

            amount NUMERIC(78, 0) NOT NULL,
            expiry BIGINT NOT NULL,
            details_hash VARCHAR(66) NOT NULL,
            status VARCHAR(16) NOT NULL,

            created_block_number BIGINT NOT NULL,
            created_at BIGINT NOT NULL,
            creation_tx_hash VARCHAR(66) NOT NULL,

            payer_address VARCHAR(42),
            settled_amount NUMERIC(78, 0),
            relayer_address VARCHAR(42),
            settled_block_number BIGINT,
            settled_at BIGINT,
            settlement_tx_hash VARCHAR(66),

            cancelled_block_number BIGINT,
            cancelled_at BIGINT,
            cancellation_tx_hash VARCHAR(66),

            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            PRIMARY KEY (
                chain_id,
                contract_address,
                merchant_address,
                invoice_id
            ),

            CONSTRAINT paylink_invoices_valid_status
                CHECK (status IN ('Open', 'Paid', 'Cancelled'))
        );
    `);

    await inboxPool.query(`
        CREATE INDEX IF NOT EXISTS paylink_invoices_merchant_created_idx
        ON paylink_invoices (
            chain_id,
            contract_address,
            merchant_address,
            created_block_number DESC
        );
    `);

    await inboxPool.query(`
        CREATE TABLE IF NOT EXISTS paylink_indexer_state (
            chain_id INTEGER NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            deployment_block BIGINT NOT NULL,
            last_processed_block BIGINT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            PRIMARY KEY (
                chain_id,
                contract_address
            )
        );
    `);

    await inboxPool.query(`
        CREATE INDEX IF NOT EXISTS invoice_deliveries_recipient_received_idx
        ON invoice_deliveries (recipient_address, received_at DESC);
    `);
}

export async function closeInboxStore(): Promise<void> {
    await inboxPool.end();
}
