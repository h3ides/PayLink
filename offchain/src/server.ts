import { createServer } from "node:http";
import {
    getAddress,
    isAddress,
    isHexString,
    verifyTypedData,
} from "ethers";

import { serverConfig } from "./serverConfig.js";
import {
    createPaymentDomain,
    paymentTypes,
    type PaymentAuthorization,
} from "./signer.js";
import { relayPayment } from "./relayer.js";
import {
    initializeInboxStore,
    closeInboxStore,
} from "./inboxStore.js";
import {
    startInvoiceIndexer,
    stopInvoiceIndexer,
} from "./invoiceIndexer.js";
import {
    sendInvoiceDelivery,
    getInvoiceInbox,
    getMerchantInvoiceRecipients,
    saveInvoiceMetadata,
    getMerchantInvoiceHistory,
} from "./inboxApi.js";

const MAX_BODY_BYTES = 16_384;
const allowedOrigin = process.env.FRONTEND_ORIGIN?.trim();

function sendJson(
    response: import("node:http").ServerResponse,
    status: number,
    body: Record<string, unknown>,
): void {
    response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
    });

    response.end(JSON.stringify(body));
}

function applyCors(
    request: import("node:http").IncomingMessage,
    response: import("node:http").ServerResponse,
): boolean {
    const origin = request.headers.origin;

    // Same-origin requests and local Vite proxy requests need no CORS headers.
    if (!origin) return true;

    // When configured, permit only the exact deployed frontend origin.
    if (allowedOrigin && origin !== allowedOrigin) return false;

    if (allowedOrigin) {
        response.setHeader("Access-Control-Allow-Origin", allowedOrigin);
        response.setHeader("Vary", "Origin");
        response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    }

    return true;
}

async function readBody(
    request: import("node:http").IncomingMessage,
): Promise<unknown> {
    let body = "";

    for await (const chunk of request) {
        body += chunk.toString();

        if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
            throw new Error("Request body is too large");
        }
    }

    return JSON.parse(body);
}

function parseAuthorization(value: unknown): PaymentAuthorization {
    if (!value || typeof value !== "object") {
        throw new Error("Missing payment authorization");
    }

    const input = value as Record<string, unknown>;

    if (
        typeof input.payer !== "string" ||
        !isAddress(input.payer) ||
        typeof input.merchant !== "string" ||
        !isAddress(input.merchant) ||
        typeof input.token !== "string" ||
        !isAddress(input.token) ||
        typeof input.invoiceId !== "string" ||
        !isHexString(input.invoiceId, 32) ||
        typeof input.amount !== "string" ||
        typeof input.nonce !== "string" ||
        typeof input.deadline !== "string"
    ) {
        throw new Error("Invalid payment authorization fields");
    }

    const amount = BigInt(input.amount);
    const nonce = BigInt(input.nonce);
    const deadline = BigInt(input.deadline);

    if (amount <= 0n || nonce < 0n || deadline <= 0n) {
        throw new Error("Invalid authorization amount, nonce or deadline");
    }

    return {
        payer: getAddress(input.payer),
        merchant: getAddress(input.merchant),
        token: getAddress(input.token),
        invoiceId: input.invoiceId,
        amount,
        nonce,
        deadline,
    };
}

