import {
    formatUnits,
    getAddress,
    isAddress,
    isHexString,
    JsonRpcProvider,
    keccak256,
    toUtf8Bytes,
} from "ethers";

import { serverConfig } from "./serverConfig.js";
import { getInvoice, InvoiceStatus } from "./invoice.js";
import { inboxPool } from "./inboxStore.js";

const provider = new JsonRpcProvider(
    serverConfig.rpcUrl,
    serverConfig.chainId,
);

interface DeliveryRow {
    merchant_address: string;
    invoice_id: string;
    recipient_address: string;
    description: string;
    received_at: Date | string;
}

async function verifyNetwork(): Promise<void> {
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(serverConfig.chainId)) {
        throw new Error(
            `RPC network mismatch: expected ${serverConfig.chainId}, got ${network.chainId}`,
        );
    }
}

async function deleteExpiredDeliveries(): Promise<void> {
    await inboxPool.query(`
        DELETE FROM invoice_deliveries
        WHERE received_at < NOW() - INTERVAL '30 days'
    `);
}

export async function sendInvoiceDelivery(
    value: unknown,
): Promise<{ success: true }> {
    if (!value || typeof value !== "object") {
        throw new Error("Invalid invoice delivery request");
    }

    const input = value as Record<string, unknown>;

    if (
        typeof input.merchant !== "string" ||
        !isAddress(input.merchant) ||
        typeof input.invoiceId !== "string" ||
        !isHexString(input.invoiceId, 32) ||
        typeof input.recipient !== "string" ||
        !isAddress(input.recipient) ||
        typeof input.description !== "string" ||
        input.description.trim().length === 0 ||
        input.description.length > 500
    ) {
        throw new Error(
            "Invalid merchant, invoice, recipient or description",
        );
    }

    const merchant = getAddress(input.merchant);
    const recipient = getAddress(input.recipient);
    const invoiceId = input.invoiceId.toLowerCase();
    const description = input.description;

    await verifyNetwork();

    const invoice = await getInvoice(
        provider,
        serverConfig.payLinkAddress,
        merchant,
        invoiceId,
    );

    if (invoice.status !== InvoiceStatus.Open) {
        throw new Error("Only open invoices can be sent");
    }

    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Could not retrieve latest block");
    }

    if (invoice.expiry <= BigInt(latestBlock.timestamp)) {
        throw new Error("Invoice has expired");
    }

    const submittedDetailsHash = keccak256(
        toUtf8Bytes(description),
    );

    if (
        submittedDetailsHash.toLowerCase() !==
        invoice.detailsHash.toLowerCase()
    ) {
        throw new Error(
            "Description does not match the on-chain invoice",
        );
    }

    await deleteExpiredDeliveries();

    await inboxPool.query(
        `
            INSERT INTO invoice_deliveries (
                merchant_address,
                invoice_id,
                recipient_address,
                description
            )
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (
                merchant_address,
                invoice_id,
                recipient_address
            )
            DO UPDATE SET received_at = NOW()
        `,
        [merchant, invoiceId, recipient, description],
    );

    return { success: true };
}

export async function getInvoiceInbox(
    walletValue: unknown,
): Promise<{ deliveries: Array<Record<string, unknown>> }> {
    if (
        typeof walletValue !== "string" ||
        !isAddress(walletValue)
    ) {
        throw new Error(
            "A valid customer wallet address is required",
        );
    }

    const wallet = getAddress(walletValue);

    await verifyNetwork();
    await deleteExpiredDeliveries();

    const result = await inboxPool.query<DeliveryRow>(
        `
            SELECT
                merchant_address,
                invoice_id,
                recipient_address,
                description,
                received_at
            FROM invoice_deliveries
            WHERE recipient_address = $1
            ORDER BY received_at DESC
        `,
        [wallet],
    );

    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Could not retrieve latest block");
    }

    const deliveries = await Promise.all(
        result.rows.map(async (row) => {
            const invoice = await getInvoice(
                provider,
                serverConfig.payLinkAddress,
                row.merchant_address,
                row.invoice_id,
            );

            let status: "Open" | "Paid" | "Cancelled" | "Expired";

            switch (invoice.status) {
                case InvoiceStatus.Paid:
                    status = "Paid";
                    break;

                case InvoiceStatus.Cancelled:
                    status = "Cancelled";
                    break;

                case InvoiceStatus.Open:
                    status =
                        invoice.expiry <= BigInt(latestBlock.timestamp)
                            ? "Expired"
                            : "Open";
                    break;

                default:
                    throw new Error("Unexpected invoice status");
            }

            return {
                merchant: row.merchant_address,
                invoiceId: row.invoice_id,
                recipient: row.recipient_address,
                description: row.description,
                amount: formatUnits(
                    invoice.amount,
                    serverConfig.tokenDecimals,
                ),
                tokenSymbol: serverConfig.tokenSymbol,
                status,
                expiry: invoice.expiry.toString(),
                receivedAt: new Date(row.received_at).toISOString(),
            };
        }),
    );

    return { deliveries };
}

