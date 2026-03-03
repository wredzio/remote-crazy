// Interactive script to obtain initial OAuth2 tokens from SaxoBank
// 1. Starts a local HTTP server on the redirect URI port
// 2. Opens the authorization URL in the browser
// 3. Waits for the callback with the authorization code
// 4. Exchanges the code for tokens
// 5. Saves tokens to data/tokens.json
//
// Usage: npx tsx scripts/initial-auth.ts

import { createServer } from 'node:http';
import { URL } from 'node:url';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

async function main() {
  const clientId = process.env['SAXO_CLIENT_ID'];
  const clientSecret = process.env['SAXO_CLIENT_SECRET'];
  const redirectUri =
    process.env['SAXO_REDIRECT_URI'] ?? 'http://localhost:3000/callback';
  const authUrl =
    process.env['SAXO_AUTH_URL'] ??
    'https://sim.logonvalidation.net/authorize';
  const tokenUrl =
    process.env['SAXO_TOKEN_URL'] ?? 'https://sim.logonvalidation.net/token';

  if (!clientId || !clientSecret) {
    console.error('SAXO_CLIENT_ID and SAXO_CLIENT_SECRET must be set');
    process.exit(1);
  }

  const port = new URL(redirectUri).port || '3000';

  // Build authorization URL
  const authorizationUrl = `${authUrl}?client_id=${clientId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}`;

  console.log('\nOpen this URL in your browser:');
  console.log(authorizationUrl);
  console.log('\nWaiting for callback...');

  // Start server and wait for callback
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '', `http://localhost:${port}`);
      const authCode = url.searchParams.get('code');

      if (authCode) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          '<h1>Authorization successful!</h1><p>You can close this window.</p>',
        );
        server.close();
        resolve(authCode);
      } else {
        res.writeHead(400);
        res.end('No code received');
      }
    });

    server.listen(Number(port), () => {
      console.log(`Listening on port ${port}`);
    });

    server.on('error', reject);
  });

  console.log('Authorization code received, exchanging for tokens...');

  // Exchange code for tokens
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    console.error('Token exchange failed:', text);
    process.exit(1);
  }

  const tokens = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  // Save tokens
  const tokenData = {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };

  const dataDir = join(process.cwd(), 'data');
  await mkdir(dataDir, { recursive: true });

  const tokenPath = join(dataDir, 'tokens.json');
  await writeFile(tokenPath, JSON.stringify(tokenData, null, 2));

  console.log(`\nTokens saved to ${tokenPath}`);
  console.log(
    'Access token expires at:',
    new Date(tokenData.expiresAt).toISOString(),
  );
}

main().catch(console.error);
