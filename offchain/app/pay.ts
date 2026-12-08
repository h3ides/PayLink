import {
    Contract,
    JsonRpcProvider,
    formatUnits,
    getAddress,
    isHexString,
    keccak256,
    toUtf8Bytes,
} from "ethers";

import { createPublicConfig } from "../src/publicConfig.js";
import {
    connectWallet,
    getConnectedWallet,
    subscribeToWalletEvents,
} from "../src/wallet.js";
import { getInvoice, InvoiceStatus } from "../src/invoice.js";
import { signPaymentAuthorization } from "../src/signer.js";
import { loadTokenMetadata } from "../src/tokenMetadata.js";

const config = createPublicConfig({
    RPC_URL: import.meta.env.VITE_RPC_URL,
    CHAIN_ID: import.meta.env.VITE_CHAIN_ID,
    PAYLINK_ADDRESS: import.meta.env.VITE_PAYLINK_ADDRESS,
    TOKEN_ADDRESS: import.meta.env.VITE_TOKEN_ADDRESS,
    PAYLINK_DEPLOYMENT_BLOCK:
        import.meta.env.VITE_PAYLINK_DEPLOYMENT_BLOCK,
     EXPLORER_TX_BASE_URL:
        import.meta.env.VITE_EXPLORER_TX_BASE_URL,
    NETWORK_NAME: import.meta.env.VITE_NETWORK_NAME,
    TOKEN_NAME: import.meta.env.VITE_TOKEN_NAME,
    TOKEN_SYMBOL: import.meta.env.VITE_TOKEN_SYMBOL,
    TOKEN_DECIMALS: import.meta.env.VITE_TOKEN_DECIMALS,
    
});

const CUSTOMER_METADATA_KEY = "paylink-customer-metadata";

type CustomerMetadata = {
    description: string;
};

function saveVerifiedCustomerDescription(
    merchantAddress: string,
    invoiceId: string,
    verifiedDescription: string,
): void {
    try {
        const stored = localStorage.getItem(CUSTOMER_METADATA_KEY);
        const metadata: Record<string, CustomerMetadata> =
            stored ? JSON.parse(stored) : {};

        const key =
            `${merchantAddress.toLowerCase()}:${invoiceId.toLowerCase()}`;

        metadata[key] = {
            description: verifiedDescription,
        };

        localStorage.setItem(
            CUSTOMER_METADATA_KEY,
            JSON.stringify(metadata),
        );
    } catch (error) {
        console.warn(
            "Unable to save verified customer description:",
            error,
        );
    }
}

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
    throw new Error("Application root element not found");
}

const params = new URLSearchParams(window.location.search);
const merchantParam = params.get("merchant");
const invoiceId = params.get("invoiceId");
const description = params.get("details");

const ERC20_ABI = [
    "function decimals() view returns (uint8)",
    "function balanceOf(address owner) view returns (uint256)",
    "function allowance(address owner,address spender) view returns (uint256)",
    "function approve(address spender,uint256 amount) returns (bool)",
];

let merchant: string;
let invoiceAmount = 0n;
let tokenDecimals = 0;
let tokenSymbol = config.tokenSymbol;
let activeWallet: Awaited<ReturnType<typeof connectWallet>> | undefined;
let unsubscribe: (() => void) | undefined;
let invoiceVerified = false;

app.innerHTML = `
    <main>
        <h1>PayLink</h1>
        <h2>Customer payment</h2>

        <p id="page-status">Loading invoice...</p>

        <section id="invoice-details" hidden>
            <h3>Payment request</h3>
            <p>Merchant: <strong id="merchant-address"></strong></p>
            <p>Amount: <strong id="invoice-amount"></strong></p>
            <p>Description: <strong id="payment-description"></strong></p>
            <p>Network: ${config.networkName} (${config.chainId})</p>
        </section>

        <section id="receipt-section" hidden>
            <hr />
            <h3>Payment receipt</h3>
            <p><strong>Payment status: PAID</strong></p>
            <p>
                This invoice has been settled successfully on ${config.networkName}.
                No further payment is required.
            </p>
        </section>

        <section id="wallet-section" hidden>
            <hr />
            <button id="connect-wallet" type="button">
                Connect wallet
            </button>
            <button id="disconnect-wallet" type="button" hidden>
                Disconnect wallet
            </button>
            <p id="wallet-status">Wallet not connected</p>
            <p id="customer-balance"></p>
            <p id="customer-allowance"></p>
        </section>

        <section id="payment-section" hidden>
            <button id="pay-button" type="button" disabled>
                Pay invoice
            </button>
            <p id="payment-status"></p>
            <p id="transaction-hash"></p>
        </section>
        <p><a href="/customer">Back to Customer dashboard</a></p>
    </main>
`;



