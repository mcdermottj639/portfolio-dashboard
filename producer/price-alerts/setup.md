# Set up five-minute price alerts

Use a private computer for the one-time setup. After deployment the computer
can sleep. Cloudflare runs the checks without an AI session. Alpaca Basic covers
IEX trades only. A trade on another venue can go unseen. A notification means a
price was observed. It cannot verify order status, account limits or a fill.

## 1. Prepare the two free accounts

- In [Cloudflare](https://dash.cloudflare.com/), verify **Workers Free**, choose
  your workers.dev subdomain if asked and check that `apex-private-prices` is
  unused. Stop if asked to upgrade. The setup asks you to confirm the plan.
  It cannot verify billing for you.
- Create or use an [Alpaca Paper Only account](https://docs.alpaca.markets/docs/paper-trading)
  on Basic. In the **Paper** dashboard generate a dedicated API key and keep the
  secret in a private password manager. The key ID should start with `PK`.
  A paper key may also permit simulated trades. This Worker uses only the market
  data endpoint. Never give it live brokerage keys or a Robinhood login.
- Install [Node.js LTS](https://nodejs.org/) with npm, version 22.12 or later.
  Download the reviewed Portfolio Dashboard release as a ZIP from GitHub and
  extract it. Keep the whole folder together because the Worker imports shared
  code. Use a clean copy with no local environment files.

## 2. Deploy from your computer

On Windows you can open **producer → price-alerts → Setup-Windows.cmd** in the extracted folder. This runs the setup below.

For manual setup, open the extracted folder containing `index.html`, type `powershell`
in File Explorer's address bar and press Enter. On macOS open Terminal in that
folder. Stop screen sharing or terminal recording first.

```sh
node producer/price-alerts/setup.mjs
```

1. The helper downloads the pinned Cloudflare CLI via npm. Complete the browser
   sign-in and review the requested permissions. Copy the intended account ID
   from the list into the terminal. Type `FREE` after checking the plan and name.
2. Enter a contact email for the push provider and paste the **Paper** key ID
   and secret separately when prompted. Press Enter after each. Hidden fields
   show no characters. The helper uses the CLI's
   [secret upload](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret-bulk)
   through standard input. Keep all secrets out of the repository, chat,
   screenshots and command arguments.
3. Save the HTTPS address of your own Worker from Cloudflare's overview and the
   one-use pairing code shown in the terminal. To move the code to the iPhone,
   save it temporarily in your own synced password manager. Close the terminal
   window, clear any copied code and remove the temporary entry after pairing.
   The Worker creates and keeps its own push signing keys.

## 3. Pair the phone

Open Portfolio Dashboard from the iPhone Home Screen and unlock it. Open
**Price alerts** in Apex, enter the Worker address and pairing code, and allow
notifications when prompted. Use the app's test and confirm actual receipt on
the phone. The earlier Claude notification test used a different channel.

Leave the existing hourly sender in place during verification. Confirm that a
regular-session check has run and review any coverage gaps. Follow the
[activation and rollback instructions](README.md) before changing senders.
A successful deployment or test alone leaves live price pushes disabled.

## Replace a phone or recover a lost code

Run this from the same project folder for the existing Worker.

```sh
node producer/price-alerts/setup.mjs --rotate-pair
```

This replaces only the pairing secret. Redeeming the new code invalidates the
previous device token. The old device can remain active until redemption. If a
device is lost or compromised, disable sending first using the rollback
instructions. Pair the replacement, test receipt and repeat the activation
checks.

If deployment succeeded but the secret upload failed, inspect **Workers &
Pages → apex-private-prices → Settings → Variables and Secrets**. Restore any
missing `ALPACA_KEY`, `ALPACA_SECRET` and `VAPID_SUBJECT` as **Secret** values.
Use `mailto:your-address` for the contact value. Then rotate the pairing code.
Use the same settings to replace an expired paper key. If a key leaked, revoke
it at Alpaca first. Preserve the private Durable Object and its alert history.
