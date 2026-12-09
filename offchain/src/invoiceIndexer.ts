import {
    Interface,
    JsonRpcProvider,
    getAddress,
} from "ethers";

import { serverConfig } from "./serverConfig.js";
import { inboxPool } from "./inboxStore.js";
import type { PoolClient } from "pg";

const INDEXER_ABI = [
    "event InvoiceCreated(address indexed merchant, bytes32 indexed invoiceId, uint256 amount, uint256 expiry, bytes32 detailsHash)",
    "event PaymentSettled(address indexed payer, address indexed merchant, bytes32 indexed invoiceId, uint256 amount, address relayer)",
    "event InvoiceCancelled(address indexed merchant, bytes32 indexed invoiceId)",
];

const indexerInterface = new Interface(INDEXER_ABI);

const provider = new JsonRpcProvider(
    serverConfig.rpcUrl,
    serverConfig.chainId,
);

const contractAddress = getAddress(serverConfig.payLinkAddress);

const CONFIRMATION_DEPTH = 3;
const BLOCK_CHUNK_SIZE = 1000;
const EVENT_INSERT_BATCH_SIZE = 500;
const BLOCK_INSERT_BATCH_SIZE = 500;
const POLL_INTERVAL_MS = 10_000;
const REORG_LOOKBACK_BLOCKS = 12;
const MAX_RETRIES = 5;

const eventTopics = INDEXER_ABI.map((event) => {
    const parsed = indexerInterface.getEvent(event);

    if (!parsed) {
        throw new Error(`Could not initialize indexer event: ${event}`);
    }

    return parsed.topicHash;
});

let stopRequested = false;
let workerPromise: Promise<void> | null = null;

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });
}

async function verifyIndexerNetwork(): Promise<void> {
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(serverConfig.chainId)) {
        throw new Error(
            `Indexer connected to unexpected chain ${network.chainId}`,
        );
    }
}


async function withRetries<T>(
    operation: () => Promise<T>,
    description: string,
): Promise<T> {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            return await operation();
        } catch (error) {
            if (attempt === MAX_RETRIES) {
                throw error;
            }

            const waitMs = 1000 * 2 ** (attempt - 1);

            console.warn(
                `${description} failed (attempt ${attempt}/${MAX_RETRIES}). Retrying in ${waitMs}ms.`,
            );

            await delay(waitMs);
        }
    }

    throw new Error(`${description} failed after retries.`);
}

function serializeEventArgs(
    eventName: string,
    args: readonly unknown[],
): Record<string, string> {
    const fragment = indexerInterface.getEvent(eventName);

    if (!fragment) {
        throw new Error(`Unknown indexer event: ${eventName}`);
    }

    const result: Record<string, string> = {};

    fragment.inputs.forEach((input, index) => {
        if (!input.name) {
            throw new Error(`Unnamed argument in event ${eventName}`);
        }

        const value = args[index];

        result[input.name] =
            typeof value === "bigint" ? value.toString() : String(value);
    });

    return result;
}

async function getIndexerCheckpoint(): Promise<number> {
    const chainId = serverConfig.chainId;
    const deploymentBlock = serverConfig.payLinkDeploymentBlock;

    await inboxPool.query(
        `
            INSERT INTO paylink_indexer_state (
                chain_id,
                contract_address,
                deployment_block,
                last_processed_block
            )
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (chain_id, contract_address) DO NOTHING
        `,
        [
            chainId,
            contractAddress,
            deploymentBlock,
            deploymentBlock - 1,
        ],
    );

    const result = await inboxPool.query<{
        deployment_block: string;
        last_processed_block: string;
    }>(
        `
            SELECT deployment_block, last_processed_block
            FROM paylink_indexer_state
            WHERE chain_id = $1 AND contract_address = $2
        `,
        [chainId, contractAddress],
    );

    const state = result.rows[0];

    if (!state) {
        throw new Error("Could not read invoice indexer checkpoint.");
    }

    if (Number(state.deployment_block) !== deploymentBlock) {
        throw new Error(
            "Stored indexer deployment block does not match configuration.",
        );
    }

    return Number(state.last_processed_block);
}