const pageStatus = document.querySelector<HTMLParagraphElement>(
    "#page-status",
)!;

const invoiceDetails = document.querySelector<HTMLElement>(
    "#invoice-details",
)!;
const receiptSection = document.querySelector<HTMLElement>(
    "#receipt-section",
)!;

const merchantElement = document.querySelector<HTMLElement>(
    "#merchant-address",
)!;

const amountElement = document.querySelector<HTMLElement>(
    "#invoice-amount",
)!;

const descriptionElement = document.querySelector<HTMLElement>(
    "#payment-description",
)!;

const walletSection = document.querySelector<HTMLElement>(
    "#wallet-section",
)!;

const connectButton = document.querySelector<HTMLButtonElement>(
    "#connect-wallet",
)!;

const disconnectButton = document.querySelector<HTMLButtonElement>(
    "#disconnect-wallet",
)!;

const walletStatus = document.querySelector<HTMLParagraphElement>(
    "#wallet-status",
)!;

const balanceElement = document.querySelector<HTMLParagraphElement>(
    "#customer-balance",
)!;

const allowanceElement = document.querySelector<HTMLParagraphElement>(
    "#customer-allowance",
)!;

const paymentSection = document.querySelector<HTMLElement>(
    "#payment-section",
)!;

const payButton = document.querySelector<HTMLButtonElement>(
    "#pay-button",
)!;

const paymentStatus = document.querySelector<HTMLParagraphElement>(
    "#payment-status",
)!;

const transactionElement = document.querySelector<HTMLParagraphElement>(
    "#transaction-hash",
)!;

const readProvider = new JsonRpcProvider(
    config.rpcUrl,
    config.chainId,
);

const tokenReader = new Contract(
    config.tokenAddress,
    ERC20_ABI,
    readProvider,
);

function showError(error: unknown): string {
    return error instanceof Error
        ? error.message
        : "An unexpected error occurred";
}

function clearPaymentWallet(message: string): void {
    unsubscribe?.();
    unsubscribe = undefined;

    activeWallet = undefined;

    walletStatus.textContent = message;
    balanceElement.textContent = "";
    allowanceElement.textContent = "";

    paymentSection.hidden = true;
    payButton.disabled = true;
    connectButton.disabled = false;
    connectButton.textContent = "Connect wallet";

    disconnectButton.hidden = true;
}

function watchWalletEvents(): void {
    unsubscribe?.();
    unsubscribe = undefined;

    if (!window.ethereum) {
        return;
    }

    unsubscribe = subscribeToWalletEvents(
        window.ethereum,
        {
            onAccountsChanged: (accounts) => {
                clearPaymentWallet(
                    accounts.length === 0
                        ? "Wallet disconnected."
                        : "Wallet account changed. Reconnect to continue.",
                );
            },

            onChainChanged: () => {
                clearPaymentWallet(
                    `Network changed. Reconnect on ${config.networkName}.`,
                );
            },

            onDisconnect: () => {
                clearPaymentWallet("Wallet disconnected.");
            },
        },
    );
}

