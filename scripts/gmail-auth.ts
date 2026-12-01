/**
 * One-time Gmail authorisation.
 *
 *   npm run gmail-auth
 *
 * Opens Google's consent screen, catches the redirect on 127.0.0.1, exchanges the code for
 * a refresh token and writes it into .env. You approve it in your own browser; this script
 * never sees a password.
 *
 * Before running it, in the Google Cloud console:
 *   1. Create a project and enable the Gmail API.
 *   2. Audience: Internal if the account is in a Workspace org - no verification, no timed
 *      token expiry. Otherwise External with publishing status Testing, and add yourself as
 *      a test user.
 *   3. Credentials: create an OAuth client ID of type "Web application", with
 *      http://127.0.0.1:5173/callback as an authorised redirect URI.
 *   4. Put the client ID and secret in .env as GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
 *
 * Token lifetime depends on the Audience setting. An Internal app, inside a Workspace org,
 * issues a refresh token with no timed expiry. An External app left in Testing issues one
 * that dies after seven days. A Google password change revokes either.
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const PORT = 5173;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

const ENV = join(process.cwd(), ".env");

function loadEnv() {
  if (!existsSync(ENV)) return;
  for (const line of readFileSync(ENV, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function writeEnv(key: string, value: string) {
  let s = existsSync(ENV) ? readFileSync(ENV, "utf8") : "";
  if (new RegExp(`^${key}=`, "m").test(s)) {
    s = s.replace(new RegExp(`^${key}=.*$`, "m"), () => `${key}=${value}`);
  } else {
    s += `${s.endsWith("\n") || s === "" ? "" : "\n"}${key}=${value}\n`;
  }
  writeFileSync(ENV, s, "utf8");
}

function openBrowser(url: string) {
  // Not `cmd /c start`: cmd treats & as a command separator, so an OAuth URL arrives at the
  // browser truncated at the first parameter and Google answers "Required parameter is
  // missing: response_type". PowerShell takes the whole thing as one quoted argument.
  const [cmd, args] =
    process.platform === "win32"
      ? ["powershell", ["-NoProfile", "-Command", `Start-Process '${url.replace(/'/g, "''")}'`]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // The URL is printed either way.
  }
}

async function main() {
  loadEnv();
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first. See the header of this file.");
    process.exit(1);
  }

  const state = Math.random().toString(36).slice(2);
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", clientId);
  auth.searchParams.set("redirect_uri", REDIRECT);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", SCOPES.join(" "));
  auth.searchParams.set("access_type", "offline");
  auth.searchParams.set("prompt", "consent"); // force a refresh token even on a repeat run
  auth.searchParams.set("state", state);

  const code: string = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
      if (url.pathname !== "/callback") {
        res.writeHead(404).end("not here");
        return;
      }
      const got = url.searchParams.get("code");
      const err = url.searchParams.get("error");
      const gotState = url.searchParams.get("state");

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        got && gotState === state
          ? "<p>Authorised. You can close this tab and go back to the terminal.</p>"
          : `<p>Something went wrong: ${err ?? "state did not match"}. Check the terminal.</p>`,
      );
      server.close();

      if (err) reject(new Error(`Google returned: ${err}`));
      else if (gotState !== state) reject(new Error("state mismatch; start again"));
      else if (!got) reject(new Error("no code in the redirect"));
      else resolve(got);
    });

    server.listen(PORT, "127.0.0.1", () => {
      console.log("Opening Google's consent screen. If it does not open, paste this into a browser:\n");
      console.log(auth.toString(), "\n");
      console.log("Google will warn that the app is unverified. That is expected for a Testing-status app:");
      console.log("choose Advanced, then continue.\n");
      openBrowser(auth.toString());
    });
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: REDIRECT,
      grant_type: "authorization_code",
    }),
  });
  const body = (await res.json()) as { refresh_token?: string; access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.refresh_token) {
    throw new Error(`Token exchange failed: ${body.error ?? res.status} ${body.error_description ?? ""}`);
  }

  writeEnv("GMAIL_REFRESH_TOKEN", body.refresh_token);

  // Confirm which mailbox this now controls, so a wrong Google account is caught here.
  const who = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
    headers: { Authorization: `Bearer ${body.access_token}` },
  });
  const profile = (await who.json()) as { emailAddress?: string };

  console.log(`\nSaved GMAIL_REFRESH_TOKEN to .env. Authorised as: ${profile.emailAddress ?? "unknown"}`);
  console.log(
    [
      "Token lifetime: an Internal app (Workspace org) issues one with no timed expiry.",
      "An External app left in Testing issues one that dies after 7 days - re-run this if so.",
      "Either way, a Google password change revokes it.",
    ].join("\n"),
  );
  if (profile.emailAddress) {
    console.log(`\nSet MANAGER_TEST_EMAIL=${profile.emailAddress} if it is not already.`);
  }
}

main().catch((e) => {
  console.error("FAILED:", e.message ?? e);
  process.exit(1);
});
