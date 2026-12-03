import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;

/** True when a database connection string has been configured. */
export function isDbConfigured(): boolean {
  return Boolean(MONGODB_URI);
}

/** Standard JSON body returned by every API route when no DB is set. */
export function dbNotConfiguredResponse() {
  return {
    configured: false,
    error:
      "Database not configured. Set the MONGODB_URI environment variable " +
      "to your MongoDB Atlas connection string (see .env.example and README.md), " +
      "then redeploy / restart the app.",
  };
}

// Cache the connection across hot reloads / serverless invocations.
declare global {
  // eslint-disable-next-line no-var
  var _mongooseConn: Promise<typeof mongoose> | undefined;
}

export async function connectDB(): Promise<typeof mongoose> {
  if (!MONGODB_URI) {
    throw new Error(
      "MONGODB_URI is not set. See .env.example and README.md for setup."
    );
  }
  // If the Atlas string has no database name (ends with just "/"),
  // default to "pr-partner" so collections land in the right database.
  let uri = MONGODB_URI.trim();
  if (/\.mongodb\.net\/$/.test(uri)) {
    uri = `${uri}pr-partner?retryWrites=true&w=majority`;
  } else if (/\.mongodb\.net$/.test(uri)) {
    uri = `${uri}/pr-partner?retryWrites=true&w=majority`;
  }
  if (!global._mongooseConn) {
    global._mongooseConn = mongoose.connect(uri, {
      // Fail fast instead of hanging the page when Atlas is unreachable.
      serverSelectionTimeoutMS: 8000,
    });
  }
  return global._mongooseConn;
}