async function applyInvoiceProjection(
    // client: Awaited<ReturnType<typeof inboxPool.connect>>,
    client: PoolClient,
    eventName: string,
    args: Record<string, string>,
    blockNumber: number,
    blockTimestamp: number,
    transactionHash: string,
): Promise<void> {
    const merchant = getAddress(args.merchant);
    const invoiceId = args.invoiceId.toLowerCase();

    if (eventName === "InvoiceCreated") {
        await client.query(
            `
                INSERT INTO paylink_invoices (
                    chain_id, contract_address, merchant_address,
                    invoice_id, amount, expiry, details_hash, status,
                    created_block_number, created_at, creation_tx_hash
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, 'Open', $8, $9, $10)
                ON CONFLICT (
                    chain_id, contract_address, merchant_address, invoice_id
                ) DO NOTHING
            `,
            [
                serverConfig.chainId,
                contractAddress,
                merchant,
                invoiceId,
                args.amount,
                args.expiry,
                args.detailsHash.toLowerCase(),
                blockNumber,
                blockTimestamp,
                transactionHash,
            ],
        );
    } else if (eventName === "PaymentSettled") {
        await client.query(
            `
                UPDATE paylink_invoices
                SET status = 'Paid',
                    payer_address = $5,
                    settled_amount = $6,
                    relayer_address = $7,
                    settled_block_number = $8,
                    settled_at = $9,
                    settlement_tx_hash = $10,
                    updated_at = NOW()
                WHERE chain_id = $1
                  AND contract_address = $2
                  AND merchant_address = $3
                  AND invoice_id = $4
            `,
            [
                serverConfig.chainId,
                contractAddress,
                merchant,
                invoiceId,
                getAddress(args.payer),
                args.amount,
                getAddress(args.relayer),
                blockNumber,
                blockTimestamp,
                transactionHash,
            ],
        );
    } else if (eventName === "InvoiceCancelled") {
        await client.query(
            `
                UPDATE paylink_invoices
                SET status = 'Cancelled',
                    cancelled_block_number = $5,
                    cancelled_at = $6,
                    cancellation_tx_hash = $7,
                    updated_at = NOW()
                WHERE chain_id = $1
                  AND contract_address = $2
                  AND merchant_address = $3
                  AND invoice_id = $4
            `,
            [
                serverConfig.chainId,
                contractAddress,
                merchant,
                invoiceId,
                blockNumber,
                blockTimestamp,
                transactionHash,
            ],
        );
    }
}


