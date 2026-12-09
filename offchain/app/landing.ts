
const githubRepoUrl = import.meta.env.VITE_GITHUB_REPO_URL;

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
    throw new Error("Application root element not found");
}

app.innerHTML = `
    <div class="landing-shell">
        <header class="site-header">
            <div class="header-brand-group">
                <a class="brand" href="/" aria-label="PayLink home">
                    <span class="brand-mark">PL</span>
                    PayLink
                </a>

                <a
                    class="github-link"
                    href="${githubRepoUrl}"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="PayLink on GitHub"
                >
                    <svg
                        viewBox="0 0 24 24"
                        width="19"
                        height="19"
                        aria-hidden="true"
                    >
                        <path
                            fill="currentColor"
                            d="M12 .5C5.65.5.5 5.65.5 12c0 5.1 3.3 9.42 7.87 10.95.58.1.79-.25.79-.56v-2.1c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.7 0-1.26.45-2.29 1.19-3.1-.12-.3-.52-1.47.11-3.06 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.06.74.81 1.19 1.84 1.19 3.1 0 4.43-2.7 5.4-5.26 5.69.42.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"
                        />
                    </svg>
                    GitHub
                </a>
            </div>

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
