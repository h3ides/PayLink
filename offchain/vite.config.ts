
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode, command }) => {
    const env = loadEnv(mode, "..", "");

    function required(name: string): string {
        const value = env[name]?.trim();

        if (!value) {
            throw new Error(`Missing ${name} in root .env`);
        }

        return value;
    }

    return {
        define: {
            "import.meta.env.VITE_RPC_URL":
                JSON.stringify(required("RPC_URL")),
            "import.meta.env.VITE_CHAIN_ID":
                JSON.stringify(required("CHAIN_ID")),
            "import.meta.env.VITE_PAYLINK_ADDRESS":
                JSON.stringify(required("PAYLINK_ADDRESS")),
            "import.meta.env.VITE_TOKEN_ADDRESS":
                JSON.stringify(required("TOKEN_ADDRESS")),
            "import.meta.env.VITE_PAYLINK_DEPLOYMENT_BLOCK":
                JSON.stringify(required("PAYLINK_DEPLOYMENT_BLOCK")),
            "import.meta.env.VITE_EXPLORER_TX_BASE_URL":
                JSON.stringify(required("EXPLORER_TX_BASE_URL")),
            "import.meta.env.VITE_NETWORK_NAME":
                JSON.stringify(required("NETWORK_NAME")),
            "import.meta.env.VITE_TOKEN_NAME":
                JSON.stringify(env.TOKEN_NAME?.trim() || "Payment token"),
            "import.meta.env.VITE_TOKEN_SYMBOL":
                JSON.stringify(env.TOKEN_SYMBOL?.trim() || "TOKEN"),
            "import.meta.env.VITE_TOKEN_DECIMALS":
                JSON.stringify(env.TOKEN_DECIMALS?.trim() || "18"),
            "import.meta.env.VITE_API_BASE_URL":
                JSON.stringify(env.VITE_API_BASE_URL?.trim() || ""),
            "import.meta.env.VITE_GITHUB_REPO_URL":
                JSON.stringify(required("VITE_GITHUB_REPO_URL")),
        },

        ...(command === "serve" && {
            server: {
                proxy: {
                    "/api": {
                        target: required("API_PROXY_TARGET"),
                        changeOrigin: false,
                    },
                },
            },
        }),
    };
});