async function loadInvoice(): Promise<void> {
    if (!merchantParam || !invoiceId || !description) {
        throw new Error(
            "Payment link must include merchant, invoiceId and details",
        );
    }

    merchant = getAddress(merchantParam);

    if (!isHexString(invoiceId, 32)) {
        throw new Error("Invalid invoice ID in payment link");
    }

    // Retrieve the authoritative invoice state from Network.
    const invoice = await getInvoice(
        readProvider,
        config.payLinkAddress,
        merchant,
        invoiceId,
    );

    const isPaid = invoice.status === InvoiceStatus.Paid;

    // Allow Open and Paid invoices. Reject other statuses.
    if (
        invoice.status !== InvoiceStatus.Open &&
        !isPaid
    ) {
        throw new Error(
            invoice.status === InvoiceStatus.Cancelled
                ? "This invoice has been cancelled"
                : "This invoice is not payable",
        );
    }

    // Check expiry only for invoices that still need payment.
    const latestBlock = await readProvider.getBlock("latest");

    if (!latestBlock) {
        throw new Error(`Could not read the latest ${config.networkName} block`);
    }

    if (
        !isPaid &&
        invoice.expiry <= BigInt(latestBlock.timestamp)
    ) {
        throw new Error("This invoice has expired");
    }

    // Verify the payment description against the on-chain hash.
    const suppliedDetailsHash = keccak256(
        toUtf8Bytes(description),
    );

    if (
        suppliedDetailsHash.toLowerCase() !==
        invoice.detailsHash.toLowerCase()
    ) {
        throw new Error(
            "Payment description does not match the on-chain invoice",
        );
    }
    //
    saveVerifiedCustomerDescription(
        merchant,
        invoiceId,
        description,
    );


    const metadata = await loadTokenMetadata(
        config.tokenAddress,
        readProvider,
        {
            name: config.tokenName,
            symbol: config.tokenSymbol,
            decimals: config.tokenDecimals,
        },
    );

    invoiceAmount = invoice.amount;
    tokenDecimals = metadata.decimals;
    tokenSymbol = metadata.symbol;
    invoiceVerified = !isPaid;


    merchantElement.textContent = invoice.merchant;
    amountElement.textContent =
        `${formatUnits(invoice.amount, tokenDecimals)} ${tokenSymbol}`
    descriptionElement.textContent = description;

    invoiceDetails.hidden = false;

    if (isPaid) {
        receiptSection.hidden = false;
        walletSection.hidden = true;
        paymentSection.hidden = true;

        pageStatus.textContent =
            "Payment confirmed. This invoice is already paid.";

        return;
    }

    receiptSection.hidden = true;
    walletSection.hidden = false;

    pageStatus.textContent = `Invoice verified on ${config.networkName}.`;
    //
    // Reuse an already-authorized wallet, if one exists.
    try {
        activeWallet = await getConnectedWallet(config);

        if (activeWallet) {
            walletStatus.textContent =
                `Connected: ${activeWallet.address}`;

            connectButton.textContent = "Reconnect wallet";
            disconnectButton.hidden = false;

            paymentSection.hidden = false;

            watchWalletEvents();

            await refreshCustomerFunds();
        }
    } catch (error) {
        walletStatus.textContent =
            `Wallet not ready: ${showError(error)}`;
    }
    //

}

async function refreshCustomerFunds(): Promise<void> {
    if (!activeWallet) {
        return;
    }

    const customer = activeWallet.address;

    const [balance, allowance] = await Promise.all([
        tokenReader.getFunction("balanceOf").staticCall(customer) as Promise<bigint>,
        tokenReader.getFunction("allowance").staticCall(
            customer,
            config.payLinkAddress,
        ) as Promise<bigint>,
    ]);

    balanceElement.textContent =
        `Token balance: ${formatUnits(balance, tokenDecimals)} ${tokenSymbol}`

    allowanceElement.textContent =
        `Current allowance: ${formatUnits(allowance, tokenDecimals)} ${tokenSymbol}`

    if (balance < invoiceAmount) {
        payButton.disabled = true;
        paymentStatus.textContent =
            "Insufficient token balance to pay this invoice.";
        return;
    }

    payButton.disabled = false;
    paymentStatus.textContent =
        allowance < invoiceAmount
            ? "Approval will be requested before payment."
            : "Your token allowance is sufficient. You can pay.";
}

connectButton.addEventListener("click", async () => {
    connectButton.disabled = true;
    walletStatus.textContent = "Connecting wallet...";

    try {
        activeWallet = await connectWallet(config);
        connectButton.textContent = "Reconnect wallet";
        disconnectButton.hidden = false;

        watchWalletEvents();

        walletStatus.textContent =
            `Connected: ${activeWallet.address}`;

        paymentSection.hidden = false;

        await refreshCustomerFunds();
    } catch (error) {
        activeWallet = undefined;
        walletStatus.textContent = showError(error);
    } finally {
        connectButton.disabled = false;
    }
});
disconnectButton.addEventListener("click", () => {
    clearPaymentWallet("Disconnected from PayLink.");
});