const server = createServer(async (request, response) => {
    if (!applyCors(request, response)) {
        sendJson(response, 403, { error: "Origin not allowed" });
        return;
    }

    if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
    }

    const requestUrl = new URL(
        request.url ?? "/",
        "http://localhost",
    );

    if (
        request.method === "POST" &&
        requestUrl.pathname === "/api/invoices/metadata"
    ) {
        try {
            const body = await readBody(request);
            const result = await saveInvoiceMetadata(body);
            sendJson(response, 200, result);
        } catch (error) {
            sendJson(response, 400, {
                error: error instanceof Error
                    ? error.message
                    : "Could not save invoice metadata",
            });
        }

        return;
    }

    if (
        request.method === "POST" &&
        requestUrl.pathname === "/api/inbox/send"
    ) {
        try {
            const body = await readBody(request);
            const result = await sendInvoiceDelivery(body);
            sendJson(response, 200, result);
        } catch (error) {
            sendJson(response, 400, {
                error: error instanceof Error
                    ? error.message
                    : "Could not send invoice",
            });
        }

        return;
    }

    if (
        request.method === "GET" &&
        requestUrl.pathname === "/api/inbox"
    ) {
        try {
            const result = await getInvoiceInbox(
                requestUrl.searchParams.get("wallet"),
            );
            sendJson(response, 200, result);
        } catch (error) {
            sendJson(response, 400, {
                error: error instanceof Error
                    ? error.message
                    : "Could not load invoice inbox",
            });
        }

        return;
    }

    if (
        request.method === "GET" &&
        requestUrl.pathname === "/api/inbox/recipients"
    ) {
        try {
            const result = await getMerchantInvoiceRecipients(
                requestUrl.searchParams.get("merchant"),
            );
            sendJson(response, 200, result);
        } catch (error) {
            sendJson(response, 400, {
                error: error instanceof Error
                    ? error.message
                    : "Could not load invoice recipients",
            });
        }

        return;
    }
    
    if (
        request.method === "GET" &&
        requestUrl.pathname === "/api/invoices/history"
    ) {
        try {
            const result = await getMerchantInvoiceHistory(
                requestUrl.searchParams.get("merchant"),
            );

            sendJson(response, 200, result);
        } catch (error) {
            sendJson(response, 400, {
                error: error instanceof Error
                    ? error.message
                    : "Could not load merchant invoice history",
            });
        }

        return;
    }



    if (
        request.method !== "POST" ||
        request.url !== "/api/settle"
    ) {
        sendJson(response, 404, { error: "Not found" });
        return;
    }

    try {
        const body = await readBody(request);

        if (!body || typeof body !== "object") {
            throw new Error("Invalid request body");
        }

        const input = body as Record<string, unknown>;
        const authorization = parseAuthorization(input.authorization);
        const signature = input.signature;

        if (
            typeof signature !== "string" ||
            !isHexString(signature, 65)
        ) {
            throw new Error("Invalid customer signature");
        }

        if (
            authorization.token !== getAddress(serverConfig.tokenAddress)
        ) {
            throw new Error("Authorization uses an unsupported token");
        }

        const recoveredSigner = getAddress(
            verifyTypedData(
                createPaymentDomain(serverConfig),
                paymentTypes,
                authorization,
                signature,
            ),
        );

        if (recoveredSigner !== authorization.payer) {
            throw new Error("Signature does not match the payment customer");
        }

        const receipt = await relayPayment(authorization, signature);

        sendJson(response, 200, {
            transactionHash: receipt.hash,
        });
    } catch (error) {
        sendJson(response, 400, {
            error: error instanceof Error
                ? error.message
                : "Payment relay failed",
        });
    }
});

const host = process.env.API_HOST?.trim() || "0.0.0.0";
const port = Number(process.env.PORT ?? process.env.API_PORT ?? "3001");

if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid PORT or API_PORT configuration");
}

if (process.env.NODE_ENV === "production" && !allowedOrigin) {
    throw new Error("FRONTEND_ORIGIN is required in production");
}

async function startServer(): Promise<void> {
    await initializeInboxStore();
    console.log("Invoice inbox database initialized.");
    startInvoiceIndexer();
    server.listen(port, host, () => {
        console.log(`PayLink relay API listening on ${host}:${port}`);
    });
}

async function shutdown(signal: string): Promise<void> {
    console.log(`${signal} received. Shutting down PayLink API.`);

    try {
        await stopInvoiceIndexer();
    } catch (error) {
        console.error("Error stopping invoice indexer:", error);
    }

    server.close(async (error) => {
        if (error) {
            console.error("Error closing HTTP server:", error);
        }

        try {
            await closeInboxStore();
            console.log("Invoice inbox database connection closed.");
        } catch (closeError) {
            console.error("Error closing inbox database:", closeError);
        }
    });
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

startServer().catch(async (error: unknown) => {
    console.error("PayLink API startup failed:", error);

    try {
        await closeInboxStore();
    } catch (closeError) {
        console.error("Error closing inbox database:", closeError);
    }

    process.exitCode = 1;
});
