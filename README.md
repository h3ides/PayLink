# PayLink

**Merchant-issued invoices. Customer-controlled authorization. Relayer-submitted settlement.**

[![Live application](https://img.shields.io/badge/Live%20Application-pay--link--sandy.vercel.app-2563eb)](https://pay-link-sandy.vercel.app/)
[![Network](https://img.shields.io/badge/Network-QDay%20Aevum%20Testnet-6d5ce8)](https://explorer-test.qday.info/)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636)](https://soliditylang.org/)
[![Foundry](https://img.shields.io/badge/Framework-Foundry-orange)](https://book.getfoundry.sh/)

PayLink is a stablecoin payment-request application built on **QDay's Aevum EVM-compatible testnet**. It gives merchants a way to create on-chain invoices, share payment links with customers, and track invoice delivery and settlement. Customers inspect the invoice, connect their own wallet, approve the payment token, and sign a scoped EIP-712 authorization. A separately operated relayer submits the signed authorization to the PayLink contract and pays the settlement transaction's gas.

The application combines a Solidity payment protocol, a TypeScript browser application, a Node.js relay and API, and a PostgreSQL-backed event indexer and invoice inbox.

**Live application:** https://pay-link-sandy.vercel.app/  
**Source code:** https://github.com/h3ides/PayLink  
**Demo recording:** [`docs/video/PayLink.mp4`](docs/video/PayLink.mp4)

---

## Table of contents

- [Project overview](#project-overview)
- [Problem and approach](#problem-and-approach)
- [Live demo walkthrough](#live-demo-walkthrough)
- [System architecture](#system-architecture)
- [End-to-end payment lifecycle](#end-to-end-payment-lifecycle)
- [Smart contract design](#smart-contract-design)
- [Frontend application](#frontend-application)
- [Backend, API and relayer](#backend-api-and-relayer)
- [Persistent invoice history and indexer](#persistent-invoice-history-and-indexer)
- [Database model](#database-model)
- [QDay Aevum integration](#qday-aevum-integration)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Deployment configuration](#deployment-configuration)
- [Local development](#local-development)
- [Testing and verification](#testing-and-verification)
- [Security model and trust boundaries](#security-model-and-trust-boundaries)
- [Current scope and limitations](#current-scope-and-limitations)
- [Roadmap](#roadmap)
- [License](#license)

---

## Project overview

A payment request should be easy to issue, easy to inspect, and straightforward to settle. PayLink turns that process into a coordinated workflow between a merchant, a customer, a relayer, and an on-chain payment contract.

The merchant creates an invoice and shares a unique payment link. The customer opens the link, verifies the invoice details against the blockchain, connects a wallet, and explicitly authorizes the payment. The relayer submits the customer's signed authorization to the contract. The contract validates the authorization and transfers the configured ERC-20 payment token directly from the customer to the merchant.

The relayer does not take custody of customer funds and does not replace the customer's authorization. It submits the transaction that executes an authorization the customer has already signed.

PayLink also addresses the operational side of payment requests. Merchants can send invoices to customer wallet addresses, customers can load an inbox of received payment requests, and merchants can inspect persistent invoice history after the browser session has ended. Contract events are indexed into PostgreSQL so the application can retrieve historical invoice records without repeatedly scanning the blockchain from the frontend.

### Core capabilities

**Merchant workflow**
- Connect a wallet and create an invoice on Aevum.
- Set the payment amount, expiry, and human-readable description.
- Generate and share a customer payment link.
- Send an invoice to a customer's wallet-address inbox.
- Inspect invoice history and current status.
- Inspect settlement transaction references.
- Cancel an invoice while it is still open.

**Customer workflow**
- Connect a wallet and inspect received invoices.
- Open a payment link and verify its details against on-chain data.
- Inspect the merchant, amount, description, expiry, token balance, and allowance.
- Approve the payment contract to spend the required token amount.
- Sign an EIP-712 payment authorization.
- Have the relayer submit the settlement transaction.
- Inspect payment history and transaction references.

**Protocol and infrastructure**
- Merchant-scoped invoice identifiers.
- On-chain invoice state and expiry enforcement.
- EIP-712 typed-data authorization.
- Sequential per-payer nonces.
- Relayer-submitted settlement.
- Direct ERC-20 transfer from customer to merchant.
- PostgreSQL-backed invoice delivery and metadata.
- Persistent event indexing and invoice projections.
- Block-hash reconciliation for recent chain reorganizations.

---

## Problem and approach

In a conventional self-submitted token payment, a customer must construct and broadcast the settlement transaction and pay its network gas fee. That adds friction to a payment workflow, especially when the customer is simply responding to an invoice.

PayLink separates **authorization** from **execution**:

1. The customer retains control of the wallet and reviews the invoice.
2. The customer approves the token allowance required by the payment contract.
3. The customer signs a structured authorization that specifies the exact payment context.
4. The relayer submits that authorization to the contract.
5. The contract independently validates it and executes the token transfer.

This makes the settlement transaction relayer-submitted without making the relayer the owner of the customer's tokens or the authority that approves the payment.

The distinction is important: the relayer can submit a valid authorization, but it cannot alter the signed payer, invoice, merchant, token, amount, nonce, or deadline without invalidating the signature.

---

## Live demo walkthrough

The live application is available at:

**https://pay-link-sandy.vercel.app/**

The screen recording in `docs/video/PayLink.mp4` demonstrates the complete application journey:

1. Loading the platform and connecting the merchant wallet.
2. Generating an invoice and inspecting merchant invoice history.
3. Sending the invoice to a customer.
4. Connecting the customer wallet and loading the customer inbox.
5. Opening and inspecting the payment link.
6. Allocating the required token allowance and signing the payment authorization.
7. Submitting the payment and completing settlement.
8. Returning to the merchant interface to inspect payment confirmation and the blockchain transaction.
9. Opening the GitHub button on the landing page to navigate to the source repository.

The demo is intended to show the working application flow, rather than isolated interface screens.

**Recording:** [`docs/video/PayLink.mp4`](docs/video/PayLink.mp4)

---

## System architecture

PayLink is composed of four cooperating layers:

| Layer | Implementation | Responsibility |
|---|---|---|
| Smart contract | Solidity on Aevum | Invoice state, authorization validation, and token settlement |
| Browser application | TypeScript, Vite, ethers.js | Merchant/customer interfaces, wallet interaction, invoice inspection, and signing |
| Backend | Node.js HTTP server, ethers.js | Invoice APIs, signature checks, and relayer transaction submission |
| Persistence and indexing | PostgreSQL, event indexer | Invoice inbox, metadata, event records, block checkpoints, and merchant history |

### Deployment topology

- **Vercel:** serves the browser application.
- **Render:** runs the Node.js API, relayer, and invoice indexer.
- **Neon PostgreSQL:** stores inbox deliveries, invoice metadata, indexed events, invoice projections, and indexer state.
- **QDay Aevum testnet:** hosts the PayLink contract and payment token.

### Architecture flow

```mermaid
flowchart TD
    M[Merchant Browser] -->|Connect wallet / create invoice| W[Merchant Wallet]
    W -->|createInvoice transaction| P[PayLink Contract]
    P -->|InvoiceCreated event| I[Backend Event Indexer]
    I -->|Persist events and invoice projection| DB[(PostgreSQL)]

    M -->|Send invoice to customer address| API[PayLink Backend API]
    API -->|Validate invoice and description hash| P
    API -->|Store delivery record| DB

    C[Customer Browser] -->|Load inbox| API
    API -->|Read deliveries and invoice state| DB
    API -->|Verify current invoice state| P

    C -->|Connect wallet / approve token / sign EIP-712| CW[Customer Wallet]
    CW -->|Authorization and signature| API
    API -->|Verify signature and submit settlement| R[Relayer]
    R -->|settlePayment transaction| P
    P -->|transferFrom customer to merchant| T[ERC-20 Token]
    P -->|PaymentSettled event| I
    I -->|Update persistent invoice history| DB
```

### Separation of responsibilities

- **Merchant wallet:** authorizes invoice creation and cancellation.
- **Customer wallet:** approves token spending and signs each payment authorization.
- **Backend API:** validates incoming requests, manages invoice delivery, and verifies submitted signatures.
- **Relayer wallet:** pays gas to submit the settlement transaction.
- **PayLink contract:** is the final authority for invoice state, authorization validity, and settlement.
- **PostgreSQL:** provides durable application records and indexed history; it does not replace on-chain state.

---

## End-to-end payment lifecycle

### 1. Merchant creates an invoice

The merchant connects a wallet and supplies:
- Payment amount.
- Invoice expiry.
- Payment description.

The frontend generates an invoice identifier and computes:

```text
detailsHash = keccak256(UTF8(description))
```

The merchant submits `createInvoice()` to the PayLink contract. The contract records the invoice under the merchant's address and emits `InvoiceCreated`.

The description itself is not stored in the invoice struct. Its hash is stored on-chain so that the application can later verify that the human-readable description has not been changed.

### 2. Merchant shares or sends the invoice

The frontend creates a payment URL containing the merchant address, invoice identifier, and description.

A merchant can share that URL directly or send the invoice to a customer wallet address through the backend inbox API.

Before recording a delivery, the backend:
- Validates the merchant, invoice identifier, recipient address, and description.
- Checks that the configured RPC is connected to the expected chain.
- Reads the invoice from the configured PayLink contract.
- Checks that the invoice is open and has not expired.
- Recomputes the description hash and compares it with the on-chain `detailsHash`.
- Stores or refreshes the recipient delivery record in PostgreSQL.

The delivery record is an off-chain notification/routing record. It does not create or change the invoice on-chain.

### 3. Customer loads and inspects the invoice

The customer can open the payment URL or connect a wallet and load the customer inbox.

The payment page retrieves the invoice using the merchant address and invoice identifier. It checks the current on-chain invoice state and validates the supplied description against `detailsHash`.

The page displays the verified merchant, amount, description, and invoice status. Cancelled, expired, or otherwise non-payable invoices are not treated as valid open payment requests.

### 4. Customer approves token allowance

The customer wallet checks:
- The configured payment-token balance.
- The current allowance granted to the PayLink contract.
- Whether the allowance is sufficient for the invoice amount.

If the allowance is insufficient, the application requests an ERC-20 approval for the invoice amount. The customer must confirm that approval in their wallet.

Token approval is a separate token transaction. The relayer does not approve token spending on behalf of the customer.

### 5. Customer signs an EIP-712 authorization

After the invoice and token allowance checks, the customer signs a typed-data authorization.

The authorization binds the payment to:

| Field | Purpose |
|---|---|
| `payer` | Customer wallet authorizing the payment |
| `invoiceId` | Specific invoice being paid |
| `merchant` | Invoice-issuing merchant |
| `token` | Configured payment token |
| `amount` | Exact invoice amount |
| `nonce` | Current sequential nonce for the payer |
| `deadline` | Latest permitted authorization time |

The EIP-712 domain binds the signature to:
- Name: `PayLink`
- Version: `1`
- Chain ID
- Verifying PayLink contract address

The customer signs the authorization with their own wallet. The browser sends the authorization and signature to the backend; it does not send the customer's private key.

### 6. Backend verifies and relays the authorization

The backend validates the request structure, checks that the configured token is being used, and recovers the signer from the EIP-712 signature.

It checks that the recovered signer matches the authorization's payer. If those checks pass, the backend submits the authorization and signature to `settlePayment()` using the relayer wallet.

The relayer pays the gas for this settlement transaction.

### 7. Contract validates and settles

The PayLink contract independently checks:
- The payer is not the zero address.
- The referenced invoice exists.
- The invoice is still open.
- The invoice has not expired.
- The authorization deadline has not expired.
- The authorization deadline does not exceed invoice expiry.
- The authorization token matches the contract's configured payment token.
- The signed amount matches the invoice amount.
- The signed nonce matches the payer's current nonce.
- The EIP-712 signature recovers to the payer.

After successful validation, the contract consumes the payer nonce, marks the invoice as paid, and transfers tokens directly from the payer to the merchant using `safeTransferFrom`.

The contract emits `PaymentSettled`, including the payer, merchant, invoice identifier, amount, and relayer address.

### 8. Merchant inspects settlement

The merchant dashboard refreshes invoice history and displays the paid status and transaction reference. The transaction can be inspected on the Aevum explorer.

The indexer independently processes the settlement event and updates the persistent invoice projection in PostgreSQL.

---

## Smart contract design

The core protocol is implemented in `src/PayLink.sol`.

### Invoice model

Each invoice contains:

```solidity
struct Invoice {
    address merchant;
    uint256 amount;
    uint256 expiry;
    bytes32 detailsHash;
    InvoiceStatus status;
}
```

Invoices are stored in a merchant-scoped mapping:

```text
merchant address => invoice ID => invoice
```

This allows different merchants to use the same invoice identifier without sharing or overwriting one another's invoice records.

### Invoice states

| State | Meaning |
|---|---|
| `None` | Invoice does not exist |
| `Open` | Invoice is awaiting payment |
| `Paid` | Invoice has been settled |
| `Cancelled` | Merchant has cancelled the invoice |

The interface may additionally display `Expired` when an open invoice's expiry has passed. Expiry is derived from the on-chain timestamp; it is not a separate contract enum state.

### Main contract functions

| Function | Description |
|---|---|
| `createInvoice()` | Creates an invoice for the calling merchant |
| `getInvoice()` | Reads an invoice for a merchant and invoice ID |
| `cancelInvoice()` | Allows the issuing merchant to cancel an open invoice |
| `paymentDigest()` | Returns the EIP-712 digest for an authorization |
| `verifySignature()` | Checks that a signature belongs to the authorization payer |
| `validatePaymentAuthorization()` | Validates an authorization against current invoice and nonce state |
| `settlePayment()` | Consumes a valid authorization and transfers payment tokens |

### Settlement safeguards

The contract uses:
- OpenZeppelin `SafeERC20` for token transfer handling.
- OpenZeppelin `ReentrancyGuard` on settlement.
- OpenZeppelin `ECDSA` for EIP-712 signature recovery.
- Sequential per-payer nonces to prevent successful replay.
- Invoice status and expiry checks.
- Token and amount checks against the invoice.
- Authorization deadlines bounded by invoice expiry.

The contract updates the payer nonce and invoice status before making the external token transfer. If the transfer reverts, the transaction reverts atomically, including those state changes.

### Payment token

`src/MockUSD.sol` is a six-decimal ERC-20 mock token used for local development and contract testing. It is not the tUSD8 token configured for the current Aevum testnet deployment.

The deployed Aevum payment token is configured separately through `TOKEN_ADDRESS`.

---

## Frontend application

The browser application is located in `offchain/` and is built with TypeScript, Vite, and ethers.js.

### Routes

| Route | Page | Purpose |
|---|---|---|
| `/` | Landing page | Product overview, merchant/customer navigation, and GitHub repository link |
| `/merchant` | Merchant dashboard | Wallet connection, invoice creation, delivery, cancellation, and invoice history |
| `/customer` | Customer dashboard | Payment-link handling, customer inbox, and payment history |
| `/pay` | Payment page | Invoice verification, token allowance, customer signing, and payment submission |

`offchain/app/router.ts` selects the page module based on the browser path.

### Main application modules

| File | Responsibility |
|---|---|
| `app/landing.ts` | Landing page and GitHub repository link |
| `app/main.ts` | Merchant dashboard and invoice workflow |
| `app/customer.ts` | Customer dashboard, inbox, and payment history |
| `app/pay.ts` | Invoice verification and payment execution interface |
| `app/router.ts` | Route selection |
| `app/styles.css` | Shared application styling |
| `src/wallet.ts` | Wallet connection, reconnection, and wallet event handling |
| `src/invoice.ts` | Invoice reads and invoice status definitions |
| `src/invoiceWriter.ts` | Invoice creation and cancellation transactions |
| `src/invoiceHistory.ts` | Direct event-based merchant and customer history reads |
| `src/signer.ts` | EIP-712 domain, typed-data definition, and customer authorization signing |
| `src/tokenMetadata.ts` | Payment-token metadata loading |
| `src/publicConfig.ts` | Validation and normalization of public network configuration |

### Browser-side data handling

The browser may cache human-readable invoice descriptions and customer metadata in local storage to improve the interface experience.

That cache is not the authority for invoice validity. The application verifies invoice data against the contract, and the backend verifies descriptions against the on-chain hash before persisting delivery or metadata records.

The relayer private key and database connection string are not frontend configuration.

---

## Backend, API and relayer

The backend is implemented in `offchain/src/server.ts` using Node.js's HTTP server and ethers.js.

It exposes the following application endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/invoices/metadata` | Validates and persists an invoice description |
| `POST` | `/api/inbox/send` | Validates and records invoice delivery to a customer address |
| `GET` | `/api/inbox?wallet=...` | Loads invoice deliveries for a customer wallet |
| `GET` | `/api/inbox/recipients?merchant=...` | Retrieves recipients previously sent invoices by a merchant |
| `GET` | `/api/invoices/history?merchant=...` | Retrieves persistent merchant invoice history |
| `POST` | `/api/settle` | Verifies a customer authorization and submits settlement |

### Request validation

The server validates address and bytes32 formats, parses numeric authorization fields as `BigInt`, checks request-body size, and validates the customer signature before relaying a payment.

The production server requires `FRONTEND_ORIGIN` and applies origin checks and CORS headers for the configured frontend origin.

### Relayer implementation

`offchain/src/relayer.ts` creates an ethers.js wallet from `RELAYER_PRIVATE_KEY`, connects it to the configured RPC and chain, and calls `settlePayment()`.

The relayer:
- Checks that its provider is connected to the configured chain.
- Submits the authorization and signature without changing their contents.
- Waits for the transaction receipt.
- Rejects a missing or unsuccessful receipt.
- Returns the settlement transaction reference to the API.

The relayer key belongs exclusively in backend environment configuration.

---

## Persistent invoice history and indexer

`offchain/src/invoiceIndexer.ts` runs as a backend worker. It reads PayLink events from Aevum and builds a persistent invoice history projection in PostgreSQL.

This is what allows merchant invoice history to survive browser refreshes and later sessions without relying on a short frontend event scan.

### Events indexed

The indexer listens for:

- `InvoiceCreated`
- `PaymentSettled`
- `InvoiceCancelled`

It stores the decoded event data and updates the corresponding invoice projection.

### Indexing process

1. Verify that the RPC provider is connected to the configured chain.
2. Load or initialize the indexer's database checkpoint.
3. Read the latest block and apply a three-block confirmation depth.
4. Fetch confirmed blocks and matching PayLink events in bounded chunks.
5. Sort events by block, transaction, and log order.
6. Verify that each event's block hash matches the fetched canonical block.
7. Insert block and event records and update invoice projections in a database transaction.
8. Commit the checkpoint only after the batch has been processed.
9. Poll again for new confirmed blocks.

### Resilience and reorganization handling

The indexer is configured with:
- Three-block confirmation depth.
- 1,000-block fetch chunks.
- 500-record event and block insertion batches.
- A ten-second polling interval.
- Five retry attempts with exponential backoff.
- A twelve-block recent block-hash lookback.

The recent block history is checked against the RPC's canonical block hashes. If a mismatch is detected, the indexer removes affected event and block records, rebuilds the invoice projection from surviving events, and rewinds the checkpoint so the affected range can be processed again.

Event insertion, invoice projection updates, and checkpoint advancement are grouped in a PostgreSQL transaction. A failed batch is rolled back rather than advancing the checkpoint past uncommitted work.

### History sources

The merchant's persistent invoice history is read from the indexed PostgreSQL projection.

The frontend also contains direct event-query helpers in `invoiceHistory.ts` for merchant and customer history. Those helpers use bounded recent-block queries rather than scanning the entire chain. The current direct-query window is limited to the most recent 500 blocks, with ten-block query chunks and retry handling for RPC rate limits.

---

## Database model

`offchain/src/inboxStore.ts` initializes the PostgreSQL tables used by the application.

| Table | Purpose |
|---|---|
| `invoice_deliveries` | Merchant-to-customer invoice delivery records |
| `paylink_invoice_metadata` | Human-readable invoice descriptions keyed to chain, contract, merchant, and invoice |
| `paylink_blocks` | Recent indexed block numbers, hashes, and timestamps |
| `paylink_events` | Decoded contract events and their transaction/block references |
| `paylink_invoices` | Persistent invoice projection, including creation, settlement, and cancellation data |
| `paylink_indexer_state` | Deployment block and last successfully processed block checkpoint |

The invoice projection is keyed by chain ID, contract address, merchant address, and invoice ID. This keeps records scoped to the specific PayLink deployment.

The inbox delivery table prevents duplicate delivery records for the same merchant, invoice, and recipient. Delivery records older than 30 days are removed when inbox-related API operations run.

**Trust boundary:** PostgreSQL is an application data store, not the settlement authority. The contract remains authoritative for invoice status, payment authorization, and token transfer. The backend reads the chain when validating invoice descriptions and presenting current invoice status.

---

## QDay Aevum integration

PayLink is configured for **QDay Aevum Testnet**, the EVM-compatible test network for QDay.

It uses Aevum as the execution environment for the PayLink Solidity contract and the configured tUSD8 ERC-20 payment token. The frontend and backend connect to the same configured chain through the Aevum RPC endpoint, while transaction references can be inspected through the Aevum testnet explorer.

### Network configuration

| Property | Value |
|---|---|
| Network | Aevum Testnet |
| Chain ID | `44005` (`0xABE5`) |
| RPC | `https://rpc-test.qday.info` |
| Explorer | https://explorer-test.qday.info/ |
| Payment token | tUSD8 |
| Token decimals | `6` |
| PayLink deployment block | `5107153` |

### Configured contract addresses

| Contract | Address |
|---|---|
| PayLink | `0x37d266f1506DD20874E6B2Ea7fC7B6Ea422B6a64` |
| tUSD8 payment token | `0x456569838f1d43009A91ebA4263147Afd7233483` |

These addresses are configured separately: `PAYLINK_ADDRESS` identifies the payment protocol contract, while `TOKEN_ADDRESS` identifies the ERC-20 token that the protocol is configured to transfer.

### What the integration uses

- Aevum's EVM-compatible execution environment for the Solidity payment contract.
- Chain ID `44005` in the EIP-712 domain and RPC network checks.
- Aevum RPC reads for invoice state, balances, allowances, events, and transaction receipts.
- The configured tUSD8 token for invoice settlement.
- Aevum transaction references for settlement inspection.
- The Aevum testnet environment for the live end-to-end demonstration.

The current implementation uses standard EVM-compatible Solidity, ERC-20, EIP-712, and ethers.js interfaces. It does not claim to implement QDay-specific smart accounts, ERC-8004 identity, session keys, or post-quantum signature verification.

---

## Technology stack

| Area | Technology |
|---|---|
| Smart contracts | Solidity `0.8.24` |
| Contract development | Foundry / Forge |
| Contract libraries | OpenZeppelin Contracts |
| Blockchain | QDay Aevum Testnet |
| Payment token interface | ERC-20 |
| Typed authorization | EIP-712 |
| Signature recovery | ECDSA |
| Browser application | TypeScript, Vite |
| Blockchain client | ethers.js v6 |
| Backend runtime | Node.js |
| Backend language | TypeScript |
| Backend execution | tsx |
| Database | PostgreSQL |
| Database client | `pg` |
| Frontend hosting | Vercel |
| Backend hosting | Render |
| Database hosting | Neon |
| Source control | Git and GitHub |
| Contract CI | GitHub Actions |

---

## Repository structure

```text
PayLink/
├── .github/
│   └── workflows/
│       └── test.yml
│
├── docs/
│   └── video/
│       └── PayLink.mp4
│
├── lib/
│   ├── forge-std/
│   └── openzeppelin-contracts/
│
├── offchain/
│   ├── app/
│   │   ├── customer.ts
│   │   ├── landing.ts
│   │   ├── main.ts
│   │   ├── pay.ts
│   │   ├── router.ts
│   │   └── styles.css
│   │
│   ├── src/
│   │   ├── crossLanguageTest.ts
│   │   ├── inboxApi.ts
│   │   ├── inboxStore.ts
│   │   ├── invoice.ts
│   │   ├── invoiceHistory.ts
│   │   ├── invoiceIndexer.ts
│   │   ├── invoiceWriter.ts
│   │   ├── publicConfig.ts
│   │   ├── relayer.ts
│   │   ├── server.ts
│   │   ├── serverConfig.ts
│   │   ├── signer.ts
│   │   ├── tokenMetadata.ts
│   │   └── wallet.ts
│   │
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── vite.config.ts
│
├── script/
│   ├── DeployMockUSD.s.sol
│   └── DeployPayLink.s.sol
│
├── src/
│   ├── MockUSD.sol
│   └── PayLink.sol
│
├── test/
│   └── unit/
│       ├── InvoiceTest.t.sol
│       ├── PaymentAuthorizationTest.t.sol
│       └── SettlementTest.t.sol
│
├── .env.example
├── .gitignore
├── .gitmodules
├── foundry.lock
├── foundry.toml
├── Makefile
├── README.md
└── vite.config.ts
```

---

## Deployment configuration

The deployed application uses separate frontend, backend, and database environments.

### Frontend environment

The Vite build receives public configuration values:

| Variable | Purpose |
|---|---|
| `VITE_RPC_URL` | Aevum RPC endpoint |
| `VITE_CHAIN_ID` | Expected network chain ID |
| `VITE_PAYLINK_ADDRESS` | PayLink contract address |
| `VITE_TOKEN_ADDRESS` | ERC-20 payment token address |
| `VITE_PAYLINK_DEPLOYMENT_BLOCK` | Contract deployment block used by history queries and indexing |
| `VITE_EXPLORER_TX_BASE_URL` | Explorer base URL |
| `VITE_NETWORK_NAME` | Display name for the configured network |
| `VITE_TOKEN_NAME` | Display name of the payment token |
| `VITE_TOKEN_SYMBOL` | Payment-token symbol |
| `VITE_TOKEN_DECIMALS` | Payment-token decimals |
| `VITE_API_BASE_URL` | Deployed backend API base URL |
| `VITE_GITHUB_REPO_URL` | Repository URL used by the landing-page GitHub link |

These are public application settings. Do not put private keys or database credentials in Vite-exposed variables.

### Backend environment

| Variable | Purpose |
|---|---|
| `RPC_URL` | Aevum RPC endpoint |
| `CHAIN_ID` | Expected chain ID (`44005`) |
| `PAYLINK_ADDRESS` | PayLink contract address |
| `TOKEN_ADDRESS` | Payment-token contract address |
| `PAYLINK_DEPLOYMENT_BLOCK` | Indexer starting block |
| `EXPLORER_TX_BASE_URL` | Explorer base URL |
| `NETWORK_NAME` | Network display name |
| `TOKEN_NAME` | Token display name |
| `TOKEN_SYMBOL` | Token symbol |
| `TOKEN_DECIMALS` | Token decimals |
| `RELAYER_PRIVATE_KEY` | Backend-only relayer signing key |
| `DATABASE_URL_POOLED` | PostgreSQL pooled connection string |
| `FRONTEND_ORIGIN` | Exact deployed frontend origin permitted by the API |
| `API_HOST` | Backend bind address |
| `PORT` or `API_PORT` | Backend listening port |

### Deployment and local-development variables

| Variable | Purpose |
|---|---|
| `DEPLOYER_PRIVATE_KEY` | Contract deployment account key; only needed for deployment |
| `DEPLOYER_ADDRESS` | Deployment account address, where required by local tooling |
| `API_PROXY_TARGET` | Local Vite development proxy target |
| `QDAY_RPC_URL` | QDay RPC used by the local fork workflow |
| `FORK_DEPLOYER_PRIVATE_KEY` | Local Anvil key for deployment to a local QDay fork |

Use `.env.example` as the starting point for local configuration. Add the required database connection string and any deployment-specific settings to your local `.env` without committing secrets.

**Never commit `.env`, private keys, database URLs, or RPC credentials.** Keep the relayer key exclusively in the backend environment.

---

## Local development

### Prerequisites

- Git
- Foundry (`forge`, `cast`, and Anvil)
- Node.js and npm
- A browser wallet such as MetaMask
- Access to the Aevum testnet RPC
- A PostgreSQL database for the backend inbox and indexer

### 1. Clone the repository

```bash
git clone https://github.com/h3ides/PayLink.git
cd PayLink
```

Initialize the Foundry submodules if they were not populated by the clone:

```bash
git submodule update --init --recursive
```

### 2. Install dependencies

```bash
npm install --prefix offchain
```

### 3. Configure the environment

```bash
cp .env.example .env
```

Set the Aevum network values, deployed contract addresses, database connection string, and backend configuration in the root `.env`.

The backend requires `DATABASE_URL_POOLED` and `RELAYER_PRIVATE_KEY`. The frontend build requires the public network settings and `VITE_GITHUB_REPO_URL`.

Do not use a production relayer private key for local experimentation.

### 4. Start the backend

From the repository root:

```bash
npm run dev:server --prefix offchain
```

The backend initializes the PostgreSQL tables, starts the invoice indexer, and starts the HTTP API.

### 5. Start the frontend

In a second terminal:

```bash
npm run dev --prefix offchain
```

Open the local Vite URL printed by the development server, normally:

```text
http://localhost:5173
```

Available application routes:

```text
/
 /merchant
 /customer
 /pay
```

The `/pay` route is normally opened through a payment URL generated by the merchant dashboard.

### 6. Build and type-check the offchain application

```bash
npm run typecheck --prefix offchain
npm run build --prefix offchain
```

### Foundry commands

Build the contracts:

```bash
forge build
```

Run the contract tests:

```bash
forge test -vvv
```

Check formatting:

```bash
forge fmt --check
```

### Check the configured Aevum deployment

With the root `.env` populated:

```bash
make qday-check
```

This checks the configured chain ID and verifies that contract code exists at the configured token and PayLink addresses.

The Makefile also contains workflows for a fresh local Anvil environment and a local Anvil fork of QDay. The fork uses a separate local chain ID and is not the live Aevum testnet.

---

## Testing and verification

The Solidity test suite is organized into three focused test files:

| Test file | Main coverage |
|---|---|
| `InvoiceTest.t.sol` | Invoice creation, uniqueness, retrieval, ownership, and cancellation |
| `PaymentAuthorizationTest.t.sol` | EIP-712 digest construction, signature validation, nonce checks, token/amount validation, and authorization deadlines |
| `SettlementTest.t.sol` | Successful settlement, token transfers, invoice state, nonce consumption, replay prevention, failed transfers, and reentrancy protection |

Run the complete contract checks:

```bash
forge fmt --check
forge build --sizes
forge test -vvv
```

Run the offchain checks:

```bash
npm run typecheck --prefix offchain
npm run build --prefix offchain
```

The GitHub Actions workflow in `.github/workflows/test.yml` runs the Foundry formatting check, contract build, and test suite on pushes, pull requests, and manual workflow dispatches.

The offchain application has its own TypeScript type-check and Vite production build commands.

---

## Security model and trust boundaries

PayLink separates user authorization, transaction submission, and contract enforcement.

### Customer authorization

The customer signs the payment authorization with their own wallet. The signature is bound to the chain, contract, payer, invoice, merchant, token, amount, nonce, and deadline.

The relayer cannot silently change those fields and retain a valid signature.

### Token allowance

The customer explicitly approves the PayLink contract to spend the payment token. The application requests the invoice amount when an approval is needed.

The ERC-20 allowance is distinct from the EIP-712 authorization. A valid signature does not by itself grant token spending permission.

### Relayer

The relayer can submit settlement transactions, but the contract still validates the customer authorization and current invoice state. The relayer key is stored on the backend and is not sent to the browser.

### Contract enforcement

The contract independently enforces invoice state, invoice expiry, authorization deadline, token, amount, nonce, and signature checks. It uses `SafeERC20` and `ReentrancyGuard` for settlement.

### Off-chain records

Invoice delivery and human-readable metadata are stored in PostgreSQL. These records help the application route and display invoices, but they do not override contract state.

The backend checks invoice state and the description hash against the configured chain before accepting invoice delivery or metadata.

### Operational considerations

The current implementation is a testnet application and has not been presented as a completed independent security audit. Production use would require additional operational controls, monitoring, key management, privacy review, and security assessment.

---

## Current scope and limitations

- PayLink currently targets the configured Aevum testnet and configured ERC-20 payment token.
- The deployed tUSD8 token is a testnet asset and must not be treated as real USD or a production stablecoin.
- Invoice creation, invoice cancellation, and token approval are separate wallet transactions. The relayer sponsors the settlement transaction, not every user interaction.
- Customer inbox delivery records are off-chain application records. They are not on-chain messages.
- Inbox delivery records older than 30 days are removed during inbox-related API operations.
- Merchant invoice history is persisted through the PostgreSQL event indexer.
- Direct frontend event-history helpers are intentionally bounded to the most recent 500 blocks; they are not a full-chain history service.
- The current EIP-712 authorization uses ECDSA signature recovery. Deployment on QDay does not by itself make the signature scheme post-quantum.
- The current implementation does not claim to integrate ERC-8004 identity, smart accounts, scoped session keys, or autonomous payment agents.

---

## Roadmap

Potential areas for future development include:

- Broader historical query and export capabilities for merchants and customers.
- More granular invoice delivery and notification controls.
- Production-grade monitoring and operational alerting for the indexer and relayer.
- Expanded allowance management and customer-facing permission controls.
- Additional payment-token configuration and merchant settlement options.
- Evaluation of smart-account and scoped-session authorization models.
- Research into post-quantum-compatible authorization approaches as the relevant QDay tooling and standards mature.
- Production security review, threat modelling, and independent contract assessment.

These are future directions, not claims about functionality already present in the current release.

---

## License

The Solidity contract files declare the MIT SPDX license identifier. The offchain package declares ISC in its package metadata. Check the respective source and dependency licenses before reuse.