payButton.addEventListener("click", async () => {
    if (!activeWallet || !invoiceVerified || !merchant || !invoiceId) {
        paymentStatus.textContent =
            "Verify the invoice and connect your wallet first.";
        return;
    }

    payButton.disabled = true;
    connectButton.disabled = true;
    disconnectButton.disabled = true;
    transactionElement.textContent = "";

    try {
        const customer = activeWallet;

        // Recheck the invoice immediately before payment.
        const invoice = await getInvoice(
            customer.provider,
            config.payLinkAddress,
            merchant,
            invoiceId,
        );
        const isPaid = invoice.status === InvoiceStatus.Paid;


        ////
        const latestBlock = await customer.provider.getBlock("latest");

        if (
            !latestBlock ||
            (
                !isPaid &&
                invoice.expiry <= BigInt(latestBlock.timestamp)
            )
        ) {
            throw new Error("Invoice has expired");
        }

        if (invoice.amount !== invoiceAmount) {
            throw new Error("Invoice amount changed");
        }
        ////

        const currentDescriptionHash = keccak256(
            toUtf8Bytes(description!),
        );

        if (
            currentDescriptionHash.toLowerCase() !==
            invoice.detailsHash.toLowerCase()
        ) {
            throw new Error("Invoice description verification failed");
        }

        const token = new Contract(
            config.tokenAddress,
            ERC20_ABI,
            customer.signer,
        );

        const balance = await token
            .getFunction("balanceOf")
            .staticCall(customer.address) as bigint;

        if (balance < invoiceAmount) {
            throw new Error("Insufficient token balance");
        }

        let allowance = await token
            .getFunction("allowance")
            .staticCall(
                customer.address,
                config.payLinkAddress,
            ) as bigint;

        if (allowance < invoiceAmount) {
            paymentStatus.textContent =
                "Please approve the payment token in your wallet...";

            const approval = await token
                .getFunction("approve")(
                    config.payLinkAddress,
                    invoiceAmount,
                );

            const approvalReceipt = await approval.wait();

            if (!approvalReceipt || approvalReceipt.status !== 1) {
                throw new Error("Token approval failed");
            }

            allowance = await token
                .getFunction("allowance")
                .staticCall(
                    customer.address,
                    config.payLinkAddress,
                ) as bigint;

            if (allowance < invoiceAmount) {
                throw new Error(
                    "Token allowance is still insufficient after approval",
                );
            }
        }

        // Keep the authorization deadline within the invoice expiry.
        const signingBlock = await customer.provider.getBlock("latest");

        if (!signingBlock) {
            throw new Error("Could not read the latest block");
        }

        const deadline = [
            invoice.expiry,
            BigInt(signingBlock.timestamp + 5 * 60),
        ].reduce((a, b) => a < b ? a : b);

        paymentStatus.textContent =
            "Please sign the payment authorization in your wallet...";

        const signed = await signPaymentAuthorization(
            customer.signer,
            config,
            merchant,
            invoiceId,
            deadline,
        );

        // The relayer key stays on the server. Only the authorization
        // and customer signature are sent from this browser.
        paymentStatus.textContent = "Submitting payment...";
        const apiBaseUrl =
            (import.meta.env.VITE_API_BASE_URL?.trim() || "")
                .replace(/\/+$/, "");
        const settleUrl = apiBaseUrl
            ? `${apiBaseUrl}/api/settle`
            : "/api/settle";
        const response = await fetch(settleUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                authorization: {
                    ...signed.authorization,
                    amount: signed.authorization.amount.toString(),
                    nonce: signed.authorization.nonce.toString(),
                    deadline: signed.authorization.deadline.toString(),
                },
                signature: signed.signature,
            }),
        });

        const result = await response.json() as {
            error?: string;
            transactionHash?: string;
        };

        if (!response.ok) {
            throw new Error(result.error ?? "Relayer submission failed");
        }

        if (!result.transactionHash) {
            throw new Error("Relayer did not return a transaction hash");
        }

        transactionElement.textContent =
            `Settlement transaction: ${result.transactionHash}`;

        // Verify the invoice state directly from Network.
        paymentStatus.textContent =
            "Transaction confirmed. Verifying settlement...";

        const settledInvoice = await getInvoice(
            customer.provider,
            config.payLinkAddress,
            merchant,
            invoiceId,
        );

        if (settledInvoice.status !== InvoiceStatus.Paid) {
            throw new Error(
                "Transaction returned, but invoice is not marked Paid",
            );
        }

        paymentStatus.textContent =
            `Payment successful. The invoice is marked Paid on ${config.networkName}.`;

        payButton.textContent = "Payment complete";
    } catch (error) {
        paymentStatus.textContent = showError(error);

        try {
            await refreshCustomerFunds();
        } catch {
            // Preserve the original payment error.
        }
    } finally {
        connectButton.disabled = false;
        disconnectButton.disabled = false;
        if (payButton.textContent !== "Payment complete") {
            payButton.disabled = false;
        }
    }
});


void loadInvoice().catch((error) => {
    pageStatus.textContent =
        `Unable to load invoice: ${showError(error)}`;

    invoiceDetails.hidden = true;
    receiptSection.hidden = true;
    walletSection.hidden = true;
    paymentSection.hidden = true;
});