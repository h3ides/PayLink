
const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
    throw new Error("Application root element not found");
}

app.innerHTML = `
    <div class="landing-shell">
        <header class="site-header">
            <a class="brand" href="/" aria-label="PayLink home">
                <span class="brand-mark">PL</span>
                PayLink
            </a>

            <nav class="site-nav">
                <a href="/merchant">Merchant</a>
                <a href="/customer">Customer</a>
            </nav>
        </header>

        <section class="hero">
            <div class="hero-eyebrow">
                SIMPLE. SECURE. SEAMLESS.
            </div>

            <h1>Payments made simpler.</h1>

            <p>
                Create invoices, share payment links and receive
                payments through a secure, straightforward experience.
            </p>

            <div class="hero-actions">
                <a class="button" href="/merchant">
                    Get started as a merchant
                </a>

                <a class="button button-secondary" href="/customer">
                    Go to customer dashboard
                </a>
            </div>
        </section>

        <section class="landing-section">
            <div class="landing-section-heading">
                <h2>One platform. Two simple experiences.</h2>
                <p>
                    Whether you are requesting a payment or completing
                    one, PayLink keeps the process straightforward.
                </p>
            </div>

            <div class="choice-grid">
                <article class="choice-card">
                    <div class="choice-icon">M</div>

                    <h3>For merchants</h3>

                    <p>
                        Create payment requests, share unique invoice
                        links and track the status of your invoices.
                    </p>

                    <a class="button" href="/merchant">
                        Open merchant dashboard
                    </a>
                </article>

                <article class="choice-card">
                    <div class="choice-icon">C</div>

                    <h3>For customers</h3>

                    <p>
                        Open payment links, connect your wallet,
                        authorize payments and review your history.
                    </p>

                    <a class="button" href="/customer">
                        Open customer dashboard
                    </a>
                </article>
            </div>
        </section>

        <section class="landing-section">
            <div class="landing-section-heading">
                <h2>Designed around a better payment experience.</h2>
                <p>
                    A simple flow backed by on-chain verification
                    and signed payment authorization.
                </p>
            </div>

            <div class="feature-grid">
                <article class="feature-card">
                    <div class="choice-icon">01</div>
                    <h3>Invoice links</h3>
                    <p>
                        Merchants create invoices and share payment
                        links directly with customers.
                    </p>
                </article>

                <article class="feature-card">
                    <div class="choice-icon">02</div>
                    <h3>Secure authorization</h3>
                    <p>
                        Customers review the request and authorize
                        payments using their own wallet.
                    </p>
                </article>

                <article class="feature-card">
                    <div class="choice-icon">03</div>
                    <h3>On-chain settlement</h3>
                    <p>
                        Payments are settled through the PayLink
                        contract, with a relayer submitting the transaction.
                    </p>
                </article>
            </div>
        </section>

        <footer class="site-footer">
            <span class="brand">
                <span class="brand-mark">PL</span>
                PayLink
            </span>

            <span>Built on Aevum</span>
        </footer>
    </div>
`;
