import dotenv from "dotenv";
import { createPublicConfig } from "./publicConfig.js";

dotenv.config({
    path: "../.env",
});

function requiredSecret(name: string): string {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }

    return value;
}

export const serverConfig = Object.freeze({
    ...createPublicConfig(process.env),
    relayerPrivateKey: requiredSecret("RELAYER_PRIVATE_KEY"),
    databaseUrl: requiredSecret("DATABASE_URL_POOLED"),
});