export async function getMerchantInvoiceRecipients(
    merchantValue: unknown,
): Promise<{
    recipients: Array<{
        invoiceId: string;
        recipient: string;
    }>;
}> {
    if (
        typeof merchantValue !== "string" ||
        !isAddress(merchantValue)
    ) {
        throw new Error(
            "A valid merchant wallet address is required",
        );
    }

    const merchant = getAddress(merchantValue);

    await verifyNetwork();
    await deleteExpiredDeliveries();

    const result = await inboxPool.query<{
        invoice_id: string;
        recipient_address: string;
    }>(
        `
            SELECT
                invoice_id,
                recipient_address
            FROM invoice_deliveries
            WHERE merchant_address = $1
            ORDER BY received_at DESC
        `,
        [merchant],
    );

    return {
        recipients: result.rows.map((row) => ({
            invoiceId: row.invoice_id,
            recipient: row.recipient_address,
        })),
    };
}
export async function saveInvoiceMetadata(
    value: unknown,
): Promise<{ saved: boolean }> {
    if (!value || typeof value !== "object") {
        throw new Error("Invalid invoice metadata");
    }

    const input = value as Record<string, unknown>;

    if (
        typeof input.merchant !== "string" ||
        !isAddress(input.merchant) ||
        typeof input.invoiceId !== "string" ||
        !isHexString(input.invoiceId, 32) ||
        typeof input.description !== "string" ||
        input.description.trim().length === 0 ||
        input.description.length > 500
    ) {
        throw new Error("Invalid invoice metadata fields");
    }

    const merchant = getAddress(input.merchant);
    const invoiceId = input.invoiceId;
    const description = input.description;

    await verifyNetwork();

    const invoice = await getInvoice(
        provider,
        serverConfig.payLinkAddress,
        merchant,
        invoiceId,
    );

    const submittedDetailsHash = keccak256(
        toUtf8Bytes(description),
    );

    if (
        submittedDetailsHash.toLowerCase() !==
        invoice.detailsHash.toLowerCase()
    ) {
        throw new Error(
            "Description does not match the on-chain invoice",
        );
    }

    await inboxPool.query(
        `
            INSERT INTO paylink_invoice_metadata (
                chain_id,
                contract_address,
                merchant_address,
                invoice_id,
                description
            )
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (
                chain_id,
                contract_address,
                merchant_address,
                invoice_id
            )
            DO UPDATE SET
                description = EXCLUDED.description,
                updated_at = NOW()
        `,
        [
            serverConfig.chainId,
            getAddress(serverConfig.payLinkAddress),
            merchant,
            invoiceId,
            description,
        ],
    );

    return { saved: true };
}
export async function getMerchantInvoiceHistory(
    value: string | null,
) {
    if (!value || !isAddress(value)) {
        throw new Error("Invalid merchant address");
    }

    const merchant = getAddress(value);

    await verifyNetwork();

    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Could not retrieve latest block");
    }

    const result = await inboxPool.query<{
        invoice_id: string;
        merchant_address: string;
        amount: string;
        expiry: string;
        details_hash: string;
        status: string;
        created_block_number: string;
        created_at: string;
        creation_tx_hash: string;
    }>(
        `
            SELECT
                invoice_id,
                merchant_address,
                amount::text,
                expiry::text,
                details_hash,
                status,
                created_block_number::text,
                created_at::text,
                creation_tx_hash
            FROM paylink_invoices
            WHERE chain_id = $1
              AND contract_address = $2
              AND merchant_address = $3
            ORDER BY created_block_number DESC
        `,
        [
            serverConfig.chainId,
            getAddress(serverConfig.payLinkAddress),
            merchant,
        ],
    );

    const invoices = result.rows.map((row) => {
        let invoiceStatus: InvoiceStatus;
        let displayStatus: "Open" | "Paid" | "Cancelled" | "Expired";

        switch (row.status) {
            case "Open":
                invoiceStatus = InvoiceStatus.Open;
                displayStatus =
                    BigInt(row.expiry) <= BigInt(latestBlock.timestamp)
                        ? "Expired"
                        : "Open";
                break;

            case "Paid":
                invoiceStatus = InvoiceStatus.Paid;
                displayStatus = "Paid";
                break;

            case "Cancelled":
                invoiceStatus = InvoiceStatus.Cancelled;
                displayStatus = "Cancelled";
                break;

            default:
                throw new Error(
                    `Unexpected stored invoice status: ${row.status}`,
                );
        }

        return {
            invoiceId: row.invoice_id,
            invoice: {
                merchant: getAddress(row.merchant_address),
                amount: row.amount,
                expiry: row.expiry,
                detailsHash: row.details_hash,
                status: invoiceStatus,
            },
            status: displayStatus,
            blockNumber: Number(row.created_block_number),
            createdAt: Number(row.created_at),
            transactionHash: row.creation_tx_hash,
        };
    });

    return { invoices };
}