async function reconcileRecentBlocks(): Promise<void> {
    const checkpoint = await getIndexerCheckpoint();
    const deploymentBlock = serverConfig.payLinkDeploymentBlock;

    if (checkpoint < deploymentBlock) {
        return;
    }

    const fromBlock = Math.max(
        deploymentBlock,
        checkpoint - REORG_LOOKBACK_BLOCKS + 1,
    );

    const storedBlocks = await inboxPool.query<{
        block_number: string;
        block_hash: string;
    }>(
        `
            SELECT block_number, block_hash
            FROM paylink_blocks
            WHERE chain_id = $1
              AND contract_address = $2
              AND block_number BETWEEN $3 AND $4
            ORDER BY block_number ASC
        `,
        [
            serverConfig.chainId,
            contractAddress,
            fromBlock,
            checkpoint,
        ],
    );

    const expectedBlockCount = checkpoint - fromBlock + 1;

    if (storedBlocks.rows.length !== expectedBlockCount) {
        throw new Error(
            `Indexer block history is incomplete: expected ${expectedBlockCount} blocks, found ${storedBlocks.rows.length}.`,
        );
    }    

    let earliestMismatch: number | null = null;

    for (const storedBlock of storedBlocks.rows) {
        const blockNumber = Number(storedBlock.block_number);

        const canonicalBlock = await withRetries(
            () => provider.getBlock(blockNumber),
            `Verify canonical block ${blockNumber}`,
        );

        if (!canonicalBlock || !canonicalBlock.hash) {
            throw new Error(
                `RPC returned a missing canonical block or hash at ${blockNumber}.`,
            );
        }

        if (
            canonicalBlock.hash.toLowerCase() !==
            storedBlock.block_hash.toLowerCase()
        ) {
            earliestMismatch = blockNumber;
            break;
        }
    }

    if (earliestMismatch === null) {
        return;
    }

    console.warn(
        `Reorganization detected at block ${earliestMismatch}. Rebuilding invoice projection.`,
    );

    const client = await inboxPool.connect();

    try {
        await client.query("BEGIN");

        await client.query(
            `
                DELETE FROM paylink_events
                WHERE chain_id = $1
                  AND contract_address = $2
                  AND block_number >= $3
            `,
            [
                serverConfig.chainId,
                contractAddress,
                earliestMismatch,
            ],
        );

        await client.query(
            `
                DELETE FROM paylink_blocks
                WHERE chain_id = $1
                  AND contract_address = $2
                  AND block_number >= $3
            `,
            [
                serverConfig.chainId,
                contractAddress,
                earliestMismatch,
            ],
        );

        await client.query(
            `
                DELETE FROM paylink_invoices
                WHERE chain_id = $1
                  AND contract_address = $2
            `,
            [serverConfig.chainId, contractAddress],
        );

        const survivingEvents = await client.query<{
            event_name: string;
            event_args: Record<string, string>;
            block_number: string;
            block_timestamp: string;
            transaction_hash: string;
        }>(
            `
                SELECT
                    event_name,
                    event_args,
                    block_number,
                    block_timestamp,
                    transaction_hash
                FROM paylink_events
                WHERE chain_id = $1
                  AND contract_address = $2
                ORDER BY
                    block_number ASC,
                    transaction_index ASC,
                    log_index ASC
            `,
            [serverConfig.chainId, contractAddress],
        );

        for (const event of survivingEvents.rows) {
            await applyInvoiceProjection(
                client,
                event.event_name,
                event.event_args,
                Number(event.block_number),
                Number(event.block_timestamp),
                event.transaction_hash,
            );
        }

        await client.query(
            `
                UPDATE paylink_indexer_state
                SET last_processed_block = $3,
                    updated_at = NOW()
                WHERE chain_id = $1
                  AND contract_address = $2
            `,
            [
                serverConfig.chainId,
                contractAddress,
                earliestMismatch - 1,
            ],
        );

        await client.query("COMMIT");

        console.log(
            `Invoice projection rebuilt from ${survivingEvents.rows.length} surviving event(s). Checkpoint rewound to ${earliestMismatch - 1}.`,
        );
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
async function syncConfirmedBlocks(): Promise<void> {
    const latestBlock = await withRetries(
        () => provider.getBlockNumber(),
        "Read latest block",
    );

    const confirmedBlock = latestBlock - CONFIRMATION_DEPTH;

    if (confirmedBlock < serverConfig.payLinkDeploymentBlock) {
        return;
    }

    let checkpoint = await getIndexerCheckpoint();

    while (!stopRequested && checkpoint < confirmedBlock) {
        const fromBlock = checkpoint + 1;
        const toBlock = Math.min(
            fromBlock + BLOCK_CHUNK_SIZE - 1,
            confirmedBlock,
        );

        const [logs, blocks] = await Promise.all([
            withRetries(
                () =>
                    provider.getLogs({
                        address: contractAddress,
                        topics: [eventTopics],
                        fromBlock,
                        toBlock,
                    }),
                `Fetch PayLink events ${fromBlock}-${toBlock}`,
            ),
            Promise.all(
                Array.from(
                    { length: toBlock - fromBlock + 1 },
                    (_, index) => fromBlock + index,
                ).map((blockNumber) =>
                    withRetries(
                        () => provider.getBlock(blockNumber),
                        `Fetch block ${blockNumber}`,
                    ),
                ),
            ),
        ]);

        const validBlocks = blocks.map((block) => {
            if (!block) {
                throw new Error("RPC returned a missing block.");
            }

            return block;
        });

        const blockByNumber = new Map(
            validBlocks.map((block) => [block.number, block]),
        );

        const orderedLogs = [...logs].sort(
            (a, b) =>
                a.blockNumber - b.blockNumber ||
                a.transactionIndex - b.transactionIndex ||
                a.index - b.index,
        );

        const client = await inboxPool.connect();

        try {
            await client.query("BEGIN");

            const retainedBlocks = validBlocks.slice(
                -REORG_LOOKBACK_BLOCKS,
            );

            for (
                let offset = 0;
                offset < retainedBlocks.length;
                offset += BLOCK_INSERT_BATCH_SIZE
            ) {
                const blockBatch = retainedBlocks.slice(
                    offset,
                    offset + BLOCK_INSERT_BATCH_SIZE,
                );

                const values = blockBatch
                    .map((_, index) => {
                        const parameter = index * 5;
                        return `(
                            $${parameter + 1},
                            $${parameter + 2},
                            $${parameter + 3},
                            $${parameter + 4},
                            $${parameter + 5}
                        )`;
                    })
                    .join(", ");

                const parameters = blockBatch.flatMap((block) => [
                    serverConfig.chainId,
                    contractAddress,
                    block.number,
                    block.hash,
                    block.timestamp,
                ]);

                await client.query(
                    `
                        INSERT INTO paylink_blocks (
                            chain_id,
                            contract_address,
                            block_number,
                            block_hash,
                            block_timestamp
                        )
                        VALUES ${values}
                        ON CONFLICT (
                            chain_id,
                            contract_address,
                            block_number
                        )
                        DO UPDATE SET
                            block_hash = EXCLUDED.block_hash,
                            block_timestamp = EXCLUDED.block_timestamp
                    `,
                    parameters,
                );
            }

            const preparedEvents = orderedLogs.map((log) => {
                const parsed = indexerInterface.parseLog(log);

                if (!parsed) {
                    throw new Error(
                        `Could not decode PayLink log ${log.transactionHash}`,
                    );
                }

                const block = blockByNumber.get(log.blockNumber);

                if (!block || block.hash !== log.blockHash) {
                    throw new Error(
                        `Block hash mismatch while importing block ${log.blockNumber}.`,
                    );
                }

                return {
                    log,
                    eventName: parsed.name,
                    eventArgs: serializeEventArgs(
                        parsed.name,
                        parsed.args,
                    ),
                    blockTimestamp: block.timestamp,
                };
            });

            const insertedEventKeys = new Set<string>();

            for (
                let offset = 0;
                offset < preparedEvents.length;
                offset += EVENT_INSERT_BATCH_SIZE
            ) {
                const batch = preparedEvents.slice(
                    offset,
                    offset + EVENT_INSERT_BATCH_SIZE,
                );

                const values: unknown[] = [];

                const valueRows = batch.map((event, index) => {
                    const first = index * 10 + 1;

                    values.push(
                        serverConfig.chainId,
                        contractAddress,
                        event.log.blockNumber,
                        event.log.blockHash,
                        event.log.transactionHash,
                        event.log.transactionIndex,
                        event.log.index,
                        event.eventName,
                        JSON.stringify(event.eventArgs),
                        event.blockTimestamp,
                    );

                    return `(
                        $${first},
                        $${first + 1},
                        $${first + 2},
                        $${first + 3},
                        $${first + 4},
                        $${first + 5},
                        $${first + 6},
                        $${first + 7},
                        $${first + 8}::jsonb,
                        $${first + 9}
                    )`;
                });

                const insertedEvents = await client.query<{
                    transaction_hash: string;
                    log_index: string;
                }>(
                    `
                        INSERT INTO paylink_events (
                            chain_id,
                            contract_address,
                            block_number,
                            block_hash,
                            transaction_hash,
                            transaction_index,
                            log_index,
                            event_name,
                            event_args,
                            block_timestamp
                        )
                        VALUES ${valueRows.join(",")}
                        ON CONFLICT (
                            chain_id,
                            contract_address,
                            transaction_hash,
                            log_index
                        )
                        DO NOTHING
                        RETURNING transaction_hash, log_index
                    `,
                    values,
                );

                for (const inserted of insertedEvents.rows) {
                    insertedEventKeys.add(
                        `${inserted.transaction_hash.toLowerCase()}:${inserted.log_index}`,
                    );
                }
            }

            for (const event of preparedEvents) {
                const eventKey =
                    `${event.log.transactionHash.toLowerCase()}:${event.log.index}`;

                if (!insertedEventKeys.has(eventKey)) {
                    continue;
                }

                await applyInvoiceProjection(
                    client,
                    event.eventName,
                    event.eventArgs,
                    event.log.blockNumber,
                    event.blockTimestamp,
                    event.log.transactionHash,
                );
            }

            await client.query(
                `
                    DELETE FROM paylink_blocks
                    WHERE chain_id = $1
                      AND contract_address = $2
                      AND block_number < $3
                `,
                [
                    serverConfig.chainId,
                    contractAddress,
                    toBlock - REORG_LOOKBACK_BLOCKS + 1,
                ],
            );

            await client.query(
                `
                    UPDATE paylink_indexer_state
                    SET last_processed_block = $3,
                        updated_at = NOW()
                    WHERE chain_id = $1 AND contract_address = $2
                `,
                [
                    serverConfig.chainId,
                    contractAddress,
                    toBlock,
                ],
            );

            await client.query("COMMIT");

            checkpoint = toBlock;

            console.log(
                `Invoice indexer processed blocks ${fromBlock}-${toBlock}; ${orderedLogs.length} event(s).`,
            );
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }
}

export function startInvoiceIndexer(): void {
    if (workerPromise) {
        return;
    }

    stopRequested = false;

    workerPromise = runIndexerLoop().catch((error: unknown) => {
        console.error("Invoice indexer stopped unexpectedly:", error);
    });
}

export async function stopInvoiceIndexer(): Promise<void> {
    stopRequested = true;

    if (workerPromise) {
        await workerPromise;
        workerPromise = null;
    }
}

async function runIndexerLoop(): Promise<void> {
    console.log(
        `Invoice indexer starting for chain ${serverConfig.chainId}, contract ${contractAddress}`,
    );

    while (!stopRequested) {
        try {
            await verifyIndexerNetwork();

            await reconcileRecentBlocks();

            await syncConfirmedBlocks();
        } catch (error) {
            console.error(
                "Invoice indexer cycle failed:",
                error instanceof Error ? error.message : error,
            );
        }

        if (!stopRequested) {
            await delay(POLL_INTERVAL_MS);
        }
    }

    console.log("Invoice indexer stopped.");
}
